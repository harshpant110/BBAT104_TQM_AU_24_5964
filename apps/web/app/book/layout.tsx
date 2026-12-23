import { SiteTheme } from "@/components/website/site-theme";

/** Guests come here from the restaurant's website, so it wears the same colours. */
export default function BookLayout({ children }: { children: React.ReactNode }) {
  return <SiteTheme>{children}</SiteTheme>;
}
