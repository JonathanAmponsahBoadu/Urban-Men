import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { readStorefrontData, writeStorefrontData, type StorefrontDataKey } from "../../../../lib/storefront-data";

const ALLOWED_KEYS = new Set<StorefrontDataKey>([
  "activity",
  "subscribers",
  "contact",
  "notify",
  "returns",
  "stocklog",
  "adminfeed",
]);

function assertAllowedKey(key: string): StorefrontDataKey {
  if (!ALLOWED_KEYS.has(key as StorefrontDataKey)) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Unknown storefront data key: ${key}`);
  }
  return key as StorefrontDataKey;
}

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const key = assertAllowedKey(req.params.key);
  const items = await readStorefrontData<unknown[]>(req.scope, key, []);
  res.json({ items });
}

export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const key = assertAllowedKey(req.params.key);
  const body = req.body as { items?: unknown[]; append?: unknown } | unknown[];
  if (Array.isArray(body)) {
    const items = await writeStorefrontData<unknown[]>(req.scope, key, body.slice(0, 500));
    res.json({ items });
    return;
  }
  if (body && Array.isArray(body.items)) {
    const items = await writeStorefrontData<unknown[]>(req.scope, key, body.items.slice(0, 500));
    res.json({ items });
    return;
  }
  if (body && body.append !== undefined) {
    const current = await readStorefrontData<unknown[]>(req.scope, key, []);
    const next = [body.append, ...current].slice(0, 500);
    const items = await writeStorefrontData<unknown[]>(req.scope, key, next);
    res.json({ items });
    return;
  }
  throw new MedusaError(MedusaError.Types.INVALID_DATA, "Expected an items array or append payload.");
}
