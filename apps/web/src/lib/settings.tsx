"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { backendOn, storeApi } from "@/lib/api";
import { createStore, useStore } from "@/lib/storage";
import { defaultSettings, type SiteSettings } from "@/lib/site-settings";

export { defaultSettings, type SiteSettings } from "@/lib/site-settings";

const settingsStore = createStore<Partial<SiteSettings>>("um.settings", {}, !backendOn);
type SettingsContextValue = { settings: SiteSettings; save: (patch: Partial<SiteSettings>) => Promise<void> };
const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SiteSettingsProvider({ initial, children }: { initial: SiteSettings; children: React.ReactNode }) {
  const cachedOverrides = useStore(settingsStore);
  const [remoteSettings, setRemoteSettings] = useState<SiteSettings>(initial);
  const settings = useMemo(
    () => backendOn ? remoteSettings : { ...defaultSettings, ...cachedOverrides },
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
      const { settings: current } = await storeApi<{ settings: SiteSettings }>("/admin/storefront-data/settings", { auth: true });
      const { settings: saved } = await storeApi<{ settings: SiteSettings }>("/admin/storefront-data/settings", {
        method: "POST",
        body: { ...defaultSettings, ...current, ...patch },
        auth: true,
      });
      setRemoteSettings(saved);
      void fetch("/api/revalidate", { method: "POST" }).catch(() => {});
      return;
    }
    const next = { ...settings, ...patch };
    if (!settingsStore.set(next)) throw new Error("Could not save settings in this browser.");
  }, [settings]);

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
