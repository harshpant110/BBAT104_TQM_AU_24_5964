import { SiteTheme } from "@/components/website/site-theme";

/** Guests come here from the restaurant's website, so it wears the same colours. */
export default function TableTagLayout({ children }: { children: React.ReactNode }) {
  return <SiteTheme>{children}</SiteTheme>;
}
