import type { Product } from "@/data/products";
import { storeApi } from "@/lib/api";
import { SIZES, type Size } from "@/lib/types";

type AdminPrice = {
  id?: string;
  currency_code: string;
  amount: number;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, string>;
};

type AdminVariant = {
  id: string;
  title: string;
  manage_inventory?: boolean;
  prices?: AdminPrice[];
  options?: { value: string }[];
  inventory_items?: { inventory_item_id?: string }[];
};

type AdminProduct = { id: string; variants?: AdminVariant[] };
type StockLocation = { id: string; name: string };
type InventoryLevel = { id: string; stocked_quantity: number; location_id: string };

const PRODUCT_FIELDS = "id,handle,*variants,*variants.prices,*variants.options,*variants.inventory_items";

async function getProductId(product: Product): Promise<string> {
  if (product.id) return product.id;
  const { products } = await storeApi<{ products: { id: string }[] }>(
    `/admin/products?handle=${encodeURIComponent(product.slug)}&fields=id,handle&limit=1`,
    { auth: true },
  );
  const id = products[0]?.id;
  if (!id) throw new Error(`Could not find "${product.name}" in the shared product database.`);
  return id;
}

export async function getSharedProductId(product: Product): Promise<string> {
  return getProductId(product);
}

async function getAdminProduct(productId: string): Promise<AdminProduct> {
  const { product } = await storeApi<{ product: AdminProduct }>(
    `/admin/products/${productId}?fields=${encodeURIComponent(PRODUCT_FIELDS)}`,
    { auth: true },
  );
  return product;
}

async function getAccraLocationId(): Promise<string> {
  const { stock_locations: locations } = await storeApi<{ stock_locations: StockLocation[] }>(
    "/admin/stock-locations?name=Accra&limit=1",
    { auth: true },
  );
  const locationId = locations[0]?.id;
  if (!locationId) throw new Error("The shared inventory location (Accra) is missing in Medusa.");
  return locationId;
}

async function setVariantPrice(productId: string, variant: AdminVariant, amount: number) {
  const prices = variant.prices ?? [];
  const ghsPrice = prices.find((price) => price.currency_code.toLowerCase() === "ghs");
  const nextPrices: Array<Omit<AdminPrice, "id"> & { id?: string }> = prices.map((price) => ({
    id: price.id,
    currency_code: price.currency_code,
    amount: price.id === ghsPrice?.id ? amount : price.amount,
    ...(price.min_quantity === undefined ? {} : { min_quantity: price.min_quantity }),
    ...(price.max_quantity === undefined ? {} : { max_quantity: price.max_quantity }),
    ...(price.rules === undefined ? {} : { rules: price.rules }),
  }));
  if (!ghsPrice) nextPrices.push({ currency_code: "ghs", amount });
  await storeApi(`/admin/products/${productId}/variants/${variant.id}`, {
    method: "POST",
    body: { prices: nextPrices },
    auth: true,
  });
}

async function setVariantStock(variant: AdminVariant, size: Size, amount: number, locationId: string) {
  if (variant.manage_inventory === false) {
    throw new Error(`Size ${size} is not configured for inventory tracking in Medusa.`);
  }
  const inventoryItemId = variant.inventory_items?.[0]?.inventory_item_id;
  if (!inventoryItemId) throw new Error(`Medusa has no inventory item linked to size ${size}.`);

  const { inventory_levels: levels } = await storeApi<{ inventory_levels: InventoryLevel[] }>(
    `/admin/inventory-items/${inventoryItemId}/location-levels?location_id=${encodeURIComponent(locationId)}&fields=id,location_id,stocked_quantity`,
    { auth: true },
  );
  const current = levels.find((level) => level.location_id === locationId);
  if (current) {
    await storeApi(`/admin/inventory-items/${inventoryItemId}/location-levels/${locationId}`, {
      method: "POST",
      body: { stocked_quantity: amount },
      auth: true,
    });
    return;
  }
  await storeApi(`/admin/inventory-items/${inventoryItemId}/location-levels`, {
    method: "POST",
    body: { location_id: locationId, stocked_quantity: amount },
    auth: true,
  });
}

export async function persistProductPatch(product: Product, patch: Partial<Product>) {
  const productId = await getProductId(product);
  if ("price" in patch) {
    if (patch.price === undefined) throw new Error("A shared product price cannot be blank.");
    const adminProduct = await getAdminProduct(productId);
    if (!adminProduct.variants?.length) throw new Error(`"${product.name}" has no Medusa variants to price.`);
    await Promise.all(adminProduct.variants.map((variant) => setVariantPrice(productId, variant, patch.price!)));
  }

  if (patch.stock) {
    const adminProduct = await getAdminProduct(productId);
    const locationId = await getAccraLocationId();
    const variants = adminProduct.variants ?? [];
    const changes = SIZES.flatMap((size) => {
      if (patch.stock?.[size] === undefined || patch.stock[size] === product.stock[size]) return [];
      const variant = variants.find((candidate) => (candidate.options?.[0]?.value ?? candidate.title) === size);
      if (!variant) throw new Error(`Could not find the Medusa variant for size ${size}.`);
      return [{ variant, size, amount: patch.stock[size] }];
    });
    await Promise.all(changes.map(({ variant, size, amount }) => setVariantStock(variant, size, amount, locationId)));
  }

  if (patch.published !== undefined) {
    await storeApi(`/admin/products/${productId}`, {
      method: "POST",
      body: {
        status: patch.published ? "published" : "draft",
        metadata: { published: patch.published },
      },
      auth: true,
    });
  }
}

export async function deleteSharedProduct(product: Product) {
  const productId = await getProductId(product);
  await storeApi(`/admin/products/${productId}`, { method: "DELETE", auth: true });
}

export async function persistProductVariants(productId: string, product: Product, previous?: Product) {
  const current = await getAdminProduct(productId);
  const variants = current.variants ?? [];
  if (!variants.length) throw new Error(`"${product.name}" has no Medusa variants.`);

  const priceChanged = product.price !== undefined && product.price !== previous?.price;
  if (priceChanged) await Promise.all(variants.map((variant) => setVariantPrice(productId, variant, product.price!)));

  const stock: Partial<Product["stock"]> = {};
  for (const size of SIZES) {
    if (!previous || product.stock[size] !== previous.stock[size]) stock[size] = product.stock[size];
  }
  if (Object.keys(stock).length) {
    const locationId = await getAccraLocationId();
    const changes = Object.entries(stock).map(([size, amount]) => {
      const typedSize = size as Size;
      const variant = variants.find((candidate) => (candidate.options?.[0]?.value ?? candidate.title) === typedSize);
      if (!variant) throw new Error(`Could not find the Medusa variant for size ${typedSize}.`);
      return setVariantStock(variant, typedSize, amount!, locationId);
    });
    await Promise.all(changes);
  }
}
