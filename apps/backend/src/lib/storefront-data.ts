import type { MedusaContainer } from "@medusajs/framework/types";
import { STOREFRONT_DATA_MODULE } from "../modules/storefront-data";
import type StorefrontDataModuleService from "../modules/storefront-data/service";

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

export async function readStorefrontData<T = unknown>(
  container: MedusaContainer,
  key: StorefrontDataKey,
  fallback: T,
): Promise<T> {
  const service = container.resolve(STOREFRONT_DATA_MODULE) as StorefrontDataModuleService;
  const records = (await service.listStorefrontDatas({ key })) as StorefrontDataRecord[];
  return (records[0]?.value as T | undefined) ?? fallback;
}

export async function writeStorefrontData<T = unknown>(
  container: MedusaContainer,
  key: StorefrontDataKey,
  value: T,
): Promise<T> {
  const service = container.resolve(STOREFRONT_DATA_MODULE) as StorefrontDataModuleService;
  const records = (await service.listStorefrontDatas({ key })) as StorefrontDataRecord[];
  const existing = records[0];
  if (existing) {
    await service.updateStorefrontDatas({ id: existing.id, value: value as Record<string, unknown> });
  } else {
    await service.createStorefrontDatas({ key, value: value as Record<string, unknown> });
  }
  return value;
}
