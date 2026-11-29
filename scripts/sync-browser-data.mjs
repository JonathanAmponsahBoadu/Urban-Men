// Syncs the pasted localStorage um.catalogue data directly to Railway Medusa.
import fs from "node:fs";

const API_URL = "https://urban-men-production.up.railway.app";
const EMAIL = "kkwesi956@gmail.com";
const PASSWORD = "UrbanMen@2026";
const PUB_KEY = "pk_b67e83223c4d96fffa01121d97fde40d760e0bd2cfeb6573a5bed566abc9908c";
const SIZES = ["L", "XL", "2XL", "3XL"];

// Read the data file
const data = JSON.parse(fs.readFileSync(new URL("./browser-data.json", import.meta.url), "utf-8"));
const { added = [], patches = {} } = data;

async function req(path, { method = "GET", body, auth } = {}, token) {
  const headers = {
    "x-publishable-api-key": PUB_KEY,
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

function buildMetadata(p) {
  return {
    note: p.note || "",
    local_name: p.localName ?? null,
    local_meaning: p.localMeaning ?? null,
    sleeve: p.sleeve || "Long sleeve",
    colour: p.colour || "White",
    colour_hex: p.colourHex ?? null,
    includes_trousers: Boolean(p.includesTrousers),
    badge: p.badge ?? null,
    features: Array.isArray(p.features) ? p.features : [],
    preorder: Boolean(p.preorder?.open),
    ready_by: p.preorder?.readyBy ?? null,
    color_variants: Array.isArray(p.colorVariants) ? p.colorVariants : null,
    position: p.position ?? null,
    image_kinds: (p.images || []).map((img) => img.kind || "photo"),
    published: p.published !== false,
  };
}

async function main() {
  console.log(`\nAuthenticating with Railway Medusa (${EMAIL})...`);
  const authData = await req("/auth/user/emailpass", {
    method: "POST",
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = authData.token;
  if (!token) throw new Error("Authentication failed: no token returned");
  console.log("✓ Authenticated\n");

  // Fetch all existing remote products (by handle)
  const { products: remoteAll } = await req("/admin/products?limit=100", {}, token);
  const byHandle = Object.fromEntries(remoteAll.map((p) => [p.handle, p]));
  console.log(`Found ${remoteAll.length} existing products on Railway.\n`);

  // ─── 1. PATCHES – update existing products ───────────────────────────────
  const patchEntries = Object.entries(patches);
  console.log(`━━━ Updating ${patchEntries.length} existing products ━━━`);
  for (const [slug, p] of patchEntries) {
    const remote = byHandle[slug];
    const id = p.id ?? remote?.id;
    if (!id) {
      console.warn(`  [SKIP] No remote product found for handle "${slug}"`);
      continue;
    }
    try {
      await req(`/admin/products/${id}`, {
        method: "POST",
        body: {
          title: p.name,
          handle: p.slug ?? slug,
          description: p.description || "",
          status: p.published !== false ? "published" : "draft",
          thumbnail: p.images?.[0]?.src,
          images: (p.images || []).map((img) => ({ url: img.src })),
          metadata: buildMetadata(p),
        },
      }, token);
      console.log(`  ✓ Updated "${p.name}" (${slug}) — ${p.published !== false ? "visible" : "hidden"}`);
    } catch (err) {
      console.error(`  ✗ Failed to update "${slug}":`, err.message);
    }
  }

  // ─── 2. ADDED – create or update new products ────────────────────────────
  console.log(`\n━━━ Creating/updating ${added.length} new styles ━━━`);
  for (const p of added) {
    const remote = byHandle[p.slug];

    if (remote) {
      // Already exists on Railway (maybe from a previous partial sync) → update it
      try {
        await req(`/admin/products/${remote.id}`, {
          method: "POST",
          body: {
            title: p.name,
            handle: p.slug,
            description: p.description || "",
            status: p.published !== false ? "published" : "draft",
            thumbnail: p.images?.[0]?.src,
            images: (p.images || []).map((img) => ({ url: img.src })),
            metadata: buildMetadata(p),
          },
        }, token);
        console.log(`  ✓ Updated existing "${p.name}" (${p.slug})`);
      } catch (err) {
        console.error(`  ✗ Failed to update "${p.slug}":`, err.message);
      }
    } else {
      // Create brand new
      try {
        const created = await req("/admin/products", {
          method: "POST",
          body: {
            title: p.name,
            handle: p.slug,
            description: p.description || "",
            status: p.published !== false ? "published" : "draft",
            thumbnail: p.images?.[0]?.src,
            images: (p.images || []).map((img) => ({ url: img.src })),
            options: [{ title: "Size", values: ["L", "XL", "2XL", "3XL"] }],
            variants: SIZES.map((size) => ({
              title: size,
              sku: `UM-${p.slug}-${size}`.toUpperCase(),
              options: { Size: size },
              prices: [{ amount: p.price ?? 300, currency_code: "ghs" }],
            })),
            sales_channels: [
              { id: "sc_01M4TMP37T47S11X5P2CAZ0KQH" }, // Website
              { id: "sc_01M4TMP37TQA3F8EEXHZ57NEB7" }, // Mobile app
            ],
            metadata: buildMetadata(p),
          },
        }, token);
        const newId = created.product?.id ?? "unknown";
        console.log(`  ✓ Created "${p.name}" (${p.slug}) → ${newId}`);
      } catch (err) {
        console.error(`  ✗ Failed to create "${p.slug}":`, err.message);
      }
    }
  }

  // ─── 3. Final verification ───────────────────────────────────────────────
  console.log("\n━━━ Verification ━━━");
  const { products: finalList } = await req("/admin/products?limit=100", {}, token);
  console.log(`Total products on Railway Medusa now: ${finalList.length}`);
  finalList.forEach((p) => console.log(`  ${p.handle} [${p.status}]`));
  console.log("\n✅ Done! All browser changes are now saved to Railway.\n");
}

main().catch((err) => {
  console.error("\n❌ Sync failed:", err);
  process.exit(1);
});
