// The one place the storefront reads products from.
// With the shop backend connected (see lib/api.ts) products, prices and live stock come from Medusa.
// Without it, or if the backend cannot be reached, the built-in demo products in src/data/products.ts are used.
import { products as builtIn, type ColorVariant, type Colour, type Product, type ProductImage, type Sleeve } from "@/data/products";
import { backendOn, storeApi } from "@/lib/api";
import { SIZES, type Size, type StockBySize } from "@/lib/types";

export type ProductFilter = { sleeve?: Sleeve; colour?: Colour };

export const sleeveOptions: Sleeve[] = ["Long sleeve", "Short sleeve"];
export const colourOptions: Colour[] = ["White", "Cream", "Black", "Navy", "Blue", "Charcoal", "Pink", "Green"];

export const PRESET_COLORS: { name: string; hex: string }[] = [
  { name: "White", hex: "#FFFFFF" },
  { name: "Black", hex: "#18181B" },
  { name: "Navy", hex: "#1E293B" },
  { name: "Emerald Green", hex: "#065F46" },
  { name: "Deep Pink", hex: "#BE185D" },
  { name: "Cream", hex: "#FDF6E2" },
  { name: "Charcoal", hex: "#374151" },
  { name: "Sky Blue", hex: "#38BDF8" },
  { name: "Royal Blue", hex: "#1D4ED8" },
  { name: "Wine / Burgundy", hex: "#831843" },
  { name: "Gold / Ochre", hex: "#D97706" },
  { name: "Olive", hex: "#4D7C0F" },
  { name: "Earth Brown", hex: "#78350F" },
];

export function colorHex(colour: string): string {
  const found = PRESET_COLORS.find((c) => c.name.toLowerCase() === colour.toLowerCase());
  if (found) return found.hex;
  const map: Record<string, string> = {
    white: "#FFFFFF",
    black: "#18181B",
    navy: "#1E293B",
    green: "#065F46",
    pink: "#BE185D",
    cream: "#FDF6E2",
    charcoal: "#374151",
    blue: "#38BDF8",
  };
  return map[colour.toLowerCase()] ?? "#C5A880";
}

/* ---------- backend -> Product ---------- */
type ApiVariant = {
  id: string;
  title: string;
  inventory_quantity?: number | null;
  calculated_price?: { calculated_amount?: number | null } | null;
  prices?: { amount: number; currency_code: string }[];
  options?: { value?: string }[];
  inventory_items?: { inventory_item_id?: string }[];
};
type ApiProduct = {
  id: string;
  title: string;
  subtitle?: string | null;
  handle: string;
  status?: string | null;
  description?: string | null;
  thumbnail?: string | null;
  images?: { url: string }[];
  metadata?: Record<string, unknown> | null;
  variants?: ApiVariant[];
};

export const PRODUCT_FIELDS = [
  "id", "title", "subtitle", "handle", "status", "description", "thumbnail", "metadata", "*images",
  "*variants", "+variants.inventory_quantity", "*variants.calculated_price", "*variants.options", "*variants.prices",
].join(",");
const ADMIN_PRODUCT_FIELDS = [
  "id", "title", "subtitle", "handle", "status", "description", "thumbnail", "metadata", "*images",
  "*variants", "*variants.options", "*variants.prices", "*variants.inventory_items",
].join(",");

let regionId: Promise<string> | undefined;
function getRegionId() {
  regionId ??= storeApi<{ regions: { id: string; currency_code: string }[] }>("/store/regions", { revalidate: 3600 })
    .then((r) => (r.regions.find((x) => x.currency_code === "ghs") ?? r.regions[0]).id)
    .catch((e) => {
      regionId = undefined;
      throw e;
    });
  return regionId;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Product photos seeded from the site itself are served from the site (fast, already optimised). */
function imageSrc(url: string) {
  const at = url.indexOf("/images/products/");
  return at >= 0 ? url.slice(at) : url;
}

export function fromApi(p: ApiProduct): Product {
  const m = p.metadata ?? {};
  const kinds = Array.isArray(m.image_kinds) ? (m.image_kinds as string[]) : [];
  const urls = (p.images?.length ? p.images.map((i) => i.url) : p.thumbnail ? [p.thumbnail] : []).filter(Boolean);
  const images: ProductImage[] = urls.map((url, i) => ({
    src: imageSrc(url),
    alt: p.title,
    kind: kinds[i] === "flat" ? "flat" : "photo",
  }));

  const stock = Object.fromEntries(SIZES.map((s) => [s, 0])) as StockBySize;
  const variantIds: Record<string, string> = {};
  let price: number | undefined;
  for (const v of p.variants ?? []) {
    const size = (v.options?.[0]?.value ?? v.title) as Size;
    if (!SIZES.includes(size)) continue;
    variantIds[size] = v.id;
    stock[size] = Math.max(0, v.inventory_quantity ?? 0);
    price ??= v.calculated_price?.calculated_amount ?? v.prices?.find((x) => x.currency_code.toLowerCase() === "ghs")?.amount;
  }

  const preorder = m.preorder === true;
  const badge = str(m.badge);
  return {
    id: p.id,
    variantIds,
    slug: p.handle,
    name: p.title,
    localName: str(m.local_name) ?? str(p.subtitle),
    localMeaning: str(m.local_meaning),
    note: str(m.note) ?? "",
    description: p.description ?? "",
    sleeve: (str(m.sleeve) as Sleeve) ?? "Long sleeve",
    colour: (str(m.colour) as Colour) ?? "White",
    colourHex: str(m.colour_hex) ?? undefined,
    includesTrousers: Boolean(m.includes_trousers),
    badge: badge === "New" || badge === "Signature" || badge === "Popular" || badge === "Limited edition" ? badge : undefined,
    features: Array.isArray(m.features) ? (m.features as string[]) : [],
    price,
    compareAtPrice: typeof m.compare_at_price === "number" ? m.compare_at_price : undefined,
    stock,
    position: typeof m.position === "number" ? m.position : undefined,
    colorVariants: Array.isArray(m.color_variants) ? (m.color_variants as ColorVariant[]) : undefined,
    preorder: preorder ? { open: true, readyBy: str(m.ready_by) } : undefined,
    published: p.status ? p.status === "published" : m.published !== false,
    images: images.length ? images : [{ src: "/brand/logo-monogram-white.png", alt: p.title, kind: "flat" }],
  };
}

/** Keep position ordering first; then launch order from the catalogue list; designs added later follow. */
function sortLikeCatalogue(list: Product[]) {
  return [...list].sort((a, b) => {
    const posA = a.position ?? 9999;
    const posB = b.position ?? 9999;
    if (posA !== posB) return posA - posB;
    const i = builtIn.findIndex((x) => x.slug === a.slug);
    const j = builtIn.findIndex((x) => x.slug === b.slug);
    return (i === -1 ? builtIn.length : i) - (j === -1 ? builtIn.length : j);
  });
}

async function loadAll(): Promise<Product[]> {
  if (!backendOn) return builtIn;
  const region = await getRegionId();
  const { products } = await storeApi<{ products: ApiProduct[] }>(
    `/store/products?limit=100&region_id=${region}&fields=${encodeURIComponent(PRODUCT_FIELDS)}`,
  );
  return sortLikeCatalogue(products.map(fromApi));
}

export async function getAdminProducts(): Promise<Product[]> {
  if (!backendOn) return builtIn;
  const [productResponse, inventoryResponse] = await Promise.all([
    storeApi<{ products: ApiProduct[] }>(
      `/admin/products?limit=100&fields=${encodeURIComponent(ADMIN_PRODUCT_FIELDS)}`,
      { auth: true },
    ),
    storeApi<{
      inventory_items: {
        id: string;
        stocked_quantity?: number;
        location_levels?: { stocked_quantity?: number }[];
      }[];
    }>("/admin/inventory-items?limit=1000&fields=id,stocked_quantity,*location_levels", { auth: true }),
  ]);
  const quantityByItem = new Map(inventoryResponse.inventory_items.map((item) => [
    item.id,
    item.location_levels?.reduce((sum, level) => sum + (level.stocked_quantity ?? 0), 0) ?? item.stocked_quantity ?? 0,
  ]));
  const products = productResponse.products.map((product) => ({
    ...product,
    variants: product.variants?.map((variant) => ({
      ...variant,
      inventory_quantity: (variant.inventory_items ?? []).reduce(
        (sum, item) => sum + (item.inventory_item_id ? quantityByItem.get(item.inventory_item_id) ?? 0 : 0),
        0,
      ),
    })),
  }));
  return sortLikeCatalogue(products.map(fromApi));
}

/* ---------- public API (unchanged for the components) ---------- */
export async function getProducts(filter: ProductFilter = {}): Promise<Product[]> {
  const all = await loadAll();
  return all.filter((p) => (!filter.sleeve || p.sleeve === filter.sleeve) && (!filter.colour || p.colour === filter.colour));
}

export async function getProduct(slug: string): Promise<Product | undefined> {
  return (await loadAll()).find((p) => p.slug === slug);
}

export async function getRelatedProducts(slug: string, count = 3): Promise<Product[]> {
  const all = await loadAll();
  const current = all.find((p) => p.slug === slug);
  const others = all.filter((p) => p.slug !== slug);
  // same sleeve first, then the rest
  others.sort((a, b) => Number(b.sleeve === current?.sleeve) - Number(a.sleeve === current?.sleeve));
  return others.slice(0, count);
}

export { formatPrice } from "@/lib/format";
