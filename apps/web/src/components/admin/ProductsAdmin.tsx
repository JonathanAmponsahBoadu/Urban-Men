"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { deleteProduct, patchProduct, restoreBaseProduct, useAllProducts, useBaseSlugs } from "@/components/CatalogueProvider";
import { backendOn, storeApi } from "@/lib/api";
import { downloadCsv, parseCsv } from "@/lib/csv";
import { displayName, formatPrice, totalStock } from "@/lib/format";
import { useStore } from "@/lib/storage";
import { catalogueEditsStore, logActivity, useCurrentUser } from "@/lib/stores";
import { showToast } from "@/lib/toast";
import { SIZES } from "@/lib/types";
import { btnGhost, btnOutline, btnPrimary, card, input } from "@/lib/ui";

const cell = "w-14 rounded-md border border-white/15 bg-navy-deep px-2 py-1.5 text-center text-sm focus:border-gold focus:outline-none";

export function ProductsAdmin() {
  const router = useRouter();
  const me = useCurrentUser();
  const who = me?.name ?? "Admin";
  const products = useAllProducts();
  const baseSlugs = useBaseSlugs();
  const edits = useStore(catalogueEditsStore);
  const fileInput = useRef<HTMLInputElement>(null);

  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [bulkPrice, setBulkPrice] = useState("");
  const [bulkStock, setBulkStock] = useState("");
  const [pendingDelete, setPendingDelete] = useState<{ slug: string; name: string; isBase: boolean } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const localPatchesCount = Object.keys(edits.patches).length;
  const localAddedCount = edits.added.length;
  const hasLocalEdits = localPatchesCount > 0 || localAddedCount > 0;

  const syncAllToDatabase = async () => {
    if (!backendOn) {
      showToast("Backend is offline");
      return;
    }
    setIsSyncing(true);
    try {
      let count = 0;
      // 1. Sync patched products
      for (const [slug] of Object.entries(edits.patches)) {
        const prod = products.find((p) => p.slug === slug);
        if (!prod) continue;
        let id = prod.id;
        if (!id) {
          const lookup = await storeApi<{ products: Array<{ id: string }> }>(
            `/admin/products?handle=${encodeURIComponent(slug)}`,
            { auth: true }
          ).catch(() => undefined);
          id = lookup?.products?.[0]?.id;
        }
        if (id) {
          await storeApi(`/admin/products/${id}`, {
            method: "POST",
            body: {
              title: prod.name,
              handle: prod.slug,
              description: prod.description,
              status: prod.published !== false ? "published" : "draft",
              thumbnail: prod.images[0]?.src,
              images: prod.images.map((img) => ({ url: img.src })),
              metadata: {
                note: prod.note,
                local_name: prod.localName ?? null,
                local_meaning: prod.localMeaning ?? null,
                sleeve: prod.sleeve,
                colour: prod.colour,
                colour_hex: prod.colourHex ?? null,
                includes_trousers: Boolean(prod.includesTrousers),
                badge: prod.badge ?? null,
                features: prod.features,
                preorder: Boolean(prod.preorder?.open),
                ready_by: prod.preorder?.readyBy ?? null,
                color_variants: prod.colorVariants ?? null,
                position: prod.position ?? null,
                image_kinds: prod.images.map((img) => img.kind),
                published: prod.published !== false,
              },
            },
            auth: true,
          });
          count++;
        }
      }

      // 2. Sync newly added products
      for (const p of edits.added) {
        let id = p.id;
        if (!id) {
          const lookup = await storeApi<{ products: Array<{ id: string }> }>(
            `/admin/products?handle=${encodeURIComponent(p.slug)}`,
            { auth: true }
          ).catch(() => undefined);
          id = lookup?.products?.[0]?.id;
        }
        const metadata = {
          note: p.note,
          local_name: p.localName ?? null,
          local_meaning: p.localMeaning ?? null,
          sleeve: p.sleeve,
          colour: p.colour,
          colour_hex: p.colourHex ?? null,
          includes_trousers: Boolean(p.includesTrousers),
          badge: p.badge ?? null,
          features: p.features,
          preorder: Boolean(p.preorder?.open),
          ready_by: p.preorder?.readyBy ?? null,
          color_variants: p.colorVariants ?? null,
          position: p.position ?? null,
          image_kinds: p.images.map((img) => img.kind),
          published: p.published !== false,
        };
        if (id) {
          await storeApi(`/admin/products/${id}`, {
            method: "POST",
            body: {
              title: p.name,
              handle: p.slug,
              description: p.description,
              status: p.published !== false ? "published" : "draft",
              thumbnail: p.images[0]?.src,
              images: p.images.map((img) => ({ url: img.src })),
              metadata,
            },
            auth: true,
          });
        } else {
          await storeApi(`/admin/products`, {
            method: "POST",
            body: {
              title: p.name,
              handle: p.slug,
              description: p.description,
              status: p.published !== false ? "published" : "draft",
              thumbnail: p.images[0]?.src,
              images: p.images.map((img) => ({ url: img.src })),
              options: [{ title: "Size", values: ["L", "XL", "2XL", "3XL"] }],
              variants: SIZES.map((size) => ({
                title: size,
                sku: `UM-${p.slug}-${size}`.toUpperCase(),
                options: { Size: size },
                prices: [{ amount: p.price ?? 300, currency_code: "ghs" }],
              })),
              sales_channels: [
                { id: "sc_01M4TMP37T47S11X5P2CAZ0KQH" },
                { id: "sc_01M4TMP37TQA3F8EEXHZ57NEB7" },
              ],
              metadata,
            },
            auth: true,
          });
        }
        count++;
      }

      showToast(`Successfully synced ${count} product(s) & photos to the database!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setIsSyncing(false);
    }
  };

  const toInt = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const toMoney = (v: string) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);

  const needle = q.trim().toLowerCase();
  const shown = products.filter((p) => !needle || [p.name, p.localName ?? "", p.slug, p.colour, p.sleeve].join(" ").toLowerCase().includes(needle));
  const pickedShown = shown.filter((p) => picked.includes(p.slug));
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;

  const toggle = (slug: string) => setPicked((cur) => (cur.includes(slug) ? cur.filter((s) => s !== slug) : [...cur, slug]));
  const apply = (fn: (slug: string, isBase: boolean) => void, message: string) => {
    pickedShown.forEach((p) => fn(p.slug, baseSlugs.has(p.slug)));
    logActivity(who, `${message} for ${pickedShown.length} product${pickedShown.length === 1 ? "" : "s"}`);
    showToast(`${message}: ${pickedShown.length} updated`);
  };

  const toggleLive = async (p: (typeof products)[number], isBase: boolean) => {
    const nextLive = p.published === false;
    patchProduct(p.slug, { published: nextLive }, isBase);
    logActivity(who, `${nextLive ? "showed" : "hid"} ${p.name}`);
    if (backendOn) {
      try {
        let id = p.id;
        if (!id) {
          const lookup = await storeApi<{ products: Array<{ id: string }> }>(
            `/admin/products?handle=${encodeURIComponent(p.slug)}`,
            { auth: true }
          ).catch(() => undefined);
          id = lookup?.products?.[0]?.id;
        }
        if (id) {
          await storeApi(`/admin/products/${id}`, {
            method: "POST",
            body: {
              status: nextLive ? "published" : "draft",
              metadata: { published: nextLive },
            },
            auth: true,
          });
        }
      } catch (err) {
        console.error("Failed to sync visibility to backend:", err);
      }
    }
  };

  const setBulkVisibility = async (published: boolean) => {
    const word = published ? "made visible" : "hid";
    apply((s, b) => patchProduct(s, { published }, b), word);
    if (backendOn) {
      for (const p of pickedShown) {
        try {
          let id = p.id;
          if (!id) {
            const lookup = await storeApi<{ products: Array<{ id: string }> }>(
              `/admin/products?handle=${encodeURIComponent(p.slug)}`,
              { auth: true }
            ).catch(() => undefined);
            id = lookup?.products?.[0]?.id;
          }
          if (id) {
            await storeApi(`/admin/products/${id}`, {
              method: "POST",
              body: {
                status: published ? "published" : "draft",
                metadata: { published },
              },
              auth: true,
            });
          }
        } catch (err) {
          console.error("Failed to sync bulk visibility to backend:", err);
        }
      }
    }
  };

  const exportCsv = () =>
    downloadCsv("products.csv", [
      ["slug", "name", "price", ...SIZES.map((s) => `stock_${s}`), "visible"],
      ...products.map((p) => [p.slug, p.name, p.price, ...SIZES.map((s) => p.stock[s]), p.published !== false ? "yes" : "no"]),
    ]);

  const importCsv = async (file: File | undefined) => {
    if (!file) return;
    const rows = parseCsv(await file.text());
    const head = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
    const col = (name: string) => head.indexOf(name);
    if (col("slug") < 0) {
      showToast("The CSV needs a 'slug' column");
      return;
    }
    let updated = 0;
    let skipped = 0;
    for (const r of rows.slice(1)) {
      const p = products.find((x) => x.slug === r[col("slug")]?.trim());
      if (!p) { skipped++; continue; }
      const patch: Partial<typeof p> = {};
      if (col("price") >= 0 && r[col("price")]?.trim() !== "") patch.price = toMoney(r[col("price")]);
      const stock = { ...p.stock };
      let touched = false;
      for (const s of SIZES) {
        const i = col(`stock_${s.toLowerCase()}`);
        if (i >= 0 && r[i]?.trim() !== "") { stock[s] = toInt(r[i]); touched = true; }
      }
      if (touched) patch.stock = stock;
      if (col("visible") >= 0 && r[col("visible")]) patch.published = !/^(no|false|0|hidden)$/i.test(r[col("visible")].trim());
      patchProduct(p.slug, patch, baseSlugs.has(p.slug));
      updated++;
    }
    logActivity(who, `imported a CSV: ${updated} updated, ${skipped} skipped`);
    showToast(`CSV imported: ${updated} updated, ${skipped} skipped`);
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-display text-3xl">Products &amp; stock</h2>
        <Link href="/admin/products/new" className={btnPrimary}>Add a new style</Link>
      </div>
      <p className="mt-2 text-mist">Change a price or stock count and it updates on the shop straight away. Click a name to edit everything.</p>

      {hasLocalEdits && (
        <div className="mt-4 rounded-md border border-gold/40 bg-gold/10 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-semibold text-gold">Local browser changes &amp; uploaded photos detected</p>
              <p className="mt-1 text-xs text-mist">
                You have {localPatchesCount > 0 ? `${localPatchesCount} edited style(s)` : ""}{localPatchesCount > 0 && localAddedCount > 0 ? " and " : ""}{localAddedCount > 0 ? `${localAddedCount} custom style(s)` : ""} stored in this browser.
                Click below to sync them all to the Railway database so they appear across all phones and devices.
              </p>
            </div>
            <button
              type="button"
              onClick={syncAllToDatabase}
              disabled={isSyncing}
              className="shrink-0 rounded-full bg-gold px-5 py-2.5 text-sm font-semibold text-navy transition-opacity hover:bg-gold-light disabled:opacity-50"
            >
              {isSyncing ? "Syncing to server…" : "Sync All to Database"}
            </button>
          </div>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="sr-only" htmlFor="prod-q">Search products</label>
        <input id="prod-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className={`${input} max-w-xs py-2`} />
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={exportCsv}>Export CSV</button>
          <button type="button" className={btnGhost} onClick={() => fileInput.current?.click()}>Import CSV</button>
          <input ref={fileInput} type="file" accept=".csv,text/csv" className="sr-only" aria-label="Import products from a CSV file" onChange={(e) => importCsv(e.target.files?.[0])} />
        </div>
      </div>
      <p className="mt-2 text-xs text-mist">Import updates price, stock (columns stock_s … stock_xxl) and visible for the slugs it finds. Export first to get the right layout.</p>

      <div className="mt-5 flex items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? [] : shown.map((p) => p.slug))} className="h-5 w-5 accent-gold" /> Select all shown
        </label>
        <span className="text-mist">{pickedShown.length} selected</span>
      </div>

      {pickedShown.length > 0 && (
        <div role="region" aria-label="Bulk edit" className="sticky top-20 z-20 mt-3 flex flex-wrap items-end gap-4 rounded-md border border-gold/50 bg-navy-deep p-4 shadow-xl">
          <label className="text-xs uppercase tracking-[0.2em] text-mist">Set price (GH₵)
            <span className="mt-1 flex gap-2">
              <input type="number" min={0} step="0.01" value={bulkPrice} onChange={(e) => setBulkPrice(e.target.value)} className={`${cell} w-24`} />
              <button type="button" disabled={bulkPrice === ""} className={btnOutline} onClick={() => { apply((s, b) => patchProduct(s, { price: toMoney(bulkPrice) }, b), `set price to ${bulkPrice}`); setBulkPrice(""); }}>Apply</button>
            </span>
          </label>
          <label className="text-xs uppercase tracking-[0.2em] text-mist">Add units to every size
            <span className="mt-1 flex gap-2">
              <input type="number" min={0} value={bulkStock} onChange={(e) => setBulkStock(e.target.value)} className={`${cell} w-20`} />
              <button type="button" disabled={bulkStock === ""} className={btnOutline} onClick={() => { apply((s, b) => { const p = products.find((x) => x.slug === s)!; patchProduct(s, { stock: Object.fromEntries(SIZES.map((z) => [z, p.stock[z] + toInt(bulkStock)])) as typeof p.stock }, b); }, `added ${bulkStock} units per size`); setBulkStock(""); }}>Add</button>
            </span>
          </label>
          <button type="button" className={btnOutline} onClick={() => setBulkVisibility(true)}>Show on shop</button>
          <button type="button" className={btnOutline} onClick={() => setBulkVisibility(false)}>Hide from shop</button>
          <button type="button" className="text-sm text-mist underline-offset-4 hover:underline" onClick={() => setPicked([])}>Clear selection</button>
        </div>
      )}

      <ul className="mt-6 space-y-4">
        {shown.map((p) => {
          const isBase = baseSlugs.has(p.slug);
          const live = p.published !== false;
          return (
            <li
              key={p.slug}
              onClick={() => router.push(`/admin/products/${p.slug}`)}
              className={`${card} cursor-pointer p-4 transition-colors hover:border-gold/40 sm:p-5 ${picked.includes(p.slug) ? "border-gold/60" : ""}`}
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                <div className="flex flex-1 items-center gap-4">
                  <input type="checkbox" checked={picked.includes(p.slug)} onClick={(e) => e.stopPropagation()} onChange={() => toggle(p.slug)} aria-label={`Select ${p.name}`} className="h-5 w-5 shrink-0 accent-gold" />
                  <div className="relative aspect-4/5 w-16 shrink-0 overflow-hidden rounded-sm bg-navy-deep">
                    <Image src={p.images[0]?.src ?? "/images/products/green-kente-shirt.jpg"} alt="" fill sizes="64px" className="object-cover" />
                  </div>
                  <div>
                    <Link href={`/admin/products/${p.slug}`} className="font-display text-xl hover:text-gold">{displayName(p)}</Link>{p.localName && <p className="text-xs text-mist">{p.name}</p>}
                    <p className="text-sm text-mist">
                      {p.sleeve} · {p.colour} · {totalStock(p)} in stock
                      {p.position ? <span className="ml-2 rounded-full bg-gold/15 px-2 py-0.5 text-xs text-gold">Pos #{p.position}</span> : null}
                      {p.colorVariants?.length ? <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-xs text-ivory">+{p.colorVariants.length} colours</span> : null}
                      {!isBase && <span className="ml-2 rounded-full bg-gold/15 px-2 py-0.5 text-xs text-gold">Custom</span>}
                    </p>
                    <p className="text-sm text-gold">{formatPrice(p.price) ?? "No price"}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-4" onClick={(e) => e.stopPropagation()}>
                  <label className="text-xs uppercase tracking-[0.2em] text-mist">
                    Price (GH₵)
                    <input
                      key={`${p.slug}-price-${p.price}`}
                      type="number"
                      min={0}
                      step="0.01"
                      defaultValue={p.price ?? ""}
                      onBlur={(e) => {
                        const v = e.target.value === "" ? undefined : toMoney(e.target.value);
                        if (v !== p.price) { patchProduct(p.slug, { price: v }, isBase); logActivity(who, `changed the price of ${p.name} to ${v ?? "none"}`); showToast("Price updated"); }
                      }}
                      className={`${cell} mt-1 block w-24`}
                    />
                  </label>
                  <fieldset>
                    <legend className="text-xs uppercase tracking-[0.2em] text-mist">Stock by size</legend>
                    <div className="mt-1 flex gap-2">
                      {SIZES.map((s) => (
                        <label key={s} className="text-center text-xs text-mist">
                          {s}
                          <input
                            key={`${p.slug}-${s}-${p.stock[s]}`}
                            type="number"
                            min={0}
                            aria-label={`${p.name} stock size ${s}`}
                            defaultValue={p.stock[s]}
                            onBlur={(e) => {
                              const v = toInt(e.target.value);
                              if (v !== p.stock[s]) { patchProduct(p.slug, { stock: { ...p.stock, [s]: v } }, isBase); logActivity(who, `set ${p.name} size ${s} stock to ${v}`); showToast("Stock updated"); }
                            }}
                            className={`${cell} mt-1 block`}
                          />
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>

                <div className="flex items-center gap-3 lg:flex-col lg:items-stretch" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => toggleLive(p, isBase)}
                    aria-pressed={live}
                    className={`rounded-full px-4 py-2 text-sm font-semibold ${live ? "bg-emerald-400/15 text-emerald-700 dark:text-emerald-300" : "bg-white/10 text-mist"}`}
                  >
                    {live ? "Visible" : "Hidden"}
                  </button>
                  <Link href={`/admin/products/${p.slug}`} className={btnGhost}>Edit</Link>
                  <button
                    type="button"
                    className="text-sm text-mist underline-offset-4 hover:text-red-300 hover:underline"
                    onClick={() => setPendingDelete({ slug: p.slug, name: p.name, isBase })}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="text-mist">Nothing matches.</li>}
      </ul>

      {edits.removed.length > 0 && (
        <div className={`${card} mt-8 p-5`}>
          <p className="font-semibold">Deleted built-in products</p>
          <ul className="mt-3 flex flex-wrap gap-3">
            {edits.removed.map((slug) => (
              <li key={slug}><button type="button" className={btnOutline} onClick={() => restoreBaseProduct(slug)}>Restore {slug}</button></li>
            ))}
          </ul>
        </div>
      )}

      {pendingDelete && (
        <div role="dialog" aria-modal="true" aria-label="Confirm deletion" className="fixed inset-0 z-90 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-md border border-gold/30 bg-navy-deep p-6 shadow-2xl">
            <p className="text-xs uppercase tracking-[0.25em] text-red-400">Delete design</p>
            <h3 className="mt-1 font-display text-2xl">Delete “{pendingDelete.name}”?</h3>
            <p className="mt-2 text-sm text-mist">
              {pendingDelete.isBase ? "You can restore built-in products later from the deleted list." : "This cannot be undone."}
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button type="button" onClick={() => setPendingDelete(null)} className={btnGhost}>
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = pendingDelete;
                  setPendingDelete(null);
                  if (backendOn) {
                    try {
                      const prod = products.find((p) => p.slug === target.slug);
                      let id = prod?.id;
                      if (!id) {
                        const lookup = await storeApi<{ products: Array<{ id: string }> }>(
                          `/admin/products?handle=${encodeURIComponent(target.slug)}`,
                          { auth: true }
                        ).catch(() => undefined);
                        id = lookup?.products?.[0]?.id;
                      }
                      if (id) {
                        await storeApi(`/admin/products/${id}`, { method: "DELETE", auth: true });
                      }
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Could not delete from backend");
                      return;
                    }
                  }
                  deleteProduct(target.slug, target.isBase);
                  logActivity(who, `deleted ${target.name}`);
                  showToast("Product deleted");
                }}
                className="rounded-full bg-red-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-500"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
