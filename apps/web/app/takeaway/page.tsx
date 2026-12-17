import type { Metadata } from "next";
import { TakeawayApp } from "@/components/takeaway/takeaway-app";

export const metadata: Metadata = { title: "Takeaway", robots: { index: false, follow: false } };

// RestroFlow phase 6: guest takeaway ordering from the restaurant website (no account).
export default function TakeawayPage() {
  return <TakeawayApp />;
}
