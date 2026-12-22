import { SiteTheme } from "@/components/website/site-theme";

/** Ordering belongs to the restaurant's website, so it wears the same colours. */
export default function TableOrderLayout({ children }: { children: React.ReactNode }) {
  return <SiteTheme>{children}</SiteTheme>;
}
