import type { Metadata } from "next";
import { HomePage } from "@/components/website/home-page";

// RestroFlow: the restaurant's public website. Unlike every staff page, it
// may be indexed by search engines (see next.config.ts headers).
const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4001";

export async function generateMetadata(): Promise<Metadata> {
  const robots = { index: true, follow: true };
  try {
    const res = await fetch(`${BACKEND_URL}/api/v1/public/restaurant`, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return { title: "Home", robots };
    const r = (await res.json()) as { name: string; tagline: string | null; about: string | null };
    const description = r.tagline ?? r.about?.slice(0, 160) ?? undefined;
    return { title: "Home", description, robots, openGraph: { title: r.name, description, type: "website" } };
  } catch {
    return { title: "Home", robots };
  }
}

export default function Page() {
  return <HomePage />;
}
