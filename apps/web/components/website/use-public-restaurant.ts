"use client";

import type { PublicMenuCategory, PublicRestaurant } from "@nodedr-restaurant/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function usePublicRestaurant(initial?: PublicRestaurant | null) {
  return useQuery({
    queryKey: ["public", "restaurant"],
    queryFn: () => api.get<PublicRestaurant>("/public/restaurant"),
    // The copy that came with the page counts as old, so the browser still asks for the current one.
    initialData: initial ?? undefined,
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
  });
}

export function usePublicMenu() {
  return useQuery({
    queryKey: ["public", "restaurant", "menu"],
    queryFn: () => api.get<{ currency: string; categories: PublicMenuCategory[] }>("/public/restaurant/menu"),
    staleTime: 60_000,
  });
}
