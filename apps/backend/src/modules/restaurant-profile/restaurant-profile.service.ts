import { existsSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  MAX_PHOTOS_PER_KIND,
  PUBLIC_UPLOAD_URL,
  type ClosureDto,
  PHOTO_KINDS,
  periodsOverlap,
  type OpeningHoursDto,
  type PhotoKind,
  type PhotoUpdateDto,
  guestUnitPrice,
  type PublicMenu,
  type PublicRestaurant,
  type RestaurantIdentityDto,
  type SocialLinks,
  type SpecialHoursDto,
  type WebsiteContentDto,
} from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { uploadsDir } from '../../common/upload/image-upload.config';
import {
  thumbnailNameFor,
  thumbnailUrlFor,
} from '../../common/upload/image-processing';
import { PrismaService } from '../../prisma/prisma.service';
import { CATEGORY_ORDER } from '../menu/category-order';
import { AllergensService } from '../allergens/allergens.service';
import { effectiveItemTaxRate, guestTaxInfo } from '../gst/gst.calc';
import { GUEST_BILL_BRANCH_SELECT } from '../gst/guest-bill';
import { isOpenAt } from './opening-hours';

const UPLOAD_URL = /^\/api\/uploads\/([A-Za-z0-9-]+\.(?:jpe?g|png|webp|gif))$/;

type Tx = Prisma.TransactionClient | PrismaService;

function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Only pictures from the public uploads folder (or an https address the
 * owner typed) may appear in a public response. Anything else, such as an
 * internal file path, is dropped rather than exposed.
 */
function publicImage(url: string | null | undefined): string | null {
  if (!url) return null;
  if (PUBLIC_UPLOAD_URL.test(url)) return url;
  if (/^https:\/\/[^\s]+$/.test(url) && url.length <= 2000) return url;
  return null;
}

function cleanLinks(links: SocialLinks | undefined): SocialLinks {
  const out: SocialLinks = {};
  for (const [k, v] of Object.entries(links ?? {})) {
    if (typeof v === 'string' && v.trim())
      out[k as keyof SocialLinks] = v.trim();
  }
  return out;
}

@Injectable()
export class RestaurantProfileService {
  private readonly logger = new Logger(RestaurantProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly allergens: AllergensService,
  ) {}

  // ---------------------------------------------------------------- reading

  /** Everything the management screen needs (authenticated). */
  async get(restaurantId: string) {
    const [restaurant, profile, hours, special, photos, closures] =
      await Promise.all([
        this.prisma.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: { name: true, logoUrl: true, timezone: true, currency: true },
        }),
        this.prisma.restaurantProfile.findUnique({ where: { restaurantId } }),
        this.prisma.restaurantOpeningHours.findMany({
          where: { restaurantId },
          orderBy: [{ dayOfWeek: 'asc' }, { sortOrder: 'asc' }],
        }),
        this.prisma.restaurantSpecialHours.findMany({
          where: { restaurantId },
          orderBy: { date: 'asc' },
        }),
        this.prisma.restaurantPhoto.findMany({
          where: { restaurantId },
          orderBy: [
            { kind: 'asc' },
            { sortOrder: 'asc' },
            { createdAt: 'asc' },
          ],
        }),
        this.prisma.restaurantClosure.findMany({
          where: { restaurantId },
          orderBy: { startsOn: 'asc' },
        }),
      ]);
    return {
      ...restaurant,
      profile: profile ? this.profileView(profile) : null,
      openingHours: hours.map((h) => ({
        dayOfWeek: h.dayOfWeek,
        opensAt: h.opensAt,
        closesAt: h.closesAt,
      })),
      specialHours: special.map((s) => ({
        id: s.id,
        date: dateKey(s.date),
        closed: s.closed,
        opensAt: s.opensAt,
        closesAt: s.closesAt,
        note: s.note,
      })),
      closures: closures.map((c) => ({
        id: c.id,
        startsOn: dateKey(c.startsOn),
        endsOn: dateKey(c.endsOn),
        note: c.note,
      })),
      photos: photos.map((x) => ({
        ...x,
        thumbnailUrl: thumbnailUrlFor(x.url),
      })),
    };
  }

  private profileView(p: Prisma.RestaurantProfileGetPayload<object>) {
    return {
      tagline: p.tagline,
      about: p.about,
      heroImageUrl: p.heroImageUrl,
      addressLine1: p.addressLine1,
      addressLine2: p.addressLine2,
      city: p.city,
      region: p.region,
      postalCode: p.postalCode,
      country: p.country,
      phone: p.phone,
      email: p.email,
      latitude: p.latitude === null ? null : Number(p.latitude),
      longitude: p.longitude === null ? null : Number(p.longitude),
      directions: p.directions,
      socialLinks: (p.socialLinks ?? {}) as SocialLinks,
      reservationsNote: p.reservationsNote,
      takeawayNote: p.takeawayNote,
      updatedAt: p.updatedAt,
    };
  }

  /**
   * The one restaurant this installation runs (RestroFlow is single
   * restaurant). The first one created wins if a database ever holds more.
   */
  private async theRestaurant() {
    const r = await this.prisma.restaurant.findFirst({
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        timezone: true,
        currency: true,
      },
    });
    if (!r)
      throw new NotFoundException('The restaurant has not been set up yet');
    return r;
  }

  /** Public, read-only allow-list: only what a website visitor should see. */
  async publicView(now = new Date()): Promise<PublicRestaurant> {
    const r = await this.theRestaurant();
    const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    const horizon = new Date(today.getTime() + 60 * 86_400_000);
    const yesterday = new Date(today.getTime() - 86_400_000);
    const [p, hours, special, photos, closures] = await Promise.all([
      this.prisma.restaurantProfile.findUnique({
        where: { restaurantId: r.id },
      }),
      this.prisma.restaurantOpeningHours.findMany({
        where: { restaurantId: r.id },
        orderBy: [{ dayOfWeek: 'asc' }, { sortOrder: 'asc' }],
      }),
      this.prisma.restaurantSpecialHours.findMany({
        where: { restaurantId: r.id, date: { gte: yesterday, lte: horizon } },
        orderBy: { date: 'asc' },
      }),
      this.prisma.restaurantPhoto.findMany({
        where: { restaurantId: r.id, isPublished: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          kind: true,
          url: true,
          caption: true,
          altText: true,
        },
      }),
      this.prisma.restaurantClosure.findMany({
        where: {
          restaurantId: r.id,
          endsOn: { gte: yesterday },
          startsOn: { lte: horizon },
        },
        orderBy: { startsOn: 'asc' },
      }),
    ]);
    const primary = await this.prisma.branch.findFirst({
      where: { restaurantId: r.id, isPrimary: true, isActive: true },
      select: {
        websiteTakeawayEnabled: true,
        websiteBookingEnabled: true,
        customerOrderingPaused: true,
      },
    });
    const closureRanges = closures.map((c) => ({
      startsOn: dateKey(c.startsOn),
      endsOn: dateKey(c.endsOn),
      note: c.note,
    }));
    const weekly = hours.map((h) => ({
      dayOfWeek: h.dayOfWeek,
      opensAt: h.opensAt,
      closesAt: h.closesAt,
    }));
    const specialDays = special.map((s) => ({
      date: dateKey(s.date),
      closed: s.closed,
      opensAt: s.opensAt,
      closesAt: s.closesAt,
      note: s.note,
    }));
    const photo = (x: (typeof photos)[number]) => ({
      id: x.id,
      url: publicImage(x.url) ?? '',
      thumbnailUrl: thumbnailUrlFor(x.url),
      caption: x.caption,
      altText: x.altText,
    });
    const lat = p?.latitude == null ? null : Number(p.latitude);
    const lng = p?.longitude == null ? null : Number(p.longitude);
    return {
      name: r.name,
      logoUrl: publicImage(r.logoUrl),
      heroImageUrl: publicImage(p?.heroImageUrl),
      tagline: p?.tagline ?? null,
      about: p?.about ?? null,
      address: {
        line1: p?.addressLine1 ?? null,
        line2: p?.addressLine2 ?? null,
        city: p?.city ?? null,
        region: p?.region ?? null,
        postalCode: p?.postalCode ?? null,
        country: p?.country ?? null,
      },
      phone: p?.phone ?? null,
      email: p?.email ?? null,
      location:
        lat !== null && lng !== null ? { latitude: lat, longitude: lng } : null,
      directions: p?.directions ?? null,
      socialLinks: cleanLinks((p?.socialLinks ?? {}) as SocialLinks),
      reservationsNote: p?.reservationsNote ?? null,
      takeawayNote: p?.takeawayNote ?? null,
      // RestroFlow phase 6: what the website can take online right now.
      onlineTakeaway:
        !!primary?.websiteTakeawayEnabled && !primary.customerOrderingPaused,
      onlineBooking: !!primary?.websiteBookingEnabled,
      timezone: r.timezone,
      currency: r.currency,
      openingHours: weekly,
      // Yesterday is only needed for the open-now check; visitors see today onwards.
      specialHours: specialDays.filter((s) => s.date >= dateKey(today)),
      closures: closureRanges.filter((c) => c.endsOn >= dateKey(today)),
      openNow: isOpenAt(now, r.timezone, weekly, specialDays, closureRanges),
      foodPhotos: photos
        .filter((x) => x.kind === 'FOOD')
        .map(photo)
        .filter((x) => x.url),
      gallery: photos
        .filter((x) => x.kind === 'GALLERY')
        .map(photo)
        .filter((x) => x.url),
    };
  }

  /**
   * The menu as the website shows it: active categories marked "show on
   * website" and their active items, at the same guest price as the ordering
   * pages (before GST in India). No costs, SKUs, stock or internal notes.
   */
  async publicMenu(): Promise<PublicMenu> {
    const r = await this.theRestaurant();
    // The explicitly designated primary branch (one per restaurant).
    const branch = await this.prisma.branch.findFirst({
      where: { restaurantId: r.id, isPrimary: true },
      select: { id: true, ...GUEST_BILL_BRANCH_SELECT },
    });
    if (!branch)
      return {
        currency: r.currency,
        pricesBeforeTax: false,
        collectsGst: false,
        taxLabel: '',
        categories: [],
      };
    const now = new Date();
    const tax = guestTaxInfo(branch, now);
    const summaries = await this.allergens.publicSummaries(branch.id);
    const categories = await this.prisma.menuCategory.findMany({
      where: { branchId: branch.id, isActive: true, showOnWebsite: true },
      orderBy: CATEGORY_ORDER,
      select: {
        id: true,
        name: true,
        items: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            name: true,
            description: true,
            imageUrl: true,
            price: true,
            taxRatePercent: true,
            gstTreatment: true,
            isVeg: true,
            pausedUntil: true,
            availableFrom: true,
            availableTo: true,
            isSeasonal: true,
            seasonStart: true,
            seasonEnd: true,
            modifierGroups: {
              orderBy: { sortOrder: 'asc' },
              select: {
                modifierGroup: {
                  select: {
                    name: true,
                    isRequired: true,
                    modifiers: {
                      where: { isActive: true },
                      orderBy: { sortOrder: 'asc' },
                      select: { id: true, name: true, priceAdjustment: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const guestPrice = (
      price: Prisma.Decimal,
      i: (typeof categories)[number]['items'][number],
    ) =>
      guestUnitPrice(
        Number(price),
        effectiveItemTaxRate(
          Number(i.taxRatePercent),
          i.gstTreatment,
          tax.collectsGst,
        ),
        tax,
      ).toFixed(2);
    return {
      currency: r.currency,
      pricesBeforeTax: tax.pricesBeforeTax,
      collectsGst: tax.collectsGst,
      taxLabel: tax.taxLabel,
      categories: categories
        .map((c) => ({
          id: c.id,
          name: c.name,
          items: c.items
            // Paused items and seasonal items out of season are not offered.
            .filter((i) => !i.pausedUntil || i.pausedUntil <= now)
            .filter(
              (i) =>
                !i.isSeasonal ||
                ((!i.seasonStart || i.seasonStart <= now) &&
                  (!i.seasonEnd || i.seasonEnd >= now)),
            )
            .map((i) => ({
              id: i.id,
              name: i.name,
              description: i.description,
              imageUrl: publicImage(i.imageUrl),
              thumbnailUrl: thumbnailUrlFor(i.imageUrl),
              availableFrom: i.availableFrom ?? null,
              availableTo: i.availableTo ?? null,
              price: guestPrice(i.price, i),
              isVeg: i.isVeg,
              allergenInformation: summaries[`menu:${i.id}`],
              options: i.modifierGroups
                .map(({ modifierGroup: g }) => ({
                  name: g.name,
                  required: g.isRequired,
                  choices: g.modifiers.map((m) => ({
                    name: m.name,
                    price: guestPrice(m.priceAdjustment, i),
                    allergenInformation: summaries[`modifier:${m.id}`],
                  })),
                }))
                .filter((g) => g.choices.length > 0),
            })),
        }))
        .filter((c) => c.items.length > 0),
    };
  }

  // ------------------------------------------------- identity (Owner only)

  async updateIdentity(
    restaurantId: string,
    actorId: string,
    dto: RestaurantIdentityDto,
  ) {
    const { name, logoUrl, ...profileFields } = dto;
    const before = await this.get(restaurantId);
    const data: Prisma.RestaurantProfileUncheckedCreateInput = { restaurantId };
    const changed: string[] = [];
    for (const [k, v] of Object.entries(profileFields)) {
      if (v === undefined) continue;
      changed.push(k);
      (data as Record<string, unknown>)[k] =
        k === 'socialLinks' ? cleanLinks(v as SocialLinks) : v;
    }
    const oldFiles: (string | null)[] = [];
    await this.prisma.$transaction(async (tx) => {
      if (name !== undefined || logoUrl !== undefined) {
        await tx.restaurant.update({
          where: { id: restaurantId },
          data: {
            ...(name !== undefined ? { name } : {}),
            ...(logoUrl !== undefined ? { logoUrl } : {}),
          },
        });
        if (name !== undefined && name !== before.name) changed.push('name');
        if (logoUrl !== undefined && logoUrl !== before.logoUrl) {
          changed.push('logoUrl');
          oldFiles.push(before.logoUrl);
        }
      }
      if (
        profileFields.heroImageUrl !== undefined &&
        profileFields.heroImageUrl !== (before.profile?.heroImageUrl ?? null)
      ) {
        oldFiles.push(before.profile?.heroImageUrl ?? null);
      }
      const update: Prisma.RestaurantProfileUncheckedUpdateInput = { ...data };
      delete update.restaurantId;
      await tx.restaurantProfile.upsert({
        where: { restaurantId },
        create: data,
        update,
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.identity_updated',
          entity: 'Restaurant',
          entityId: restaurantId,
          metadata: {
            changed: [...new Set(changed)],
            before: this.pick(before, changed),
            after: this.pick(
              {
                ...before,
                ...(name !== undefined ? { name } : {}),
                ...(logoUrl !== undefined ? { logoUrl } : {}),
                profile: { ...(before.profile ?? {}), ...profileFields },
              },
              changed,
            ),
          },
        },
        tx,
      );
    });
    for (const f of oldFiles) await this.removeUploadIfUnused(f);
    return this.get(restaurantId);
  }

  private pick(
    view: {
      name: string;
      logoUrl: string | null;
      profile: Record<string, unknown> | null;
    },
    keys: string[],
  ) {
    const out: Record<string, unknown> = {};
    for (const k of new Set(keys)) {
      if (k === 'name') out.name = view.name;
      else if (k === 'logoUrl') out.logoUrl = view.logoUrl;
      else out[k] = view.profile?.[k] ?? null;
    }
    return out as Prisma.InputJsonValue;
  }

  /** Stores a freshly uploaded logo or hero photo and retires the old file. */
  async setImage(
    restaurantId: string,
    actorId: string,
    slot: 'logo' | 'hero',
    url: string,
  ) {
    return this.updateIdentity(
      restaurantId,
      actorId,
      slot === 'logo' ? { logoUrl: url } : { heroImageUrl: url },
    );
  }

  // ------------------------------------- website content (Owner + Manager)

  async updateContent(
    restaurantId: string,
    actorId: string,
    dto: WebsiteContentDto,
  ) {
    const before = await this.prisma.restaurantProfile.findUnique({
      where: { restaurantId },
    });
    const fields = Object.fromEntries(
      Object.entries(dto).filter(([, v]) => v !== undefined),
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurantProfile.upsert({
        where: { restaurantId },
        create: { restaurantId, ...fields },
        update: fields,
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.content_updated',
          entity: 'Restaurant',
          entityId: restaurantId,
          metadata: {
            changed: Object.keys(fields),
            before: Object.fromEntries(
              Object.keys(fields).map((k) => [
                k,
                (before as Record<string, unknown> | null)?.[k] ?? null,
              ]),
            ),
            after: fields,
          },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  async replaceOpeningHours(
    restaurantId: string,
    actorId: string,
    dto: OpeningHoursDto,
  ) {
    const periods = dto.periods;
    for (let i = 0; i < periods.length; i++) {
      for (let j = i + 1; j < periods.length; j++) {
        if (periodsOverlap(periods[i], periods[j])) {
          throw new BadRequestException(
            'Two opening periods on the same day overlap.',
          );
        }
      }
    }
    const sorted = [...periods].sort(
      (a, b) => a.dayOfWeek - b.dayOfWeek || a.opensAt.localeCompare(b.opensAt),
    );
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.restaurantOpeningHours.findMany({
        where: { restaurantId },
        orderBy: [{ dayOfWeek: 'asc' }, { sortOrder: 'asc' }],
        select: { dayOfWeek: true, opensAt: true, closesAt: true },
      });
      await tx.restaurantOpeningHours.deleteMany({ where: { restaurantId } });
      await tx.restaurantOpeningHours.createMany({
        data: sorted.map((p, i) => ({ restaurantId, ...p, sortOrder: i })),
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.hours_updated',
          entity: 'Restaurant',
          entityId: restaurantId,
          metadata: { before, after: sorted },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  async upsertSpecialHours(
    restaurantId: string,
    actorId: string,
    dto: SpecialHoursDto,
  ) {
    const date = new Date(`${dto.date}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || dateKey(date) !== dto.date) {
      throw new BadRequestException('Not a real date');
    }
    const data = {
      closed: dto.closed,
      opensAt: dto.closed ? null : (dto.opensAt ?? null),
      closesAt: dto.closed ? null : (dto.closesAt ?? null),
      note: dto.note ?? null,
    };
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.restaurantSpecialHours.upsert({
        where: { restaurantId_date: { restaurantId, date } },
        create: { restaurantId, date, ...data },
        update: data,
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.special_hours_set',
          entity: 'RestaurantSpecialHours',
          entityId: row.id,
          metadata: { date: dto.date, ...data },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  async deleteSpecialHours(restaurantId: string, actorId: string, id: string) {
    const row = await this.prisma.restaurantSpecialHours.findFirst({
      where: { id, restaurantId },
    });
    if (!row) throw new NotFoundException('Special hours not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurantSpecialHours.delete({ where: { id } });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.special_hours_removed',
          entity: 'RestaurantSpecialHours',
          entityId: id,
          metadata: {
            date: dateKey(row.date),
            closed: row.closed,
            opensAt: row.opensAt,
            closesAt: row.closesAt,
            note: row.note,
          },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  // ------------------------------- temporary closures (Owner + Manager)

  async addClosure(restaurantId: string, actorId: string, dto: ClosureDto) {
    const startsOn = new Date(`${dto.startsOn}T00:00:00Z`);
    const endsOn = new Date(`${dto.endsOn}T00:00:00Z`);
    const count = await this.prisma.restaurantClosure.count({
      where: { restaurantId, endsOn: { gte: new Date() } },
    });
    if (count >= 50) {
      throw new BadRequestException(
        'Too many upcoming closures. Remove one first.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.restaurantClosure.create({
        data: { restaurantId, startsOn, endsOn, note: dto.note ?? null },
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.closure_added',
          entity: 'RestaurantClosure',
          entityId: row.id,
          metadata: {
            startsOn: dto.startsOn,
            endsOn: dto.endsOn,
            note: dto.note ?? null,
          },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  async deleteClosure(restaurantId: string, actorId: string, id: string) {
    const row = await this.prisma.restaurantClosure.findFirst({
      where: { id, restaurantId },
    });
    if (!row) throw new NotFoundException('Closure not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurantClosure.delete({ where: { id } });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.closure_removed',
          entity: 'RestaurantClosure',
          entityId: id,
          metadata: {
            startsOn: dateKey(row.startsOn),
            endsOn: dateKey(row.endsOn),
            note: row.note,
          },
        },
        tx,
      );
    });
    return this.get(restaurantId);
  }

  // ------------------------------------------- photos (Owner + Manager)

  async addPhoto(
    restaurantId: string,
    actorId: string,
    kind: string,
    url: string,
  ) {
    if (!(PHOTO_KINDS as readonly string[]).includes(kind)) {
      await this.removeUploadIfUnused(url);
      throw new BadRequestException('kind must be FOOD or GALLERY');
    }
    const count = await this.prisma.restaurantPhoto.count({
      where: { restaurantId, kind },
    });
    if (count >= MAX_PHOTOS_PER_KIND) {
      await this.removeUploadIfUnused(url);
      throw new BadRequestException(
        `At most ${MAX_PHOTOS_PER_KIND} photos of each kind. Remove one first.`,
      );
    }
    const photo = await this.prisma.$transaction(async (tx) => {
      const created = await tx.restaurantPhoto.create({
        data: { restaurantId, kind: kind as PhotoKind, url, sortOrder: count },
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.photo_added',
          entity: 'RestaurantPhoto',
          entityId: created.id,
          metadata: { kind, url },
        },
        tx,
      );
      return created;
    });
    return photo;
  }

  async updatePhoto(
    restaurantId: string,
    actorId: string,
    id: string,
    dto: PhotoUpdateDto,
  ) {
    const existing = await this.prisma.restaurantPhoto.findFirst({
      where: { id, restaurantId },
    });
    if (!existing) throw new NotFoundException('Photo not found');
    const fields = Object.fromEntries(
      Object.entries(dto).filter(([, v]) => v !== undefined),
    );
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.restaurantPhoto.update({
        where: { id },
        data: fields,
      });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.photo_updated',
          entity: 'RestaurantPhoto',
          entityId: id,
          metadata: {
            before: Object.fromEntries(
              Object.keys(fields).map((k) => [
                k,
                (existing as Record<string, unknown>)[k] ?? null,
              ]),
            ),
            after: fields,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async deletePhoto(restaurantId: string, actorId: string, id: string) {
    const existing = await this.prisma.restaurantPhoto.findFirst({
      where: { id, restaurantId },
    });
    if (!existing) throw new NotFoundException('Photo not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.restaurantPhoto.delete({ where: { id } });
      await this.audit.record(
        {
          userId: actorId,
          action: 'restaurant_profile.photo_removed',
          entity: 'RestaurantPhoto',
          entityId: id,
          metadata: {
            kind: existing.kind,
            url: existing.url,
            caption: existing.caption,
          },
        },
        tx,
      );
    });
    await this.removeUploadIfUnused(existing.url);
    return { ok: true };
  }

  // ------------------------------------------------------- file hygiene

  /** Deletes a raw multer upload that will not be used. */
  discardUpload(path: string) {
    try {
      if (existsSync(path)) unlinkSync(path);
    } catch {
      /* already gone */
    }
  }

  /** Refuses an unknown photo kind before any processing (and drops the upload). */
  assertPhotoKind(kind: string, uploadPath: string) {
    if (!(PHOTO_KINDS as readonly string[]).includes(kind)) {
      this.discardUpload(uploadPath);
      throw new BadRequestException('kind must be FOOD or GALLERY');
    }
  }

  /**
   * Deletes an uploaded file once nothing points at it any more (logo, hero,
   * website photos, menu item photos, waste photos, display ads). Files
   * outside the uploads folder, or not named like our uploads, are never
   * touched.
   */
  async removeUploadIfUnused(
    url: string | null | undefined,
    db: Tx = this.prisma,
  ) {
    if (!url) return;
    const m = UPLOAD_URL.exec(url);
    if (!m) return;
    const [restaurants, profiles, photos, items, waste, ads] =
      await Promise.all([
        db.restaurant.count({ where: { logoUrl: url } }),
        db.restaurantProfile.count({ where: { heroImageUrl: url } }),
        db.restaurantPhoto.count({ where: { url } }),
        db.menuItem.count({ where: { imageUrl: url } }),
        db.wasteEntry.count({ where: { photoUrl: url } }),
        db.displayAd.count({ where: { url } }),
      ]);
    if (restaurants + profiles + photos + items + waste + ads > 0) return;
    const name = basename(m[1]);
    const thumb = thumbnailNameFor(name);
    for (const n of thumb ? [name, thumb] : [name]) {
      const file = join(uploadsDir(), n);
      try {
        if (existsSync(file)) unlinkSync(file);
      } catch (e) {
        this.logger.warn(`Could not remove unused upload ${n}: ${String(e)}`);
      }
    }
  }
}
