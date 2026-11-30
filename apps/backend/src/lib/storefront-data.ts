import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { STOREFRONT_DATA_MODULE } from "../modules/storefront-data";
import type StorefrontDataModuleService from "../modules/storefront-data/service";

let tableReady = false;
async function ensureTable(container: MedusaContainer) {
  if (tableReady) return;
  try {
    const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as {
      raw: (sql: string) => Promise<unknown>;
    };
    await pg.raw(`
      CREATE TABLE IF NOT EXISTS "storefront_data" (
        "id" text NOT NULL,
        "key" text NOT NULL,
        "value" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz NULL,
        CONSTRAINT "storefront_data_pkey" PRIMARY KEY ("id")
      );
    `);
    await pg.raw(`CREATE INDEX IF NOT EXISTS "IDX_storefront_data_deleted_at" ON "storefront_data" ("deleted_at") WHERE deleted_at IS NULL;`);
    await pg.raw(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_storefront_data_key_unique" ON "storefront_data" ("key") WHERE deleted_at IS NULL;`);
    tableReady = true;
  } catch {
    // Let the service call surface any real DB error
  }
}

export type StorefrontDataKey =
  | "settings"
  | "vouchers"
  | "activity"
  | "subscribers"
  | "contact"
  | "notify"
  | "returns"
  | "stocklog"
  | "adminfeed";

type StorefrontDataRecord = {
  id: string;
  key: StorefrontDataKey;
  value: unknown;
};

type StorefrontDataService = {
  listStorefrontData(filters?: Record<string, unknown>): Promise<StorefrontDataRecord[]>;
  createStorefrontData(data: { key: string; value: Record<string, unknown> }): Promise<StorefrontDataRecord>;
  updateStorefrontData(data: { id: string; value: Record<string, unknown> }): Promise<StorefrontDataRecord>;
};

export async function readStorefrontData<T = unknown>(
  container: MedusaContainer,
  key: StorefrontDataKey,
  fallback: T,
): Promise<T> {
  await ensureTable(container);
  const service = container.resolve(STOREFRONT_DATA_MODULE) as unknown as StorefrontDataService;
  const records = await service.listStorefrontData({ key });
  return (records[0]?.value as T | undefined) ?? fallback;
}

export async function writeStorefrontData<T = unknown>(
  container: MedusaContainer,
  key: StorefrontDataKey,
  value: T,
): Promise<T> {
  await ensureTable(container);
  const service = container.resolve(STOREFRONT_DATA_MODULE) as unknown as StorefrontDataService;
  const records = await service.listStorefrontData({ key });
  const existing = records[0];
  if (existing) {
    await service.updateStorefrontData({ id: existing.id, value: value as Record<string, unknown> });
  } else {
    await service.createStorefrontData({ key, value: value as Record<string, unknown> });
  }
  return value;
}
