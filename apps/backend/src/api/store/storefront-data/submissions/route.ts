import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { readStorefrontData, writeStorefrontData, type StorefrontDataKey } from "../../../../lib/storefront-data";

type SubmissionType = "subscriber" | "contact" | "notify" | "return";

const TYPE_TO_KEY: Record<SubmissionType, StorefrontDataKey> = {
  subscriber: "subscribers",
  contact: "contact",
  notify: "notify",
  return: "returns",
};

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as {
    type?: SubmissionType;
    payload?: Record<string, unknown>;
    notification?: Record<string, unknown>;
  };
  const type = body?.type;
  if (!type || !(type in TYPE_TO_KEY) || !body.payload || typeof body.payload !== "object") {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Invalid submission payload.");
  }

  const key = TYPE_TO_KEY[type];
  const current = await readStorefrontData<Array<Record<string, unknown>>>(req.scope, key, []);

  // Deduplicate newsletter subscribers by email
  if (type === "subscriber") {
    const email = String(body.payload.email ?? "").trim().toLowerCase();
    if (!email) throw new MedusaError(MedusaError.Types.INVALID_DATA, "Email is required.");
    if (current.some((x) => String(x.email ?? "").toLowerCase() === email)) {
      res.json({ ok: true, already: true });
      return;
    }
  }

  const next = [body.payload, ...current].slice(0, 500);
  await writeStorefrontData(req.scope, key, next);

  if (body.notification && typeof body.notification === "object") {
    const feed = await readStorefrontData<Array<Record<string, unknown>>>(req.scope, "adminfeed", []);
    await writeStorefrontData(req.scope, "adminfeed", [body.notification, ...feed].slice(0, 200));
  }

  res.json({ ok: true, already: false, item: body.payload });
}
