import { HomePage } from "@/components/website/home-page";
import { websiteMetadata } from "@/lib/public-restaurant";

export const generateMetadata = () => websiteMetadata("Home");

export default function Page() {
  return <HomePage />;
}
