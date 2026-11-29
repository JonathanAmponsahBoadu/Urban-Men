import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "zod";
import type { SiteSettingsBody } from "../../../middlewares";
import { readStorefrontData, writeStorefrontData } from "../../../../lib/storefront-data";

const defaults = {
  announcementEnabled: false,
  announcementText: "",
  announcementLink: "",
  facebookUrl: "",
  email: "",
  address: "",
  hours: "",
  returnWindowDays: 7,
  heroSlugs: ["deep-pink-kente-shirt", "white-adinkra-shirt", "emerald-green-accent-shirt", "cream-luxe-shirt"],
  policiesDraft: true,
  preorderDepositPercent: 50,
  lowStockThreshold: 3,
};

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const settings = await readStorefrontData(req.scope, "settings", defaults);
  res.json({ settings });
}

export async function POST(req: AuthenticatedMedusaRequest<z.infer<typeof SiteSettingsBody>>, res: MedusaResponse) {
  const settings = await writeStorefrontData(req.scope, "settings", req.validatedBody);
  res.json({ settings });
}
