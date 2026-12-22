import type { AllergenSummary } from "./allergens";
import type { GuestTaxInfo } from "./pricing";
import { z } from "zod";

// RestroFlow restaurant profile and public website content.
//
// Ownership (decided by permissions, see permissions.ts):
//   settings.manage (Owner)            identity: name, logo, hero photo, address,
//                                      contact details, map position, social links
//   website.manage  (Owner + Manager)  story, tagline, opening hours, special
//                                      hours, food and gallery photos

export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOfDay = z.string().regex(TIME_OF_DAY, "Use 24-hour HH:MM");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const SOCIAL_NETWORKS = [
  "website",
  "instagram",
  "facebook",
  "x",
  "youtube",
  "tiktok",
  "tripadvisor",
  "google",
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((v) => v.startsWith("https://"), "Links must start with https://");

export const socialLinksSchema = z
  .object(
    Object.fromEntries(
      SOCIAL_NETWORKS.map((n) => [n, z.union([httpsUrl, z.literal("")]).optional()]),
    ) as Record<SocialNetwork, z.ZodOptional<z.ZodUnion<[typeof httpsUrl, z.ZodLiteral<"">]>>>,
  )
  .strict();
export type SocialLinks = Partial<Record<SocialNetwork, string>>;

/** Upload paths the app itself serves; nothing external or private. */
const uploadedImage = z
  .string()
  .regex(/^\/api\/uploads\/[A-Za-z0-9-]+\.(jpe?g|png|webp|gif)$/, "Upload the image first")
  .nullable()
  .optional();

export const restaurantIdentitySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    logoUrl: uploadedImage,
    heroImageUrl: uploadedImage,
    addressLine1: optionalText(200),
    addressLine2: optionalText(200),
    city: optionalText(100),
    region: optionalText(100),
    postalCode: optionalText(20),
    country: optionalText(100),
    phone: z
      .string()
      .trim()
      .max(30)
      .regex(/^[+0-9 ()-]*$/, "Use digits, spaces, +, - and brackets only")
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional(),
    email: z
      .union([z.string().trim().email().max(200), z.literal("")])
      .transform((v) => (v === "" ? null : v))
      .nullable()
      .optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    directions: optionalText(1000),
    socialLinks: socialLinksSchema.optional(),
  })
  .strict()
  .refine(
    (v) => (v.latitude === undefined) === (v.longitude === undefined) &&
      (v.latitude === null) === (v.longitude === null),
    { message: "Give both latitude and longitude, or neither", path: ["latitude"] },
  );
export type RestaurantIdentityDto = z.infer<typeof restaurantIdentitySchema>;

export const websiteContentSchema = z
  .object({
    tagline: optionalText(160),
    about: optionalText(5000),
    reservationsNote: optionalText(500),
    takeawayNote: optionalText(500),
  })
  .strict();
export type WebsiteContentDto = z.infer<typeof websiteContentSchema>;

export const openingPeriodSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    opensAt: timeOfDay,
    closesAt: timeOfDay,
  })
  .refine((p) => p.opensAt !== p.closesAt, {
    message: "Opening and closing time must differ",
    path: ["closesAt"],
  });
export type OpeningPeriod = z.infer<typeof openingPeriodSchema>;

export const openingHoursSchema = z
  .object({ periods: z.array(openingPeriodSchema).max(28) })
  .strict();
export type OpeningHoursDto = z.infer<typeof openingHoursSchema>;

export const specialHoursSchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
    closed: z.boolean(),
    opensAt: timeOfDay.nullable().optional(),
    closesAt: timeOfDay.nullable().optional(),
    note: optionalText(200),
  })
  .strict()
  .refine((v) => v.closed || (!!v.opensAt && !!v.closesAt && v.opensAt !== v.closesAt), {
    message: "Give opening and closing times, or mark the day closed",
    path: ["opensAt"],
  });
export type SpecialHoursDto = z.infer<typeof specialHoursSchema>;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((d) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }, "Not a real date");

/** Longest temporary closure that can be entered at once. */
export const MAX_CLOSURE_DAYS = 366;

/** A temporary closure over one or more whole days (renovation, staff holiday...). Inclusive. */
export const closureSchema = z
  .object({
    startsOn: isoDate,
    endsOn: isoDate,
    note: optionalText(200),
  })
  .strict()
  .refine((v) => v.endsOn >= v.startsOn, {
    message: "The last day must be on or after the first day",
    path: ["endsOn"],
  })
  .refine(
    (v) =>
      (Date.parse(`${v.endsOn}T00:00:00Z`) - Date.parse(`${v.startsOn}T00:00:00Z`)) / 86_400_000 <
      MAX_CLOSURE_DAYS,
    { message: `A closure can last at most ${MAX_CLOSURE_DAYS} days`, path: ["endsOn"] },
  );
export type ClosureDto = z.infer<typeof closureSchema>;

export const PHOTO_KINDS = ["FOOD", "GALLERY"] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export const MAX_PHOTOS_PER_KIND = 60;

export const photoUpdateSchema = z
  .object({
    caption: optionalText(200),
    altText: optionalText(200),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    isPublished: z.boolean().optional(),
  })
  .strict();
export type PhotoUpdateDto = z.infer<typeof photoUpdateSchema>;

/**
 * Minutes since midnight for "HH:MM".
 */
export function minutesOfDay(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Two periods on the same day overlap (a period past midnight is treated as
 * running to the end of its day for this check).
 */
export function periodsOverlap(a: OpeningPeriod, b: OpeningPeriod): boolean {
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  const span = (p: OpeningPeriod): [number, number] => {
    const o = minutesOfDay(p.opensAt);
    const c = minutesOfDay(p.closesAt);
    return [o, c > o ? c : 24 * 60];
  };
  const [a0, a1] = span(a);
  const [b0, b1] = span(b);
  return a0 < b1 && b0 < a1;
}

export interface PublicPhoto {
  id: string;
  url: string;
  /** Small copy for grids; null for pictures uploaded before thumbnails existed. */
  thumbnailUrl: string | null;
  caption: string | null;
  altText: string | null;
}

export interface PublicRestaurant {
  name: string;
  logoUrl: string | null;
  heroImageUrl: string | null;
  tagline: string | null;
  about: string | null;
  address: {
    line1: string | null;
    line2: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
  };
  phone: string | null;
  email: string | null;
  location: { latitude: number; longitude: number } | null;
  directions: string | null;
  socialLinks: SocialLinks;
  reservationsNote: string | null;
  takeawayNote: string | null;
  onlineTakeaway?: boolean;
  onlineBooking?: boolean;
  timezone: string;
  currency: string;
  openingHours: OpeningPeriod[];
  specialHours: { date: string; closed: boolean; opensAt: string | null; closesAt: string | null; note: string | null }[];
  /** Temporary closures that are running now or start within the next 60 days. */
  closures: { startsOn: string; endsOn: string; note: string | null }[];
  openNow: boolean | null;
  foodPhotos: PublicPhoto[];
  gallery: PublicPhoto[];
}

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string | null;
  price: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  isVeg: boolean | null;
  allergenInformation?: AllergenSummary;
  /** Daily availability window ("HH:MM"), when the item is only served part of the day. */
  availableFrom: string | null;
  availableTo: string | null;
  /** What can be chosen when ordering it; `price` is the extra charge, on the same basis as the dish price. */
  options: {
    name: string;
    required: boolean;
    choices: { name: string; price: string; allergenInformation?: AllergenSummary }[];
  }[];
}

export interface PublicMenuCategory {
  id: string;
  name: string;
  items: PublicMenuItem[];
}

export interface PublicMenu extends Pick<GuestTaxInfo, "pricesBeforeTax" | "collectsGst" | "taxLabel"> {
  currency: string;
  categories: PublicMenuCategory[];
}
