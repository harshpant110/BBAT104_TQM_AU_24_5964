"use client";

import type { OnlinePaymentMethod } from "@nodedr-restaurant/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { KioskMenu } from "@/lib/kiosk-api";

export type TakeawayMenu = KioskMenu & {
  open: boolean;
  reason: "DISABLED" | "PAUSED" | null;
  minOrderAmount: number;
  collectsGst?: boolean;
  gstRegistrationStatus?: "REGISTERED" | "UNREGISTERED" | null;
  /** How a signed-in customer can pay. Empty = online payment is not set up. */
  payment: { methods: OnlinePaymentMethod[]; test: boolean };
};

export function useTakeawayMenu() {
  return useQuery({
    queryKey: ["public-takeaway-menu"],
    queryFn: () => api.get<TakeawayMenu>("/public/takeaway/menu"),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}
