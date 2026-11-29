"use client";

// Gives every client component the product list; Medusa is authoritative when connected.
// When backendOn=true the backend IS the single source of truth — no localStorage overlay.
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import type { Product } from "@/data/products";
import { backendOn } from "@/lib/api";
import { getAdminProducts, getProducts } from "@/lib/catalogue";
import { catalogueEditsStore, type CatalogueEdits, useCurrentUser } from "@/lib/stores";
import { useStore } from "@/lib/storage";
import { showToast } from "@/lib/toast";

type Ctx = { base: Product[] };
const CatalogueContext = createContext<Ctx>({ base: [] });

export function mergeCatalogue(base: Product[], edits: CatalogueEdits): Product[] {
  const removed = new Set(edits.removed);
  const fromBase = base
    .filter((p) => !removed.has(p.slug))
    .map((p) => ({ ...p, ...(edits.patches[p.slug] ?? {}) }));
  const merged = [...fromBase, ...edits.added.filter((p) => !removed.has(p.slug))];
  return merged.sort((a, b) => (a.position ?? 9999) - (b.position ?? 9999));
}

export function CatalogueProvider({ base, children }: { base: Product[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const user = useCurrentUser();
  const adminView = pathname.startsWith("/admin") && user?.role === "admin";
  const [refreshedBase, setRefreshedBase] = useState<{ source: Product[]; adminView: boolean; products: Product[] } | null>(null);
  const currentBase = refreshedBase?.source === base && refreshedBase.adminView === adminView ? refreshedBase.products : base;
  useEffect(() => {
    if (!backendOn) return;
    let active = true;
    let notified = false;
    const refresh = async () => {
      try {
        const fresh = adminView ? await getAdminProducts() : await getProducts();
        if (active) {
          setRefreshedBase({ source: base, adminView, products: fresh });
          notified = false;
        }
      } catch (error) {
        console.error("Could not refresh the shared product catalogue.", error);
        if (active && !notified) {
          showToast("Could not refresh the shop catalogue. Check your connection.");
          notified = true;
        }
      }
    };
    void refresh();
    const onRefresh = () => void refresh();
    window.addEventListener("um:catalogue-refresh", onRefresh);
    const interval = window.setInterval(refresh, 15_000);
    return () => {
      active = false;
      window.removeEventListener("um:catalogue-refresh", onRefresh);
      window.clearInterval(interval);
    };
  }, [adminView, base]);
  const value = useMemo(() => ({ base: currentBase }), [currentBase]);
  return <CatalogueContext.Provider value={value}>{children}</CatalogueContext.Provider>;
}

/** Triggers an immediate catalogue re-fetch from Medusa across the current tab. */
export function refreshCatalogue() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("um:catalogue-refresh"));
  }
}

/** Every product, including ones the admin hid. For the admin screens. */
export function useAllProducts(): Product[] {
  const { base } = useContext(CatalogueContext);
  // When the backend is live, `base` is already refreshed from Medusa every 15 s — never overlay it with local edits.
  const edits = useStore(catalogueEditsStore);
  return useMemo(
    () => (backendOn ? base : mergeCatalogue(base, edits)),
    [base, edits],
  );
}

/** Only products shoppers may see (the admin can hide any product). */
export function useProducts(): Product[] {
  const all = useAllProducts();
  return useMemo(() => all.filter((p) => p.published !== false), [all]);
}

export function useProduct(slug: string): Product | undefined {
  const all = useAllProducts();
  return all.find((p) => p.slug === slug);
}

export function useBaseSlugs(): Set<string> {
  const { base } = useContext(CatalogueContext);
  return useMemo(() => new Set(base.map((p) => p.slug)), [base]);
}

/* ---------- admin actions ----------
 * When backendOn=true the caller (ProductForm, ProductsAdmin) has already saved to Medusa.
 * The 15-second poll in CatalogueProvider will refresh base from Medusa shortly.
 * We skip writing to catalogueEditsStore so stale in-memory data never overlays the backend.
 */
export function saveProduct(product: Product, isBase: boolean, previousSlug?: string): boolean {
  if (backendOn) return true; // Medusa is the source of truth; polling will refresh the list.
  return catalogueEditsStore.update((edits) => {
    const oldSlug = previousSlug ?? product.slug;
    if (isBase) {
      const patches = { ...edits.patches };
      if (previousSlug && previousSlug !== product.slug) {
        delete patches[product.slug];
      }
      return { ...edits, patches: { ...patches, [oldSlug]: product } };
    }
    const added = edits.added.filter((p) => p.slug !== oldSlug && p.slug !== product.slug);
    return { ...edits, added: [...added, product] };
  });
}

export function patchProduct(slug: string, patch: Partial<Product>, isBase: boolean): boolean {
  if (backendOn) return true;
  return catalogueEditsStore.update((edits) =>
    isBase
      ? { ...edits, patches: { ...edits.patches, [slug]: { ...edits.patches[slug], ...patch } } }
      : { ...edits, added: edits.added.map((p) => (p.slug === slug ? { ...p, ...patch } : p)) },
  );
}

export function deleteProduct(slug: string, isBase: boolean): boolean {
  if (backendOn) return true;
  return catalogueEditsStore.update((edits) =>
    isBase
      ? { ...edits, removed: [...new Set([...edits.removed, slug])] }
      : { ...edits, added: edits.added.filter((p) => p.slug !== slug) },
  );
}

export function restoreBaseProduct(slug: string): boolean {
  if (backendOn) return true;
  return catalogueEditsStore.update((edits) => {
    const patches = { ...edits.patches };
    delete patches[slug];
    return { ...edits, patches, removed: edits.removed.filter((s) => s !== slug) };
  });
}
