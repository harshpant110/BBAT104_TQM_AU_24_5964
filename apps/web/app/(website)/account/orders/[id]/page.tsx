import type { Metadata } from "next";
import { CustomerOrderPage } from "@/components/website/account/order-page";

export const metadata: Metadata = { title: "Your Order" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CustomerOrderPage id={id} />;
}
