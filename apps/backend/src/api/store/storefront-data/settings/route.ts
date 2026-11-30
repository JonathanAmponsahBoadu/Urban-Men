import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { readStorefrontData } from "../../../../lib/storefront-data";

const defaults = {
  announcementEnabled: false,
  announcementText: "",
  announcementLink: "",
  facebookUrl: "",
  email: "",
  address: "",
  hours: "",
  returnWindowDays: 7,
  heroSlugs: ["stylish-african-print", "african-print", "two-striped-shirt", "slash"],
  policiesDraft: true,
  preorderDepositPercent: 50,
  lowStockThreshold: 3,
};

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const settings = await readStorefrontData(req.scope, "settings", defaults);
  res.setHeader("Cache-Control", "no-store");
  res.json({ settings });
}
