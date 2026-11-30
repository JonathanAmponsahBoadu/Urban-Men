"use client";

import { useAllProducts } from "@/components/CatalogueProvider";
import { HeroSlideshow } from "@/components/HeroSlideshow";
import { displayName } from "@/lib/format";
import { useSiteSettings } from "@/lib/settings";

/** Slideshow fed by the products the admin picked under Homepage settings (supports both visible and hidden products). */
export function HeroSlides() {
  const settings = useSiteSettings();
  const heroSlugs = Array.isArray(settings?.heroSlugs) ? settings.heroSlugs : [];
  const allProducts = useAllProducts();
  let picks = heroSlugs.flatMap((slug) => allProducts.find((p) => p.slug === slug && p.images?.length > 0) ?? []);
  if (picks.length === 0) picks = allProducts.filter((p) => p.published !== false && p.images?.length > 0).slice(0, 4);
  if (picks.length === 0) return null;
  const slides = picks.map((p) => ({ image: p.images[0].src, alt: p.images[0].alt, name: displayName(p) }));
  return <HeroSlideshow key={slides.map((s) => s.image.slice(-30)).join("|")} slides={slides} />;
}
