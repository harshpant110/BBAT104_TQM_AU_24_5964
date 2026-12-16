"use client";

import type { PublicMenuCategory, PublicRestaurant } from "@nodedr-restaurant/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function usePublicRestaurant(enabled = true) {
  return useQuery({
    queryKey: ["public", "restaurant"],
    queryFn: () => api.get<PublicRestaurant>("/public/restaurant"),
    enabled,
    staleTime: 60_000,
  });
}

export function usePublicMenu(enabled = true) {
  return useQuery({
    queryKey: ["public", "restaurant", "menu"],
    queryFn: () => api.get<{ currency: string; categories: PublicMenuCategory[] }>("/public/restaurant/menu"),
    enabled,
    staleTime: 60_000,
  });
}
