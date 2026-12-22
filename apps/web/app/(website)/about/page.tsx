import { AboutPage } from "@/components/website/about-page";
import { websiteMetadata } from "@/lib/public-restaurant";

export const generateMetadata = () => websiteMetadata("About");

export default function Page() {
  return <AboutPage />;
}
