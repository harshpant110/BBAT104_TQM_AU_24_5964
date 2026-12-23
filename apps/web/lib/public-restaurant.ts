import type { PublicRestaurant } from "@nodedr-restaurant/types";
import type { Metadata } from "next";

// Server side only: the website's pages arrive with the restaurant's details already in them, for guests on slow
// phones and for search engines. The browser then asks again, so an edit shows without waiting for this copy.
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4001";

export async function fetchPublicRestaurant(): Promise<PublicRestaurant | null> {
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/public/restaurant`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? ((await res.json()) as PublicRestaurant) : null;
  } catch {
    return null;
  }
}

/** Search-engine details of one website page; only what the restaurant itself published. */
export async function websiteMetadata(title: string): Promise<Metadata> {
  const r = await fetchPublicRestaurant();
  const description = r?.tagline ?? r?.about?.slice(0, 160) ?? undefined;
  return {
    title,
    description,
    robots: { index: true, follow: true },
    ...(r ? { openGraph: { title: title === "Home" ? r.name : `${title} · ${r.name}`, description, type: "website" as const } } : {}),
  };
}
