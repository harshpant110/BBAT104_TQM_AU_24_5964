import { OrderOnlinePage } from "@/components/website/order-online-page";
import { websiteMetadata } from "@/lib/public-restaurant";

export const generateMetadata = () => websiteMetadata("Order Online");

export default function Page() {
  return <OrderOnlinePage />;
}
