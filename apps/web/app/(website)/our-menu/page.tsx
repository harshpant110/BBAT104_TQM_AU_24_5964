import { MenuPage } from "@/components/website/menu-page";
import { websiteMetadata } from "@/lib/public-restaurant";

export const generateMetadata = () => websiteMetadata("Our Menu");

export default function Page() {
  return <MenuPage />;
}
