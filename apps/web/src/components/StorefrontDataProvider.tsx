"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { backendOn, storeApi } from "@/lib/api";
import { vouchersStore } from "@/lib/stores";
import type { Voucher } from "@/lib/types";

export function StorefrontDataProvider({ initialVouchers, children }: { initialVouchers: Voucher[]; children: React.ReactNode }) {
  const pathname = usePathname();

  useEffect(() => {
    if (!backendOn) return;
    vouchersStore.set(initialVouchers);
    let active = true;
    const refresh = async () => {
      try {
        const adminView = pathname.startsWith("/admin");
        const { vouchers } = await storeApi<{ vouchers: Voucher[] }>(
          adminView ? "/admin/storefront-data/vouchers" : "/store/storefront-data/vouchers",
          adminView ? { auth: true } : undefined,
        );
        if (active) vouchersStore.set(vouchers);
      } catch (error) {
        console.error("Could not refresh shared vouchers.", error);
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [initialVouchers, pathname]);

  return children;
}
