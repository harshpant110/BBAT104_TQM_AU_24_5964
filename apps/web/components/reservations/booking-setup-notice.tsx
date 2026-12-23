"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";

/** Tells staff why the website offers no booking times at all, which otherwise looks like a fully booked restaurant. */
export function BookingSetupNotice() {
  const { t } = useI18n();
  const { data } = useQuery({
    queryKey: ["public-booking", "setup"],
    queryFn: () => api.get<{ reason: string | null }>("/public/booking/availability?date=&guests=1"),
  });
  if (data?.reason !== "NO_HOURS" && data?.reason !== "NO_TABLES") return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      {data.reason === "NO_HOURS"
        ? t("Guests cannot book on your website yet because no opening hours are set. Booking times come from them.")
        : t("Guests cannot book on your website yet because the floor plan has no tables in use.")}
      {data.reason === "NO_HOURS" && (
        <Link href="/website" className="font-medium underline underline-offset-4">
          {t("Set opening hours")}
        </Link>
      )}
    </p>
  );
}
