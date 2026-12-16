"use client";

import type {
  ClosureDto,
  OpeningHoursDto,
  OpeningPeriod,
  PhotoUpdateDto,
  RestaurantIdentityDto,
  SocialLinks,
  SpecialHoursDto,
  WebsiteContentDto,
} from "@nodedr-restaurant/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";

export interface RestaurantPhoto {
  id: string;
  kind: "FOOD" | "GALLERY";
  url: string;
  thumbnailUrl: string | null;
  caption: string | null;
  altText: string | null;
  sortOrder: number;
  isPublished: boolean;
}

export interface RestaurantProfileView {
  name: string;
  logoUrl: string | null;
  timezone: string;
  currency: string;
  profile: {
    tagline: string | null;
    about: string | null;
    heroImageUrl: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
    phone: string | null;
    email: string | null;
    latitude: number | null;
    longitude: number | null;
    directions: string | null;
    socialLinks: SocialLinks;
    reservationsNote: string | null;
    takeawayNote: string | null;
  } | null;
  openingHours: OpeningPeriod[];
  specialHours: { id: string; date: string; closed: boolean; opensAt: string | null; closesAt: string | null; note: string | null }[];
  closures: { id: string; startsOn: string; endsOn: string; note: string | null }[];
  photos: RestaurantPhoto[];
}

const KEY = ["restaurant-profile"];

export function useRestaurantProfile() {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<RestaurantProfileView>("/restaurant-profile") });
}

function useProfileMutation<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      // The shell shows the restaurant name and logo.
      void qc.invalidateQueries({ queryKey: ["settings"] });
    },
  });
}

export const useUpdateIdentity = () =>
  useProfileMutation((dto: RestaurantIdentityDto) => api.patch("/restaurant-profile/identity", dto));
export const useUploadProfileImage = () =>
  useProfileMutation(({ slot, file }: { slot: "logo" | "hero"; file: File }) =>
    api.upload(`/restaurant-profile/images/${slot}`, file),
  );
export const useUpdateContent = () =>
  useProfileMutation((dto: WebsiteContentDto) => api.patch("/restaurant-profile/content", dto));
export const useSaveHours = () =>
  useProfileMutation((dto: OpeningHoursDto) => api.put("/restaurant-profile/hours", dto));
export const useSetSpecialHours = () =>
  useProfileMutation((dto: SpecialHoursDto) => api.post("/restaurant-profile/special-hours", dto));
export const useDeleteSpecialHours = () =>
  useProfileMutation((id: string) => api.delete(`/restaurant-profile/special-hours/${id}`));
export const useAddClosure = () =>
  useProfileMutation((dto: ClosureDto) => api.post("/restaurant-profile/closures", dto));
export const useDeleteClosure = () =>
  useProfileMutation((id: string) => api.delete(`/restaurant-profile/closures/${id}`));
export const useAddPhoto = () =>
  useProfileMutation(({ kind, file }: { kind: "FOOD" | "GALLERY"; file: File }) =>
    api.upload(`/restaurant-profile/photos?kind=${kind}`, file),
  );
export const useUpdatePhoto = () =>
  useProfileMutation(({ id, dto }: { id: string; dto: PhotoUpdateDto }) =>
    api.patch(`/restaurant-profile/photos/${id}`, dto),
  );
export const useDeletePhoto = () =>
  useProfileMutation((id: string) => api.delete(`/restaurant-profile/photos/${id}`));
