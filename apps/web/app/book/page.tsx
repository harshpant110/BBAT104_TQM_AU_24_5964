import type { Metadata } from "next";
import { BookingApp } from "@/components/booking/booking-app";

export const metadata: Metadata = { title: "Reservations", robots: { index: false, follow: false } };

// RestroFlow phase 6: table booking from the restaurant website (no account).
export default function BookPage() {
  return <BookingApp />;
}
