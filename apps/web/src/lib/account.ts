"use client";

// Customer accounts on the shop backend: email + password, and "Continue with Google".
// Shoppers never have to sign in to buy. The backend knows who the customer is; this device keeps a local
// copy of the profile (plus saved addresses, MoMo numbers and measurements, which are still stored on this device).
import { ApiError, backendOn, storeApi } from "@/lib/api";
import { clearAdminToken, clearToken, getAdminToken, getToken, readJwt, setAdminToken, setToken } from "@/lib/session";
import { INVITED_ADMINS, isRootEmail } from "@/lib/adminAuth";
import { ensureInvitedAdmins, sendMessage, sessionStore, signInAnyAdmin, signInStaffOAuth, staffStore, usersStore } from "@/lib/stores";
import type { User } from "@/lib/types";

type Customer = { id: string; email: string; first_name?: string | null; last_name?: string | null; phone?: string | null; created_at?: string };
type Result = { ok: true; created?: boolean } | { ok: false; error: string };

const NEXT_KEY = "um.signin.next";
const ACTOR_KEY = "um.signin.actor";

/** Accounts are kept on the server when the backend is connected; otherwise the preview accounts in this browser are used. */
export const accountsOnServer = backendOn;

// show the server's own wording when it is meant for customers (validation, network), a plain fallback otherwise
const fail = (e: unknown, fallback: string): Result => ({
  ok: false,
  error: e instanceof ApiError && e.message && (e.status === 0 || e.status < 500) && e.status !== 401 ? e.message : fallback,
});

/** Keeps the device's copy of the profile in step with the server's customer, and signs them in here. */
function adopt(customer: Customer, provider?: "google"): { created: boolean } {
  const existing = usersStore.getSnapshot().find((u) => u.id === customer.id || u.email.toLowerCase() === customer.email.toLowerCase());
  const name = [customer.first_name, customer.last_name].filter(Boolean).join(" ").trim() || customer.email.split("@")[0];
  const email = customer.email.toLowerCase();
  const isStaff = staffEmail(email) && (!backendOn || Boolean(getAdminToken()));
  const user: User = {
    ...existing,
    id: customer.id,
    name,
    email,
    phone: customer.phone ?? existing?.phone,
    role: isStaff ? "admin" : "shopper",
    staffRole: isStaff ? (isRootEmail(email) ? "owner" : "admin") : undefined,
    provider: provider ?? existing?.provider,
    createdAt: existing?.createdAt ?? customer.created_at ?? new Date().toISOString(),
  };
  usersStore.update((list) => (existing ? list.map((u) => (u.id === user.id ? user : u)) : [...list, user]));
  sessionStore.set(user.id);
  if (isStaff) {
    signInStaffOAuth(email);
  }
  if (!existing) {
    sendMessage(user.id, "Urban Men", "Welcome to Urban Men", "Thank you for joining us. Browse the collection, save favourites to your wishlist, or request a style made just for you.");
  }
  return { created: !existing };
}

const staffEmail = (email: string) => {
  const norm = email.trim().toLowerCase();
  ensureInvitedAdmins();
  return (
    isRootEmail(norm) ||
    INVITED_ADMINS.some((a) => a.email.toLowerCase() === norm) ||
    staffStore.getSnapshot().some((s) => s.email.toLowerCase() === norm) ||
    usersStore.getSnapshot().find((u) => u.email.toLowerCase() === norm)?.role === "admin"
  );
};

async function createCustomer(token: string, input: { email: string; first_name?: string; last_name?: string; phone?: string }) {
  const { customer } = await storeApi<{ customer: Customer }>("/store/customers", { method: "POST", token, body: input });
  return customer;
}

export async function registerAccount(input: { name: string; email: string; phone?: string; password: string }): Promise<Result> {
  const email = input.email.trim().toLowerCase();
  const [first, ...rest] = input.name.trim().split(/\s+/);
  try {
    const { token: registration } = await storeApi<{ token: string }>("/auth/customer/emailpass/register", {
      method: "POST",
      body: { email, password: input.password },
    });
    await createCustomer(registration, { email, first_name: first, last_name: rest.join(" ") || undefined, phone: input.phone?.trim() || undefined });
    // sign in to get the full token (the registration token has no customer attached yet)
    const { token } = await storeApi<{ token: string }>("/auth/customer/emailpass", { method: "POST", body: { email, password: input.password } });
    setToken(token);
    const { customer } = await storeApi<{ customer: Customer }>("/store/customers/me", { auth: true });
    return { ok: true, created: adopt(customer).created };
  } catch (e) {
    if (e instanceof ApiError && /already exists/i.test(e.message)) {
      return { ok: false, error: "An account with that email already exists. Try signing in." };
    }
    return fail(e, "We could not create your account. Please try again.");
  }
}

export async function loginAccount(emailRaw: string, password: string): Promise<Result> {
  const email = emailRaw.trim().toLowerCase();

  // 1. Root or known staff accounts sign in with their staff permissions
  if (staffEmail(email)) {
    const adminRes = await signInAnyAdmin(email, password);
    if (adminRes.ok) return { ok: true };
    return { ok: false, error: adminRes.error };
  }

  // 2. Customer accounts
  try {
    const { token } = await storeApi<{ token: string }>("/auth/customer/emailpass", { method: "POST", body: { email, password } });
    setToken(token);
    const { customer } = await storeApi<{ customer: Customer }>("/store/customers/me", { auth: true });
    adopt(customer);
    return { ok: true };
  } catch (e) {
    // 3. Fallback: if not found as customer, check if this is a staff user added directly on the backend
    if (e instanceof ApiError && e.status === 401) {
      const adminRes = await signInAnyAdmin(email, password);
      if (adminRes.ok) return { ok: true };
    }
    clearToken();
    if (e instanceof ApiError && e.status === 401) return { ok: false, error: "That email and password do not match an account. Check them, or create an account." };
    return fail(e, "We could not sign you in. Please try again.");
  }
}

/** Step 1 of Google sign-in: ask the backend for Google's consent-screen address and go there. */
export async function startGoogle(next: string): Promise<Result> {
  const actor = next.startsWith("/admin") ? "user" : "customer";
  try {
    const res = await storeApi<{ location?: string }>(`/auth/${actor}/google`, { method: "POST", body: {} });
    if (!res.location) return { ok: false, error: "Google sign-in is not switched on yet." };
    try {
      window.sessionStorage.setItem(NEXT_KEY, next);
      window.sessionStorage.setItem(ACTOR_KEY, actor);
    } catch {
      /* the customer lands on their account page instead */
    }
    window.location.assign(res.location);
    return { ok: true };
  } catch (e) {
    return fail(e, "We could not reach Google sign-in. Please try again.");
  }
}

/** Where to send the customer after Google sign-in (set by startGoogle). */
export function takeNext(email?: string): string {
  try {
    const next = window.sessionStorage.getItem(NEXT_KEY);
    window.sessionStorage.removeItem(NEXT_KEY);
    const resolved = next && next.startsWith("/") && !next.startsWith("//") ? next : undefined;
    if (resolved && resolved !== "/account" && resolved !== "/account/settings") return resolved;
    if (email && staffEmail(email.toLowerCase()) && (!backendOn || Boolean(getAdminToken()))) return "/admin";
    return resolved ?? "/account";
  } catch {
    return email && staffEmail(email.toLowerCase()) && (!backendOn || Boolean(getAdminToken())) ? "/admin" : "/account";
  }
}

/** Step 2 of Google sign-in, on /auth/google/callback: Google sent the customer back with ?code and ?state. */
export async function finishGoogle(search: string): Promise<Result> {
  let actor: "user" | "customer" = "customer";
  try {
    actor = window.sessionStorage.getItem(ACTOR_KEY) === "user" ? "user" : "customer";
    window.sessionStorage.removeItem(ACTOR_KEY);
  } catch {
    actor = "customer";
  }

  const exchangeForAdminToken = async (oauthToken: string): Promise<boolean> => {
    try {
      const exchanged = await storeApi<{ token: string | null; user: { email?: string } | null }>(
        "/auth/user/google-exchange",
        { method: "POST", token: oauthToken },
      );
      if (exchanged.token && exchanged.user?.email) {
        setAdminToken(exchanged.token);
        signInStaffOAuth(exchanged.user.email);
        return true;
      }
    } catch {
      /* not a staff user or backend route not deployed yet */
    }
    return false;
  };

  if (actor === "user") {
    try {
      let { token } = await storeApi<{ token: string }>(`/auth/user/google/callback${search}`, { method: "POST", body: {} });
      const claims = readJwt(token);
      if (!claims.actor_id) {
        const ok = await exchangeForAdminToken(token);
        if (!ok) {
          clearAdminToken();
          return { ok: false, error: "This Google account is not registered as a staff member." };
        }
        return { ok: true, created: false };
      }
      setAdminToken(token);
      const { user } = await storeApi<{ user?: { email?: string } }>("/admin/users/me", { token });
      const email = user?.email?.toLowerCase() ?? "";
      if (!email || !signInStaffOAuth(email)) {
        clearAdminToken();
        return { ok: false, error: "This Google account is not registered as a staff member." };
      }
      return { ok: true, created: false };
    } catch (e) {
      clearAdminToken();
      return fail(e, "Admin Google sign-in did not finish. Please sign in with your admin email and password.");
    }
  }

  try {
    let { token } = await storeApi<{ token: string }>(`/auth/customer/google/callback${search}`, { method: "POST", body: {} });
    const claims = readJwt(token);
    if (!claims.actor_id) {
      // first time with Google: create the customer from the Google profile, then get a token that includes them
      const profile = (claims.user_metadata ?? {}) as Record<string, unknown>;
      const email = String(profile.email ?? "").toLowerCase();
      if (!email) return { ok: false, error: "Google did not share an email address with us, so we could not create your account." };
      const first = String(profile.given_name ?? "").trim() || String(profile.name ?? "").trim().split(/\s+/)[0] || undefined;
      const last = String(profile.family_name ?? "").trim() || String(profile.name ?? "").trim().split(/\s+/).slice(1).join(" ") || undefined;
      await createCustomer(token, { email, first_name: first, last_name: last });
      ({ token } = await storeApi<{ token: string }>("/auth/token/refresh", { method: "POST", token }));
    }
    setToken(token);
    const { customer } = await storeApi<{ customer: Customer }>("/store/customers/me", { auth: true });
    if (staffEmail(customer.email)) {
      await exchangeForAdminToken(token);
    }
    return { ok: true, created: adopt(customer, "google").created };
  } catch (e) {
    clearToken();
    return fail(e, "Google sign-in did not finish. Please try again.");
  }
}

export function signOutAccount() {
  clearToken();
}

/** Tell the backend what email updates this customer wants (best effort; the device copy is the one shown). */
export async function saveNotifyPrefsRemote(prefs: { orderEmail?: boolean; newsEmail?: boolean }) {
  if (!backendOn || !getToken()) return;
  try {
    await storeApi("/store/customers/me/notification-preferences", {
      method: "POST",
      auth: true,
      body: { order_email: prefs.orderEmail, news_email: prefs.newsEmail },
    });
  } catch {
    /* kept on this device; retried the next time the customer changes it */
  }
}
