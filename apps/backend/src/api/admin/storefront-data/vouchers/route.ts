import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "zod";
import type { VouchersBody } from "../../../middlewares";
import { readStorefrontData, writeStorefrontData } from "../../../../lib/storefront-data";

type Voucher = { id: string; code: string; percentOff: number; note?: string; active: boolean };

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const { vouchers } = await readStorefrontData<{ vouchers: Voucher[] }>(req.scope, "vouchers", { vouchers: [] });
  res.json({ vouchers });
}

export async function POST(req: AuthenticatedMedusaRequest<z.infer<typeof VouchersBody>>, res: MedusaResponse) {
  const vouchers = await writeStorefrontData(req.scope, "vouchers", { vouchers: req.validatedBody });
  res.json({ vouchers });
}
