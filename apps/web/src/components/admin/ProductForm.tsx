"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { refreshCatalogue, saveProduct, useAllProducts, useBaseSlugs } from "@/components/CatalogueProvider";
import { backendOn, storeApi } from "@/lib/api";
import { getSharedProductId, persistProductVariants } from "@/lib/admin-products";
import type { Badge, ColorVariant, Colour, Product, ProductImage, Sleeve } from "@/data/products";
import { colorHex, PRESET_COLORS, sleeveOptions } from "@/lib/catalogue";
import { uploadProductImage } from "@/lib/images";
import { useSaveSettings, useSiteSettings } from "@/lib/settings";
import { logActivity, useCurrentUser } from "@/lib/stores";
import { showToast } from "@/lib/toast";
import { SIZES, type Size } from "@/lib/types";
import { btnGhost, btnOutline, btnPrimary, input, label } from "@/lib/ui";

const slugify = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

type Draft = {
  name: string;
  localName: string;
  localMeaning: string;
  position: string;
  preorderOpen: boolean;
  readyBy: string;
  slug: string;
  note: string;
  description: string;
  sleeve: Sleeve;
  colour: Colour;
  price: string;
  compareAt: string;
  badge: Badge | "";
  includesTrousers: boolean;
  stock: Record<Size, string>;
  features: string;
  published: boolean;
  images: ProductImage[];
  hasColorVariants: boolean;
  colorVariants: ColorVariant[];
  colourHex: string;
};

/** Map Medusa / API field names to human-readable labels for inline errors. */
const FIELD_LABELS: Record<string, string> = {
  title: "Name",
  slug: "Web address",
  handle: "Web address",
  price: "Price",
  description: "Description",
  images: "Photos",
  status: "Published",
  thumbnail: "Main photo",
};

/** Returns the smallest positive integer not already used as a position. */
function nextAvailablePosition(all: Product[]): number {
  const taken = new Set(all.map((p) => p.position).filter((n): n is number => n !== undefined));
  let pos = 1;
  while (taken.has(pos)) pos++;
  return pos;
}

function toDraft(p?: Product, autoPosition?: number): Draft {
  const initColour = p?.colour ?? "White";
  return {
    name: p?.name ?? "",
    localName: p?.localName ?? "",
    localMeaning: p?.localMeaning ?? "",
    position: p?.position !== undefined ? String(p.position) : autoPosition !== undefined ? String(autoPosition) : "",
    preorderOpen: p?.preorder?.open ?? false,
    readyBy: p?.preorder?.readyBy ?? "",
    slug: p?.slug ?? "",
    note: p?.note ?? "",
    description: p?.description ?? "",
    sleeve: p?.sleeve ?? "Long sleeve",
    colour: initColour,
    colourHex: p?.colourHex ?? (p?.colour ? colorHex(p.colour) : "#FFFFFF"),
    price: p?.price !== undefined ? String(p.price) : "",
    compareAt: p?.compareAtPrice !== undefined ? String(p.compareAtPrice) : "",
    badge: p?.badge ?? "",
    includesTrousers: Boolean(p?.includesTrousers),
    stock: Object.fromEntries(SIZES.map((s) => [s, String(p?.stock[s] ?? 0)])) as Record<Size, string>,
    features: p?.features.join("\n") ?? "",
    published: p?.published !== false,
    images: p?.images ?? [],
    hasColorVariants: Boolean(p?.colorVariants && p.colorVariants.length > 0),
    colorVariants: p?.colorVariants ? [...p.colorVariants] : [],
  };
}

function Editor({ existing }: { existing?: Product }) {
  const router = useRouter();
  const all = useAllProducts();
  const baseSlugs = useBaseSlugs();
  const me = useCurrentUser();
  const { heroSlugs } = useSiteSettings();
  const saveSettings = useSaveSettings();
  const [inSlideshow, setInSlideshow] = useState(() =>
    Boolean(existing?.slug && Array.isArray(heroSlugs) && heroSlugs.includes(existing.slug))
  );
  const [slideshowTouched, setSlideshowTouched] = useState(false);

  useEffect(() => {
    if (!slideshowTouched && existing?.slug && Array.isArray(heroSlugs)) {
      setInSlideshow(heroSlugs.includes(existing.slug));
    }
  }, [existing?.slug, heroSlugs, slideshowTouched]);
  const fileInput = useRef<HTMLInputElement>(null);
  const positionInputRef = useRef<HTMLInputElement>(null);
  // For new products, auto-assign the lowest available position
  const [d, setD] = useState<Draft>(() =>
    toDraft(existing, existing ? undefined : nextAvailablePosition(all))
  );
  const [slugTouched, setSlugTouched] = useState(Boolean(existing));

  // Upload progress: how many files done out of total
  const [uploadedCount, setUploadedCount] = useState(0);
  const [totalFiles, setTotalFiles] = useState(0);
  // Per-file progress (0–100) for the currently uploading file
  const [fileProgress, setFileProgress] = useState(0);

  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Field-level errors keyed by field name
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Position conflict: set when the chosen position is already taken
  const [positionConflict, setPositionConflict] = useState<{
    position: number;
    conflictProduct: Product;
    pendingProduct: Product;
    pendingSlug: string;
    targetHref: string;
  } | null>(null);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDirty(true);
    setD((cur) => ({ ...cur, [k]: v }));
  };

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    const onLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || anchor.target === "_blank") return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      setPendingHref(href);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onLinkClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onLinkClick, true);
    };
  }, [dirty]);

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    setBusy(true);
    setUploadedCount(0);
    setTotalFiles(files.length);
    setFileProgress(0);

    const added: ProductImage[] = [];
    for (const f of [...files]) {
      try {
        const src = await uploadProductImage(f, (pct) => setFileProgress(pct));
        added.push({ src, alt: d.name || "Product photo", kind: "photo" });
        setUploadedCount((n) => n + 1);
        setFileProgress(0);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not upload that photo.");
        break;
      }
    }

    if (added.length > 0) {
      setDirty(true);
      setD((cur) => ({ ...cur, images: [...cur.images, ...added] }));
    }
    setBusy(false);
    setTotalFiles(0);
    setUploadedCount(0);
    setFileProgress(0);
    if (fileInput.current) fileInput.current.value = "";
  };

  const move = (i: number, dir: -1 | 1) => {
    setDirty(true);
    setD((cur) => {
      const imgs = [...cur.images];
      const j = i + dir;
      if (j < 0 || j >= imgs.length) return cur;
      [imgs[i], imgs[j]] = [imgs[j], imgs[i]];
      return { ...cur, images: imgs };
    });
  };

  /**
   * Final commit: persists `product` (and optionally `displaced` if switching positions).
   * Does NOT perform any validation — call only after validation passes.
   */
  const commitSave = async (
    product: Product,
    slug: string,
    targetHref: string,
    displaced?: Product,
  ) => {
    if (backendOn) {
      setSaving(true);
      try {
        let productId = existing?.id;
        // If we don't have an ID but have an existing slug, look it up on Medusa
        if (!productId && existing?.slug) {
          const lookup = await storeApi<{ products: Array<{ id: string; handle: string }> }>(
            `/admin/products?handle=${encodeURIComponent(existing.slug)}`,
            { auth: true }
          );
          productId = lookup?.products?.[0]?.id;
          if (!productId) throw new Error(`Could not find "${existing.name}" in the shared product database.`);
        }
        if (!productId && !existing) {
          const lookup = await storeApi<{ products: Array<{ id: string }> }>(
            `/admin/products?handle=${encodeURIComponent(product.slug)}&fields=id,handle&limit=1`,
            { auth: true },
          );
          productId = lookup.products[0]?.id;
        }

        const metadata = {
          note: product.note,
          local_name: product.localName ?? null,
          local_meaning: product.localMeaning ?? null,
          sleeve: product.sleeve,
          colour: product.colour,
          colour_hex: product.colourHex ?? null,
          includes_trousers: Boolean(product.includesTrousers),
          badge: product.badge ?? null,
          features: product.features,
          compare_at_price: product.compareAtPrice ?? null,
          preorder: Boolean(product.preorder?.open),
          ready_by: product.preorder?.readyBy ?? null,
          color_variants: product.colorVariants ?? null,
          position: product.position ?? null,
          image_kinds: product.images.map((img) => img.kind),
          published: product.published !== false,
        };

        if (productId) {
          // Update existing product on Medusa
          const body = {
            title: product.name,
            handle: product.slug,
            description: product.description,
            status: product.published ? "published" : "draft",
            thumbnail: product.images[0]?.src,
            images: product.images.map((i) => ({ url: i.src })),
            metadata,
          };
          await storeApi(`/admin/products/${productId}`, { method: "POST", body, auth: true });
        } else {
          // Create new product on Medusa
          const body = {
            title: product.name,
            handle: product.slug,
            description: product.description,
            status: product.published ? "published" : "draft",
            thumbnail: product.images[0]?.src,
            images: product.images.map((i) => ({ url: i.src })),
            options: [{ title: "Size", values: ["L", "XL", "2XL", "3XL"] }],
            variants: SIZES.map((size) => ({
              title: size,
              sku: `UM-${product.slug}-${size}`.toUpperCase(),
              options: { Size: size },
              manage_inventory: true,
              allow_backorder: false,
              prices: [{ amount: product.price ?? 300, currency_code: "ghs" }],
            })),
            sales_channels: [
              { id: "sc_01M4TMP37T47S11X5P2CAZ0KQH" }, // Website
              { id: "sc_01M4TMP37TQA3F8EEXHZ57NEB7" }, // Mobile app
            ],
            metadata,
          };
          const created = await storeApi<{ product: { id: string } }>("/admin/products", { method: "POST", body, auth: true });
          productId = created.product?.id;
          if (!productId) throw new Error("Medusa created the product but returned no product ID.");
          product.id = productId;
        }

        if (!productId) throw new Error("Could not resolve the shared product ID.");
        await persistProductVariants(productId, product, existing);

        // If we're displacing another product's position, update it too
        if (displaced) {
          const displacedId = await getSharedProductId(displaced);
          await storeApi(`/admin/products/${displacedId}`, {
            method: "POST",
            body: { metadata: { position: displaced.position ?? null } },
            auth: true,
          });
        }
      } catch (err) {
        setSaving(false);
        const msg = err instanceof Error ? err.message : "Failed to save to backend server.";
        setError(`Backend error: ${msg}`);
        return;
      }
      setSaving(false);
    }

    if (!backendOn) {
      saveProduct(product, baseSlugs.has(existing ? existing.slug : slug), existing?.slug);
      if (displaced) saveProduct(displaced, baseSlugs.has(displaced.slug));
    }

    // Update homepage slideshow selection (and propagate slug rename)
    const baseHeroSlugs = existing?.slug
      ? heroSlugs.map((s) => (s === existing.slug ? slug : s))
      : heroSlugs;
    const filteredSlugs = baseHeroSlugs.filter((s) => s !== slug);
    let nextSlugs: string[];
    if (inSlideshow) {
      if (filteredSlugs.length >= 6) {
        // If already at capacity (6), replace the 6th slide with this shirt
        nextSlugs = [...filteredSlugs.slice(0, 5), slug];
      } else {
        nextSlugs = [...filteredSlugs, slug];
      }
    } else {
      nextSlugs = filteredSlugs;
    }
    if (JSON.stringify(nextSlugs) !== JSON.stringify(heroSlugs)) {
      try {
        await saveSettings({ heroSlugs: nextSlugs });
      } catch (err) {
        setError(`The product was saved, but the homepage slideshow could not be updated: ${err instanceof Error ? err.message : "please update slideshow under Homepage Settings."}`);
        return;
      }
    }

    setDirty(false);
    if (backendOn) {
      refreshCatalogue();
      void fetch("/api/revalidate", { method: "POST" }).catch(() => {});
    }
    logActivity(me?.name ?? "Admin", `${existing ? "edited" : "added"} ${product.name}`);
    showToast(existing ? "Changes saved" : "New style added");
    router.push(targetHref);
  };

  const saveAndNavigate = async (targetHref = "/admin/products") => {
    setError("");
    setFieldErrors({});

    const slug = slugify(d.slug || d.name);
    if (!d.name.trim()) return setError("Give the style a name.");
    if (!slug) return setError("The web address (slug) cannot be empty.");
    if (all.some((p) => p.slug === slug && p.slug !== existing?.slug)) {
      setFieldErrors({ slug: "Another product already uses that web address." });
      return setError("Another product already uses that web address. Change the slug.");
    }
    if (d.images.length === 0) return setError("Add at least one photo.");

    const price = d.price.trim() === "" ? undefined : Math.max(0, Math.round(Number(d.price) * 100) / 100);
    if (price !== undefined && Number.isNaN(price)) return setError("Price must be a number.");

    const compareAtPrice = d.compareAt.trim() === "" ? undefined : Math.max(0, Math.round(Number(d.compareAt) * 100) / 100);
    if (compareAtPrice !== undefined && Number.isNaN(compareAtPrice)) return setError("The old price must be a number.");
    if (compareAtPrice !== undefined && price !== undefined && compareAtPrice <= price)
      return setError("The old price should be higher than the current price, or leave it empty.");

    const position = d.position.trim() ? Math.max(1, Math.floor(Number(d.position))) : undefined;

    const colorVariants = d.hasColorVariants && d.colorVariants.length > 0
      ? d.colorVariants.filter((v) => v.colour.trim() && v.images.length > 0)
      : undefined;

    const product: Product = {
      ...(existing ?? {}),
      slug,
      position,
      name: d.name.trim(),
      localName: d.localName.trim() || undefined,
      localMeaning: d.localMeaning.trim() || undefined,
      preorder: d.preorderOpen ? { open: true, readyBy: d.readyBy.trim() || undefined } : undefined,
      note: d.note.trim() || d.name.trim(),
      description: d.description.trim(),
      sleeve: d.sleeve,
      colour: d.colour.trim() || "White",
      colourHex: d.colourHex.trim() || undefined,
      colorVariants,
      features: d.features.split("\n").map((f) => f.trim()).filter(Boolean),
      price,
      compareAtPrice,
      badge: d.badge || undefined,
      includesTrousers: d.includesTrousers,
      stock: Object.fromEntries(SIZES.map((s) => [s, Math.max(0, Math.floor(Number(d.stock[s]) || 0))])) as Record<Size, number>,
      published: d.published,
      images: d.images.map((img) => ({ ...img, alt: img.alt || d.name.trim() })),
    };

    // Check for position conflict — show modal instead of inline error
    if (position !== undefined) {
      const conflictProduct = all.find((p) => p.slug !== slug && p.position === position);
      if (conflictProduct) {
        setPositionConflict({ position, conflictProduct, pendingProduct: product, pendingSlug: slug, targetHref });
        return;
      }
    }

    await commitSave(product, slug, targetHref);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void saveAndNavigate("/admin/products");
  };

  // Upload progress display values
  const isUploading = busy && totalFiles > 0;
  const overallPct = totalFiles > 0
    ? Math.round(((uploadedCount + fileProgress / 100) / totalFiles) * 100)
    : 0;

  return (
    <form onSubmit={submit} className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-display text-3xl">{existing ? `Edit: ${existing.name}` : "Add a new style"}</h2>
        {existing && <Link href={`/shop/${d.slug || existing.slug}`} className="text-sm text-gold underline-offset-4 hover:underline">View on shop ↗</Link>}
      </div>

      <fieldset className="space-y-6">
        <legend className="mb-2 text-xs uppercase tracking-[0.3em] text-gold">Photos (Primary)</legend>
        <p className="text-sm text-mist">First photo is the main one. Use “Model” for people wearing it and “Studio” for the shirt on its own.</p>

        {/* Upload progress bar */}
        {isUploading && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-mist">
              <span>Uploading photo {uploadedCount + 1} of {totalFiles}…</span>
              <span>{overallPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gold transition-all duration-200"
                style={{ width: `${overallPct}%` }}
              />
            </div>
          </div>
        )}

        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {d.images.map((img, i) => (
            <li key={`${i}-${img.src.slice(-24)}`} className="rounded-sm border border-white/10 bg-navy-soft p-2">
              <div className={`relative aspect-4/5 overflow-hidden rounded-sm ${img.kind === "flat" ? "bg-[#e8ebf0]" : "bg-navy-deep"}`}>
                <Image src={img.src} alt={img.alt} fill sizes="200px" className={img.kind === "flat" ? "object-contain" : "object-cover"} />
                {i === 0 && <span className="absolute left-2 top-2 rounded-full bg-gold px-2 py-0.5 text-[0.65rem] font-bold text-navy">Main</span>}
              </div>
              <div className="mt-2 flex items-center justify-between gap-1">
                <select
                  aria-label={`Photo ${i + 1} type`}
                  value={img.kind}
                  onChange={(e) => set("images", d.images.map((x, j) => (j === i ? { ...x, kind: e.target.value as ProductImage["kind"] } : x)))}
                  className="rounded-md border border-white/15 bg-navy-deep px-2 py-1 text-xs"
                >
                  <option value="photo">Model</option>
                  <option value="flat">Studio</option>
                </select>
                <span className="flex gap-1">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move earlier" className="h-7 w-7 rounded-md border border-white/15 disabled:opacity-30">←</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === d.images.length - 1} aria-label="Move later" className="h-7 w-7 rounded-md border border-white/15 disabled:opacity-30">→</button>
                  <button type="button" onClick={() => set("images", d.images.filter((_, j) => j !== i))} aria-label="Remove photo" className="h-7 w-7 rounded-md border border-white/15 text-red-700 dark:text-red-300">✕</button>
                </span>
              </div>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              disabled={busy}
              className="flex aspect-4/5 w-full flex-col items-center justify-center gap-2 rounded-sm border border-dashed border-gold/50 text-gold hover:bg-gold/10 disabled:opacity-50"
            >
              <span className="text-3xl leading-none">+</span>
              <span className="text-sm">{busy ? "Uploading…" : "Add photos"}</span>
            </button>
          </li>
        </ul>
        <input ref={fileInput} type="file" accept="image/*" multiple onChange={(e) => addFiles(e.target.files)} className="sr-only" aria-label="Choose product photos" />
      </fieldset>

      {/* Colours & Variants Section */}
      <fieldset className="space-y-6">
        <legend className="mb-2 text-xs uppercase tracking-[0.3em] text-gold">Colours & Variants</legend>

        {/* Primary / First Colour */}
        <div className="rounded-md border border-gold/30 bg-navy-deep p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
            <div className="flex items-center gap-3">
              <span
                className="h-7 w-7 rounded-full border border-white/30 shadow-inner"
                style={{ backgroundColor: d.colourHex || colorHex(d.colour) }}
              />
              <div>
                <span className="font-semibold text-ivory">{d.colour || "Primary colour"}</span>
                <span className="ml-2 rounded-full bg-gold/20 px-2 py-0.5 text-[0.65rem] font-bold text-gold">
                  First / Main
                </span>
              </div>
            </div>
            <p className="text-xs text-mist">Shown first on shop grid · Matches primary photos above</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label}>Primary colour name</label>
              <input
                value={d.colour}
                onChange={(e) => {
                  const name = e.target.value;
                  const matchPreset = PRESET_COLORS.find((p) => p.name.toLowerCase() === name.toLowerCase());
                  const hex = matchPreset ? matchPreset.hex : d.colourHex;
                  set("colour", name);
                  if (matchPreset) set("colourHex", hex);
                }}
                placeholder="e.g. White, Emerald Green, Navy"
                className={input}
              />
            </div>

            <div>
              <label className={label}>Colour palette</label>
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(d.colourHex || "") ? d.colourHex : colorHex(d.colour)}
                    onChange={(e) => {
                      const hex = e.target.value;
                      set("colourHex", hex);
                    }}
                    title="Pick custom color"
                    className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-white/20 bg-navy-deep p-1"
                  />
                  <input
                    type="text"
                    value={d.colourHex || colorHex(d.colour)}
                    onChange={(e) => {
                      let hex = e.target.value.trim();
                      if (hex && !hex.startsWith("#")) hex = "#" + hex;
                      set("colourHex", hex);
                    }}
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      const normalised = val.startsWith("#") ? val : "#" + val;
                      if (!/^#[0-9a-fA-F]{6}$/.test(normalised)) {
                        set("colourHex", d.colourHex || colorHex(d.colour));
                      }
                    }}
                    placeholder="#rrggbb"
                    maxLength={7}
                    spellCheck={false}
                    className={`${input} w-28 font-mono text-sm`}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_COLORS.map((pc) => (
                    <button
                      key={pc.name}
                      type="button"
                      title={pc.name}
                      onClick={() => {
                        set("colour", pc.name);
                        set("colourHex", pc.hex);
                      }}
                      className="h-6 w-6 rounded-full border border-white/20 transition-transform hover:scale-110"
                      style={{ backgroundColor: pc.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={d.hasColorVariants}
            onChange={(e) => {
              const on = e.target.checked;
              set("hasColorVariants", on);
              if (on && d.colorVariants.length === 0) {
                set("colorVariants", [{ colour: "Emerald Green", hex: "#065F46", images: [] }]);
              }
            }}
            className="mt-1 h-5 w-5 accent-gold"
          />
          <span>
            Available in other colours
            <span className="block text-sm text-mist">
              Offer this shirt in other fabric shades with their own photos. Shoppers can click colour circles to view.
            </span>
          </span>
        </label>

        {d.hasColorVariants && (
          <div className="space-y-6 rounded-md border border-white/10 bg-navy-soft/60 p-5">
            {d.colorVariants.map((v, vIdx) => (
              <div key={vIdx} className="space-y-4 rounded-md border border-white/10 bg-navy-deep p-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-3">
                    <span
                      className="h-7 w-7 rounded-full border border-white/30 shadow-inner"
                      style={{ backgroundColor: v.hex || colorHex(v.colour) }}
                    />
                    <span className="font-semibold">{v.colour || `Colour variant #${vIdx + 1}`}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      set("colorVariants", d.colorVariants.filter((_, idx) => idx !== vIdx));
                    }}
                    className="text-xs text-red-400 hover:underline"
                  >
                    Remove colour
                  </button>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className={label}>Colour name</label>
                    <input
                      value={v.colour}
                      onChange={(e) => {
                        const name = e.target.value;
                        const matchPreset = PRESET_COLORS.find((p) => p.name.toLowerCase() === name.toLowerCase());
                        const hex = matchPreset ? matchPreset.hex : v.hex;
                        set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, colour: name, hex } : x));
                      }}
                      placeholder="e.g. Emerald Green, White, Navy"
                      className={input}
                    />
                  </div>

                  <div>
                    <label className={label}>Colour palette</label>
                    <div className="space-y-2">
                      {/* Color picker + pasteable hex text input */}
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(v.hex || "") ? v.hex : colorHex(v.colour)}
                          onChange={(e) => {
                            const hex = e.target.value;
                            set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, hex } : x));
                          }}
                          title="Pick custom color"
                          className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-white/20 bg-navy-deep p-1"
                        />
                        <input
                          type="text"
                          value={v.hex || colorHex(v.colour)}
                          onChange={(e) => {
                            let hex = e.target.value.trim();
                            if (hex && !hex.startsWith("#")) hex = "#" + hex;
                            set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, hex } : x));
                          }}
                          onBlur={(e) => {
                            // On blur, revert to stored value if what was typed is not a valid 6-digit hex
                            const val = e.target.value.trim();
                            const normalised = val.startsWith("#") ? val : "#" + val;
                            if (!/^#[0-9a-fA-F]{6}$/.test(normalised)) {
                              set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, hex: x.hex || colorHex(x.colour) } : x));
                            }
                          }}
                          placeholder="#rrggbb"
                          maxLength={7}
                          spellCheck={false}
                          className={`${input} w-28 font-mono text-sm`}
                        />
                      </div>
                      {/* Preset colour swatches */}
                      <div className="flex flex-wrap gap-1.5">
                        {PRESET_COLORS.map((pc) => (
                          <button
                            key={pc.name}
                            type="button"
                            title={pc.name}
                            onClick={() => {
                              set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, colour: pc.name, hex: pc.hex } : x));
                            }}
                            className="h-6 w-6 rounded-full border border-white/20 transition-transform hover:scale-110"
                            style={{ backgroundColor: pc.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Photos for this alternate colour */}
                <div className="space-y-2 pt-2">
                  <p className="text-xs uppercase tracking-wider text-mist">Photos in {v.colour || "this colour"} ({v.images.length})</p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {v.images.map((img, imgIdx) => (
                      <div key={imgIdx} className="relative aspect-4/5 overflow-hidden rounded-sm border border-white/10 bg-navy-soft">
                        <Image src={img.src} alt={img.alt} fill sizes="150px" className="object-cover" />
                        <button
                          type="button"
                          onClick={() => {
                            set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, images: x.images.filter((_, j) => j !== imgIdx) } : x));
                          }}
                          className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-navy/80 text-xs text-red-300 hover:bg-navy"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    <div>
                      <label className="flex aspect-4/5 w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-sm border border-dashed border-gold/50 text-gold hover:bg-gold/10">
                        <span className="text-2xl leading-none">+</span>
                        <span className="text-xs">Add photos</span>
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={async (e) => {
                            const files = e.target.files;
                            if (!files?.length) return;
                            setDirty(true); // mark dirty immediately so navigation prompt fires even mid-upload
                            setBusy(true);
                            setTotalFiles(files.length);
                            setUploadedCount(0);
                            const added: ProductImage[] = [];
                            for (const f of [...files]) {
                              try {
                                const src = await uploadProductImage(f, (pct) => setFileProgress(pct));
                                added.push({ src, alt: `${d.name} (${v.colour})`, kind: "photo" });
                                setUploadedCount((n) => n + 1);
                              } catch (err) {
                                setError(err instanceof Error ? err.message : "Failed to upload photo");
                              }
                            }
                            if (added.length > 0) {
                              set("colorVariants", d.colorVariants.map((x, idx) => idx === vIdx ? { ...x, images: [...x.images, ...added] } : x));
                            }
                            setBusy(false);
                            setTotalFiles(0);
                            setUploadedCount(0);
                            e.target.value = "";
                          }}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                set("colorVariants", [...d.colorVariants, { colour: "Navy", hex: "#1E293B", images: [] }]);
              }}
              className={`${btnOutline} text-xs py-2`}
            >
              + Add another colour
            </button>
          </div>
        )}
      </fieldset>

      <fieldset className="grid gap-6 sm:grid-cols-2">
        <legend className="mb-4 text-xs uppercase tracking-[0.3em] text-gold">Basics</legend>
        <div className="sm:col-span-2">
          <label htmlFor="p-name" className={label}>Name</label>
          <input
            id="p-name"
            value={d.name}
            onChange={(e) => {
              set("name", e.target.value);
              if (!slugTouched) set("slug", slugify(e.target.value));
            }}
            className={input}
            placeholder="The Royal Kente Shirt"
          />
        </div>
        <div>
          <label htmlFor="p-local" className={label}>Local name (Twi)</label>
          <input id="p-local" value={d.localName} onChange={(e) => set("localName", e.target.value)} className={input} placeholder="Odehye" />
          <p className="mt-1 text-xs text-mist">Shown first on the shop, with the name above beneath it.</p>
        </div>
        <div>
          <label htmlFor="p-meaning" className={label}>What it means</label>
          <input id="p-meaning" value={d.localMeaning} onChange={(e) => set("localMeaning", e.target.value)} className={input} placeholder="royalty" />
        </div>
        <div>
          <label htmlFor="p-slug" className={label}>Web address</label>
          <input
            id="p-slug"
            value={d.slug}
            onChange={(e) => { setSlugTouched(true); set("slug", slugify(e.target.value)); }}
            className={`${input} ${fieldErrors.slug ? "border-red-400" : ""}`}
            placeholder="e.g. royal-kente-shirt"
          />
          <p className="mt-1 text-xs text-mist">/shop/{d.slug || "…"}</p>
          {fieldErrors.slug && <p className="mt-1 text-xs text-red-400">{fieldErrors.slug}</p>}
        </div>
        <div>
          <label htmlFor="p-pos" className={label}>Shop display position (optional)</label>
          <input
            id="p-pos"
            ref={positionInputRef}
            type="number"
            min={1}
            value={d.position}
            onChange={(e) => set("position", e.target.value)}
            className={`${input} ${fieldErrors.position ? "border-red-400" : ""}`}
            placeholder="e.g. 1 (shows at top of shop)"
          />
          <p className="mt-1 text-xs text-mist">Leave empty for default order, or set 1 to place this design first on the shop.</p>
          {fieldErrors.position && <p className="mt-1 text-xs text-red-400">{fieldErrors.position}</p>}
        </div>
        <div>
          <label htmlFor="p-price" className={label}>Price (GH₵)</label>
          <input
            id="p-price"
            type="number"
            min={0}
            step="0.01"
            value={d.price}
            onChange={(e) => set("price", e.target.value)}
            className={`${input} ${fieldErrors.price ? "border-red-400" : ""}`}
            placeholder="e.g. 550"
          />
          {fieldErrors.price && <p className="mt-1 text-xs text-red-400">{fieldErrors.price}</p>}
        </div>
        <div>
          <label htmlFor="p-compare" className={label}>Old price (GH₵, optional, shows crossed out)</label>
          <input id="p-compare" type="number" min={0} step="0.01" value={d.compareAt} onChange={(e) => set("compareAt", e.target.value)} className={input} placeholder="e.g. 400" />
        </div>
        <div>
          <label htmlFor="p-badge" className={label}>Badge (optional)</label>
          <select id="p-badge" value={d.badge} onChange={(e) => set("badge", e.target.value as Badge | "")} className={input}>
            <option value="">None</option>
            <option>New</option>
            <option>Signature</option>
            <option>Popular</option>
            <option>Limited edition</option>
          </select>
        </div>
        <label className="flex items-start gap-3 sm:col-span-2">
          <input type="checkbox" checked={d.preorderOpen} onChange={(e) => set("preorderOpen", e.target.checked)} className="mt-1 h-5 w-5 accent-gold" />
          <span>
            Open for pre-order
            <span className="block text-sm text-mist">Made after the customer orders, so stock counts do not limit it. It appears on the Pre-order page.</span>
          </span>
        </label>
        {d.preorderOpen && (
          <div className="sm:col-span-2">
            <label htmlFor="p-ready" className={label}>Expected ready (shown to customers)</label>
            <input id="p-ready" value={d.readyBy} onChange={(e) => set("readyBy", e.target.value)} className={input} placeholder="Mid-February" />
          </div>
        )}
        <label className="flex items-start gap-3 sm:col-span-2">
          <input type="checkbox" checked={d.includesTrousers} onChange={(e) => set("includesTrousers", e.target.checked)} className="mt-1 h-5 w-5 accent-gold" />
          <span>
            Comes with matching trousers
            <span className="block text-sm text-mist">Untick this if the shirt is sold on its own. The product page will then say &ldquo;Shirt only&rdquo;.</span>
          </span>
        </label>
        <div>
          <label htmlFor="p-sleeve" className={label}>Sleeve</label>
          <select id="p-sleeve" value={d.sleeve} onChange={(e) => set("sleeve", e.target.value as Sleeve)} className={input}>
            {sleeveOptions.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="p-note" className={label}>Short line (shown on cards)</label>
          <input id="p-note" value={d.note} onChange={(e) => set("note", e.target.value)} className={input} placeholder="White shirt with green and gold kente panel" />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="p-desc" className={label}>Description</label>
          <textarea
            id="p-desc"
            rows={4}
            value={d.description}
            onChange={(e) => set("description", e.target.value)}
            className={`${input} ${fieldErrors.description ? "border-red-400" : ""}`}
          />
          {fieldErrors.description && <p className="mt-1 text-xs text-red-400">{fieldErrors.description}</p>}
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="p-feat" className={label}>Features (one per line)</label>
          <textarea id="p-feat" rows={5} value={d.features} onChange={(e) => set("features", e.target.value)} className={input} placeholder={"Green and gold print panel\nBlack buttons"} />
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-4 text-xs uppercase tracking-[0.3em] text-gold">Stock by size</legend>
        <div className="flex flex-wrap gap-4">
          {SIZES.map((s) => (
            <label key={s} className="text-center text-sm text-mist">
              {s}
              <input type="number" min={0} value={d.stock[s]} onChange={(e) => set("stock", { ...d.stock, [s]: e.target.value })} className={`${input} mt-1 w-24 text-center`} />
            </label>
          ))}
        </div>
      </fieldset>

      <div className="space-y-4 rounded-md border border-white/10 bg-navy-soft/60 p-4">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={d.published}
            onChange={(e) => set("published", e.target.checked)}
            className="mt-1 h-5 w-5 accent-gold"
          />
          <span>
            <span className="font-semibold text-ivory">Visible on the shop</span>
            <span className="block text-sm text-mist">
              When checked, this design appears in the shop catalogue for customers to browse.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-3 border-t border-white/10 pt-4">
          <input
            type="checkbox"
            checked={inSlideshow}
            onChange={(e) => {
              setDirty(true);
              setSlideshowTouched(true);
              setInSlideshow(e.target.checked);
            }}
            className="mt-1 h-5 w-5 accent-gold"
          />
          <span>
            <span className="font-semibold text-ivory">Show on homepage slideshow</span>
            <span className="block text-sm text-mist">
              Feature this shirt in the rotating carousel on the homepage (works even when hidden from the shop).
            </span>
            {heroSlugs.length >= 6 && !heroSlugs.includes(existing?.slug ?? "") && inSlideshow && (
              <span className="block text-xs text-amber-300 mt-1">
                The slideshow is currently at capacity (6 shirts). Saving will set this shirt as the 6th slide.
              </span>
            )}
          </span>
        </label>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-red-400/10 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button type="submit" className={btnPrimary} disabled={busy || saving}>
          {saving ? "Saving…" : existing ? "Save changes" : "Add to shop"}
        </button>
        <Link href="/admin/products" className={btnGhost}>Cancel</Link>
        {!existing && <button type="button" className={btnOutline} onClick={() => { setD(toDraft(undefined, nextAvailablePosition(all))); setInSlideshow(false); setDirty(false); }}>Reset</button>}
      </div>

      {pendingHref && (
        <div role="dialog" aria-modal="true" aria-label="Unsaved changes" className="fixed inset-0 z-90 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-md border border-gold/30 bg-navy-deep p-6 shadow-2xl">
            <p className="text-xs uppercase tracking-[0.25em] text-gold">Unsaved changes</p>
            <h3 className="mt-1 font-display text-2xl">Save before leaving?</h3>
            <p className="mt-2 text-sm text-mist">
              You have unsaved edits on <span className="font-semibold text-ivory">{d.name || "this shirt"}</span>. Would you like to save them before leaving?
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => setPendingHref(null)}
                className={btnGhost}
              >
                Stay
              </button>
              <button
                type="button"
                onClick={() => {
                  const dest = pendingHref;
                  setDirty(false);
                  setPendingHref(null);
                  router.push(dest);
                }}
                className={btnOutline}
              >
                Discard
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const dest = pendingHref;
                  setPendingHref(null);
                  void saveAndNavigate(dest);
                }}
                className={btnPrimary}
              >
                {saving ? "Saving…" : "Save & leave"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Position conflict modal */}
      {positionConflict && (
        <div role="dialog" aria-modal="true" aria-label="Position conflict" className="fixed inset-0 z-90 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-md border border-gold/30 bg-navy-deep p-6 shadow-2xl">
            <p className="text-xs uppercase tracking-[0.25em] text-gold">Position conflict</p>
            <h3 className="mt-1 font-display text-2xl">Spot #{positionConflict.position} is taken</h3>
            <p className="mt-2 text-sm text-mist">
              <span className="font-semibold text-ivory">{positionConflict.conflictProduct.name}</span> is already at position{" "}
              <span className="font-semibold text-ivory">#{positionConflict.position}</span>. What would you like to do?
            </p>

            {/* Options */}
            <div className="mt-5 space-y-3">
              {/* Switch positions */}
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const { pendingProduct, pendingSlug, conflictProduct, targetHref } = positionConflict;
                  setPositionConflict(null);
                  // Give the displaced product the next available spot (excluding the spot we're moving into)
                  const taken = new Set(
                    all
                      .filter((p) => p.slug !== pendingSlug && p.slug !== conflictProduct.slug)
                      .map((p) => p.position)
                      .filter((n): n is number => n !== undefined)
                  );
                  let bump = 1;
                  while (taken.has(bump)) bump++;
                  const displaced = { ...conflictProduct, position: bump };
                  await commitSave(pendingProduct, pendingSlug, targetHref, displaced);
                }}
                className="flex w-full items-start gap-3 rounded-md border border-gold/40 bg-gold/10 px-4 py-3 text-left hover:bg-gold/20 transition-colors"
              >
                <span className="mt-0.5 text-lg leading-none text-gold">⇄</span>
                <span>
                  <span className="block font-semibold text-ivory">Switch positions</span>
                  <span className="text-xs text-mist">
                    Move <span className="text-ivory">{positionConflict.conflictProduct.name}</span> to the next free spot and take #{positionConflict.position}.
                  </span>
                </span>
              </button>

              {/* Change position manually */}
              <button
                type="button"
                onClick={() => {
                  setPositionConflict(null);
                  // Focus the position field so the admin can type a new one
                  setTimeout(() => positionInputRef.current?.focus(), 50);
                }}
                className="flex w-full items-start gap-3 rounded-md border border-white/15 bg-white/5 px-4 py-3 text-left hover:bg-white/10 transition-colors"
              >
                <span className="mt-0.5 text-lg leading-none text-gold">✎</span>
                <span>
                  <span className="block font-semibold text-ivory">Change the position</span>
                  <span className="text-xs text-mist">Go back and pick a different number.</span>
                </span>
              </button>

              {/* Cancel */}
              <button
                type="button"
                onClick={() => setPositionConflict(null)}
                className={`${btnGhost} w-full justify-center`}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

export function ProductForm({ slug }: { slug?: string }) {
  const all = useAllProducts();
  if (!slug) return <Editor />;
  const existing = all.find((p) => p.slug === slug);
  if (!existing) {
    return (
      <div>
        <p className="text-mist">We could not find that product.</p>
        <Link href="/admin/products" className="mt-4 inline-block text-gold underline-offset-4 hover:underline">Back to products</Link>
      </div>
    );
  }
  // key so switching products re-initialises the form
  return <Editor key={existing.slug} existing={existing} />;
}
