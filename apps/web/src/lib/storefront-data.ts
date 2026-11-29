import { backendOn, storeApi } from "@/lib/api";
import { defaultSettings, type SiteSettings } from "@/lib/site-settings";
import type { Voucher } from "@/lib/types";

export async function getInitialStorefrontData(): Promise<{ settings: SiteSettings; vouchers: Voucher[] }> {
  if (!backendOn) return { settings: defaultSettings, vouchers: [] };
  const [settingsRes, vouchersRes] = await Promise.allSettled([
    storeApi<{ settings: SiteSettings }>("/store/storefront-data/settings"),
    storeApi<{ vouchers: Voucher[] }>("/store/storefront-data/vouchers"),
  ]);
  return {
    settings: settingsRes.status === "fulfilled" && settingsRes.value?.settings ? settingsRes.value.settings : defaultSettings,
    vouchers: vouchersRes.status === "fulfilled" && Array.isArray(vouchersRes.value?.vouchers) ? vouchersRes.value.vouchers : [],
  };
}
