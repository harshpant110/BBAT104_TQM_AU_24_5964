import { SiteLayout } from "@/components/website/site-layout";
import { fetchPublicRestaurant } from "@/lib/public-restaurant";

// The restaurant's public website: "/", its menu, about, contact and order pages, and the customer's account.
export default async function WebsiteLayout({ children }: { children: React.ReactNode }) {
  return <SiteLayout initial={await fetchPublicRestaurant()}>{children}</SiteLayout>;
}
