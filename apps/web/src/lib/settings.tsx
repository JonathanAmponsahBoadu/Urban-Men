"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ApiError, backendOn, storeApi } from "@/lib/api";
import { createStore, useStore } from "@/lib/storage";
import { defaultSettings, type SiteSettings } from "@/lib/site-settings";

export { defaultSettings, type SiteSettings } from "@/lib/site-settings";

const settingsStore = createStore<Partial<SiteSettings>>("um.settings", {}, !backendOn);
type SettingsContextValue = { settings: SiteSettings; save: (patch: Partial<SiteSettings>) => Promise<void> };
const SettingsContext = createContext<SettingsContextValue | null>(null);

function cleanSettings(raw: Partial<SiteSettings>): SiteSettings {
  return {
    announcementEnabled: Boolean(raw.announcementEnabled),
    announcementText: String(raw.announcementText ?? defaultSettings.announcementText ?? "").slice(0, 140),
    announcementLink: String(raw.announcementLink ?? defaultSettings.announcementLink ?? "").slice(0, 500),
    facebookUrl: String(raw.facebookUrl ?? defaultSettings.facebookUrl ?? "").slice(0, 500),
    email: String(raw.email ?? defaultSettings.email ?? "").slice(0, 254),
    address: String(raw.address ?? defaultSettings.address ?? "").slice(0, 500),
    hours: String(raw.hours ?? defaultSettings.hours ?? "").slice(0, 300),
    returnWindowDays: Math.max(0, Math.min(365, Math.round(Number(raw.returnWindowDays) || defaultSettings.returnWindowDays))),
    heroSlugs: (Array.isArray(raw.heroSlugs) ? raw.heroSlugs : defaultSettings.heroSlugs)
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      .slice(0, 6),
    policiesDraft: Boolean(raw.policiesDraft),
    preorderDepositPercent: Math.max(0, Math.min(100, Math.round(Number(raw.preorderDepositPercent) || defaultSettings.preorderDepositPercent))),
    lowStockThreshold: Math.max(0, Math.min(1000, Math.round(Number(raw.lowStockThreshold) || defaultSettings.lowStockThreshold))),
  };
}

export function SiteSettingsProvider({ initial, children }: { initial: SiteSettings; children: React.ReactNode }) {
  const cachedOverrides = useStore(settingsStore);
  const [remoteSettings, setRemoteSettings] = useState<SiteSettings>(initial);
  const settings = useMemo(
    () => ({ ...defaultSettings, ...(backendOn ? remoteSettings : cachedOverrides) }),
    [remoteSettings, cachedOverrides],
  );

  useEffect(() => {
    if (!backendOn) return;
    const refresh = async () => {
      try {
        const { settings: fresh } = await storeApi<{ settings: SiteSettings }>("/store/storefront-data/settings");
        setRemoteSettings(fresh);
      } catch (error) {
        console.error("Could not refresh shared storefront settings.", error);
      }
    };
    const interval = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(interval);
  }, []);

  const save = useCallback(async (patch: Partial<SiteSettings>) => {
    if (backendOn) {
      try {
        let current: SiteSettings = defaultSettings;
        try {
          const res = await storeApi<{ settings: SiteSettings }>("/admin/storefront-data/settings", { auth: true });
          if (res?.settings) current = res.settings;
        } catch {
          current = remoteSettings ?? defaultSettings;
        }
        const cleanedBody = cleanSettings({ ...defaultSettings, ...current, ...patch });
        const { settings: saved } = await storeApi<{ settings: SiteSettings }>("/admin/storefront-data/settings", {
          method: "POST",
          body: cleanedBody,
          auth: true,
        });
        setRemoteSettings(saved);
        void fetch("/api/revalidate", { method: "POST" }).catch(() => {});
        return;
      } catch (err: unknown) {
        if (err instanceof ApiError) {
          if (err.status === 400) {
            throw new Error(err.message || "Could not save settings. Please ensure the homepage slideshow has at most 6 items.");
          }
          if (err.status === 401 || err.status === 403) {
            throw new Error("Admin sign-in is required to save storefront settings.");
          }
          if (err.status >= 500) {
            throw new Error("The backend server encountered an error while saving settings. Please try again.");
          }
        }
        throw err;
      }
    }
    const next = { ...settings, ...patch };
    if (!settingsStore.set(next)) throw new Error("Could not save settings in this browser.");
  }, [settings, remoteSettings]);

  return <SettingsContext.Provider value={{ settings, save }}>{children}</SettingsContext.Provider>;
}

export function useSiteSettings(): SiteSettings {
  const context = useContext(SettingsContext);
  if (!context) throw new Error("useSiteSettings must be used inside SiteSettingsProvider.");
  return context.settings;
}

export function useSaveSettings(): (patch: Partial<SiteSettings>) => Promise<void> {
  const context = useContext(SettingsContext);
  if (!context) throw new Error("useSaveSettings must be used inside SiteSettingsProvider.");
  return context.save;
}
