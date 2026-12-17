import type { Metadata } from "next";
import { TakeawayStatus } from "@/components/takeaway/takeaway-status";

export const metadata: Metadata = { title: "Your takeaway order", robots: { index: false, follow: false } };

export default async function TakeawayStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <TakeawayStatus token={token} />;
}
