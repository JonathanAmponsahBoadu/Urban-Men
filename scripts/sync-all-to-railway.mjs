// Synchronizes all products in catalogue.json to the live Railway Medusa database.
import fs from "node:fs";

const catalogue = JSON.parse(
  fs.readFileSync(new URL("../apps/backend/src/scripts/catalogue.json", import.meta.url), "utf-8")
);

const API_URL = "https://urban-men-production.up.railway.app";
const EMAIL = "kkwesi956@gmail.com";
const PASSWORD = "UrbanMen@2026";

async function main() {
  console.log(`Authenticating with Railway Medusa (${EMAIL})...`);
  const authRes = await fetch(`${API_URL}/auth/user/emailpass`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const authData = await authRes.json();
  if (!authRes.ok || !authData?.token) {
    throw new Error(`Authentication failed: ${JSON.stringify(authData)}`);
  }
  const token = authData.token;
  console.log("✓ Authenticated successfully!");

  // Fetch current products from Medusa
  const pRes = await fetch(`${API_URL}/admin/products?limit=100`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const { products: remoteProducts } = await pRes.json();
  console.log(`Found ${remoteProducts.length} products on Railway Medusa.`);

  for (let i = 0; i < catalogue.length; i++) {
    const item = catalogue[i];
    const match = remoteProducts.find((p) => p.handle === item.slug);
    if (!match) {
      console.warn(`[SKIP] No remote product found with handle "${item.slug}"`);
      continue;
    }

    const position = item.position !== undefined ? item.position : i + 1;
    const body = {
      title: item.name,
      handle: item.slug,
      description: item.description,
      status: "published",
      thumbnail: item.images[0]?.src,
      images: item.images.map((img) => ({ url: img.src })),
      metadata: {
        note: item.note,
        local_name: item.localName ?? null,
        local_meaning: item.localMeaning ?? null,
        sleeve: item.sleeve,
        colour: item.colour,
        colour_hex: item.colourHex ?? null,
        includes_trousers: Boolean(item.includesTrousers),
        badge: item.badge ?? null,
        features: item.features,
        preorder: Boolean(item.preorder?.open),
        ready_by: item.preorder?.readyBy ?? null,
        color_variants: item.colorVariants ?? null,
        position,
      },
    };

    const updateRes = await fetch(`${API_URL}/admin/products/${match.id}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

    if (updateRes.ok) {
      console.log(`✓ [${position}] Updated "${item.name}" (${match.id})`);
    } else {
      const errText = await updateRes.text();
      console.error(`✗ Failed updating "${item.name}":`, errText);
    }
  }

  console.log("\nAll products synced to Railway Medusa database!");
}

main().catch(console.error);
