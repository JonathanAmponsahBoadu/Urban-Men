"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { deleteProduct, patchProduct, refreshCatalogue, restoreBaseProduct, useAllProducts, useBaseSlugs } from "@/components/CatalogueProvider";
import { backendOn } from "@/lib/api";
import { deleteSharedProduct, persistProductPatch } from "@/lib/admin-products";
import { downloadCsv, parseCsv } from "@/lib/csv";
import { displayName, formatPrice, totalStock } from "@/lib/format";
import { useStore } from "@/lib/storage";
import { catalogueEditsStore, logActivity, useCurrentUser } from "@/lib/stores";
import { showToast } from "@/lib/toast";
import { SIZES } from "@/lib/types";
import { btnGhost, btnOutline, btnPrimary, card, input } from "@/lib/ui";
import type { Product } from "@/data/products";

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
  const [saving, setSaving] = useState(false);

  const toInt = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  const toMoney = (v: string) => Math.max(0, Math.round((Number(v) || 0) * 100) / 100);

  const needle = q.trim().toLowerCase();
  const shown = products.filter((p) => !needle || [p.name, p.localName ?? "", p.slug, p.colour, p.sleeve].join(" ").toLowerCase().includes(needle));
  const pickedShown = shown.filter((p) => picked.includes(p.slug));
  const allPicked = shown.length > 0 && pickedShown.length === shown.length;

  const toggle = (slug: string) => setPicked((cur) => (cur.includes(slug) ? cur.filter((s) => s !== slug) : [...cur, slug]));
  const savePatch = async (product: Product, patch: Partial<Product>) => {
    if (backendOn) await persistProductPatch(product, patch);
    else patchProduct(product.slug, patch, baseSlugs.has(product.slug));
  };

  const syncRefresh = () => {
    if (!backendOn) return;
    refreshCatalogue();
    router.refresh();
    void fetch("/api/revalidate", { method: "POST" }).catch(() => {});
  };

  const apply = async (getPatch: (product: Product) => Partial<Product>, message: string) => {
    setSaving(true);
    let updated = 0;
    let failure: unknown;
    for (const product of pickedShown) {
      try {
        await savePatch(product, getPatch(product));
        updated++;
      } catch (err) {
        failure = err;
        break;
      }
    }
    setSaving(false);
    if (updated > 0) {
      logActivity(who, `${message} for ${updated} product${updated === 1 ? "" : "s"}`);
      syncRefresh();
    }
    if (failure) {
      showToast(`${updated} updated; stopped because ${failure instanceof Error ? failure.message : "the server rejected a change"}`);
    } else {
      showToast(`${message}: ${updated} updated`);
    }
  };

  const toggleLive = async (p: Product) => {
    const nextLive = p.published === false;
    setSaving(true);
    try {
      await savePatch(p, { published: nextLive });
      logActivity(who, `${nextLive ? "showed" : "hid"} ${p.name}`);
      showToast(nextLive ? "Product is visible on the shop" : "Product hidden from the shop");
      syncRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not update product visibility");
    } finally {
      setSaving(false);
    }
  };

  const setBulkVisibility = (published: boolean) => {
    const word = published ? "made visible" : "hid";
    void apply(() => ({ published }), word);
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
    let failed = 0;
    let firstError = "";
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
      try {
        await savePatch(p, patch);
        updated++;
      } catch (err) {
        failed++;
        if (!firstError) firstError = err instanceof Error ? err.message : "The server rejected a change.";
      }
    }
    if (updated > 0) {
      logActivity(who, `imported a CSV: ${updated} updated, ${skipped} skipped`);
      syncRefresh();
    }
    showToast(`CSV import: ${updated} updated, ${skipped} skipped, ${failed} failed${firstError ? ` — ${firstError}` : ""}`);
    if (fileInput.current) fileInput.current.value = "";
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-display text-3xl">Products &amp; stock</h2>
        <Link href="/admin/products/new" className={btnPrimary}>Add a new style</Link>
      </div>
      <p className="mt-2 text-mist">
        {backendOn
          ? "Change a price or stock count and it updates on the shop. Click a name to edit everything."
          : "Changes are saved only in this browser until the shared shop backend is connected. Click a name to edit everything."}
      </p>

      {!backendOn ? (
        <div className="mt-4 rounded-md border border-gold/40 bg-gold/10 p-4">
          <p className="font-semibold text-gold">Product changes are not shared between devices</p>
          <p className="mt-1 text-xs text-mist">The shared shop backend is not connected. Product changes will be saved only in this browser.</p>
        </div>
      ) : null}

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
              <button type="button" disabled={bulkPrice === "" || saving} className={btnOutline} onClick={() => { void apply(() => ({ price: toMoney(bulkPrice) }), `set price to ${bulkPrice}`); setBulkPrice(""); }}>Apply</button>
            </span>
          </label>
          <label className="text-xs uppercase tracking-[0.2em] text-mist">Add units to every size
            <span className="mt-1 flex gap-2">
              <input type="number" min={0} value={bulkStock} onChange={(e) => setBulkStock(e.target.value)} className={`${cell} w-20`} />
              <button type="button" disabled={bulkStock === "" || saving} className={btnOutline} onClick={() => { void apply((p) => ({ stock: Object.fromEntries(SIZES.map((z) => [z, p.stock[z] + toInt(bulkStock)])) as typeof p.stock }), `added ${bulkStock} units per size`); setBulkStock(""); }}>Add</button>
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
                        if (v !== p.price) {
                          setSaving(true);
                          void savePatch(p, { price: v }).then(() => {
                            logActivity(who, `changed the price of ${p.name} to ${v ?? "none"}`);
                            showToast("Price updated");
                            syncRefresh();
                          }).catch((err: unknown) => showToast(err instanceof Error ? err.message : "Could not update price"))
                            .finally(() => setSaving(false));
                        }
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
                              if (v !== p.stock[s]) {
                                setSaving(true);
                                void savePatch(p, { stock: { ...p.stock, [s]: v } }).then(() => {
                                  logActivity(who, `set ${p.name} size ${s} stock to ${v}`);
                                  showToast("Stock updated");
                                  syncRefresh();
                                }).catch((err: unknown) => showToast(err instanceof Error ? err.message : "Could not update stock"))
                                  .finally(() => setSaving(false));
                              }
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
                    disabled={saving}
                    onClick={() => void toggleLive(p)}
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

      {!backendOn && edits.removed.length > 0 && (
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
                      if (!prod) throw new Error("Could not find the product to delete.");
                      if (backendOn) await deleteSharedProduct(prod);
                      else deleteProduct(target.slug, target.isBase);
                    } catch (err) {
                      showToast(err instanceof Error ? err.message : "Could not delete from backend");
                      return;
                    }
                  } else {
                    deleteProduct(target.slug, target.isBase);
                  }
                  syncRefresh();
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
