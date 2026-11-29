import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { readStorefrontData } from "../../../../lib/storefront-data";

type Voucher = { id: string; code: string; percentOff: number; note?: string; active: boolean };

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { vouchers } = await readStorefrontData<{ vouchers: Voucher[] }>(req.scope, "vouchers", { vouchers: [] });
  res.setHeader("Cache-Control", "no-store");
  res.json({ vouchers: vouchers.filter((voucher) => voucher.active) });
}
