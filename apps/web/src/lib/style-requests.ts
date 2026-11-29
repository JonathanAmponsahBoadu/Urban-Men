"use client";

import { useCallback, useEffect, useState } from "react";
import { backendOn, storeApi } from "@/lib/api";
import { useStore } from "@/lib/storage";
import { customerReplyToRequest, requestsStore, setRequestStatus, useCurrentUser } from "@/lib/stores";
import type { RequestStatus, StyleRequest } from "@/lib/types";

type BackendRequest = {
  id: string;
  customer_id?: string | null;
  name: string;
  contact: string;
  description: string;
  colour?: string | null;
  budget?: string | null;
  measurements?: string | null;
  images?: { urls?: string[] } | null;
  status: "new" | "reviewing" | "quoted" | "accepted" | "declined";
  admin_note?: string | null;
  created_at: string;
  messages?: { from: "customer" | "admin"; text: string; created_at: string }[];
};

const statusFromApi: Record<BackendRequest["status"], RequestStatus> = {
  new: "New",
  reviewing: "Reviewing",
  quoted: "Quoted",
  accepted: "Accepted",
  declined: "Declined",
};

const statusToApi: Record<RequestStatus, BackendRequest["status"]> = {
  New: "new",
  Reviewing: "reviewing",
  Quoted: "quoted",
  Accepted: "accepted",
  Declined: "declined",
};

export function mapBackendStyleRequest(request: BackendRequest): StyleRequest {
  return {
    id: request.id,
    thread: (request.messages ?? []).map((message) => ({
      from: message.from,
      text: message.text,
      at: message.created_at,
    })),
    userId: request.customer_id ?? "",
    userName: request.name,
    contact: request.contact,
    description: request.description,
    images: request.images?.urls ?? [],
    colour: request.colour ?? undefined,
    budget: request.budget ?? undefined,
    measurements: request.measurements ?? undefined,
    status: statusFromApi[request.status],
    adminNote: request.admin_note ?? undefined,
    createdAt: request.created_at,
  };
}

export function useStyleRequests(scope: "admin" | "customer", enabled = true) {
  const user = useCurrentUser();
  const localRequests = useStore(requestsStore);
  const [remoteRequests, setRemoteRequests] = useState<StyleRequest[]>([]);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!backendOn || !enabled || (scope === "customer" && !user)) return;
    const path = scope === "admin" ? "/admin/style-requests" : "/store/style-requests";
    const { style_requests } = await storeApi<{ style_requests: BackendRequest[] }>(path, {
      auth: true,
    });
    setRemoteRequests(style_requests.map(mapBackendStyleRequest));
    setError("");
  }, [enabled, scope, user]);

  useEffect(() => {
    if (!backendOn || !enabled || (scope === "customer" && !user)) return;
    let active = true;
    const load = async () => {
      try {
        await refresh();
      } catch (cause) {
        console.error("Could not load shared style requests.", cause);
        if (active) setError(cause instanceof Error ? cause.message : "Could not load style requests.");
      }
    };
    void load();
    const interval = window.setInterval(() => void load(), 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [enabled, refresh, scope, user]);

  return {
    requests: backendOn ? remoteRequests : localRequests,
    error,
    refresh,
  };
}

export async function createStyleRequest(input: {
  user: { id: string; name: string };
  contact: string;
  description: string;
  images: string[];
  colour?: string;
  budget?: string;
  measurements?: string;
}): Promise<StyleRequest> {
  if (!backendOn) {
    const { ok, request } = (await import("@/lib/stores")).submitStyleRequest(input.user as never, input);
    if (!ok) throw new Error("Your browser could not save the photos. Try fewer or smaller photos.");
    return request;
  }
  const { style_request } = await storeApi<{ style_request: BackendRequest }>("/store/style-requests", {
    method: "POST",
    auth: true,
    body: {
      name: input.user.name,
      contact: input.contact,
      description: input.description,
      images: input.images,
      colour: input.colour,
      budget: input.budget,
      measurements: input.measurements,
    },
  });
  return mapBackendStyleRequest(style_request);
}

export async function replyToStyleRequest(id: string, text: string, viewer: "admin" | "customer") {
  const message = text.trim();
  if (!message) return;
  if (!backendOn) {
    if (viewer === "customer") customerReplyToRequest(id, message);
    return;
  }
  await storeApi(viewer === "admin" ? `/admin/style-requests/${id}/messages` : `/store/style-requests/${id}/messages`, {
    method: "POST",
    auth: true,
    body: { text: message },
  });
}

export async function saveStyleRequest(id: string, status: RequestStatus, note: string) {
  if (!backendOn) {
    setRequestStatus(id, status, note);
    return;
  }
  await storeApi(`/admin/style-requests/${id}`, {
    method: "POST",
    auth: true,
    body: { status: statusToApi[status], ...(note.trim() ? { admin_note: note.trim() } : {}) },
  });
}
