import { ContactPage } from "@/components/website/contact-page";
import { websiteMetadata } from "@/lib/public-restaurant";

export const generateMetadata = () => websiteMetadata("Contact");

export default function Page() {
  return <ContactPage />;
}
