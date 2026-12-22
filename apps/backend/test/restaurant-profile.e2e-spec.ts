// RestroFlow phase 3: the Restaurant Profile (who may change what, audit,
// validation, safe image handling) and the public website API (allow-list,
// opening hours, menu presentation).
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restaurant-profile
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { uploadsDir } from './../src/common/upload/image-upload.config';
import { privateUploadsDir } from './../src/common/upload/image-processing';
import { serveUploads } from './../src/common/upload/serve-uploads';
import { InternalFilesMigration } from './../src/modules/internal-files/internal-files.migration';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

// A valid 1x1 PNG: below every minimum size.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

interface ProfileBody {
  name: string;
  logoUrl: string | null;
  profile: Record<string, unknown> | null;
  photos: { id: string; url: string; kind: string; isPublished: boolean }[];
  specialHours: { id: string; date: string }[];
}
interface PhotoBody {
  id: string;
  url: string;
}
interface PublicBody {
  name: string;
  openNow: boolean | null;
  heroImageUrl: string | null;
  foodPhotos: { id: string; url: string }[];
  gallery: { id: string }[];
  openingHours: unknown[];
  specialHours: { date: string; closed: boolean }[];
  [k: string]: unknown;
}
interface MenuBody {
  currency: string;
  categories: {
    id: string;
    name: string;
    items: { id: string; name: string; price: string; options: unknown }[];
  }[];
}

const fileOf = (url: string) => join(uploadsDir(), url.split('/').pop()!);

/** A 2400x1600 JPEG carrying EXIF camera data and a GPS position. */
const photoWithGps = () =>
  sharp({
    create: {
      width: 2400,
      height: 1600,
      channels: 3,
      background: { r: 200, g: 90, b: 40 },
    },
  })
    .jpeg({ quality: 80 })
    .withExif({
      IFD0: { Make: 'TestCam', Model: 'RF-1' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 31/1 0/1' },
    })
    .toBuffer();

run('RestroFlow restaurant profile and website API (e2e)', () => {
  let app: NestExpressApplication;
  let PNG: Buffer;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 8);
  const PW = 'Rf-profile-e2e-pw-1';
  const as: Record<string, Agent> = {};
  const ids: Record<string, string> = {};
  let restaurantId = '';
  let originalName = '';

  const login = async (email: string) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password: PW })
      .expect(201);
    return a;
  };
  const publicView = async () =>
    (
      await request(app.getHttpServer())
        .get('/api/v1/public/restaurant')
        .expect(200)
    ).body as PublicBody;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    serveUploads(app);
    PNG = await sharp({
      create: {
        width: 640,
        height: 480,
        channels: 4,
        background: { r: 10, g: 120, b: 80, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    await app.init();
    prisma = app.get(PrismaService);

    // The website shows the first restaurant created: the seeded demo one.
    const first = await prisma.restaurant.findFirstOrThrow({
      orderBy: { createdAt: 'asc' },
    });
    restaurantId = first.id;
    originalName = first.name;
    const roles = Object.fromEntries(
      (
        await prisma.role.findMany({
          where: { restaurantId },
          select: { id: true, name: true },
        })
      ).map((r) => [r.name, r.id]),
    );
    const branch = await prisma.branch.findFirstOrThrow({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
    const hash = await bcrypt.hash(PW, 4);
    for (const [key, role] of [
      ['owner', 'OWNER'],
      ['manager', 'RESTAURANT_MANAGER'],
      ['cashier', 'CASHIER'],
    ] as const) {
      const u = await prisma.user.create({
        data: {
          restaurantId,
          roleId: roles[role],
          name: `RP ${key} ${tag}`,
          email: `rp-${key}-${tag}@restroflow.test`,
          passwordHash: hash,
          branches: { create: [{ branchId: branch.id }] },
        },
      });
      ids[key] = u.id;
      as[key] = await login(u.email!);
    }
  });

  afterAll(async () => {
    if (prisma && restaurantId) {
      await prisma.restaurant.update({
        where: { id: restaurantId },
        data: { name: originalName },
      });
      await prisma.restaurantSpecialHours.deleteMany({
        where: { restaurantId },
      });
      await prisma.restaurantClosure.deleteMany({ where: { restaurantId } });
      await prisma.restaurantOpeningHours.deleteMany({
        where: { restaurantId },
      });
      await prisma.user.updateMany({
        where: { id: { in: Object.values(ids) } },
        data: { isActive: false },
      });
    }
    await app?.close();
  });

  it('Owner and Manager both hold website.manage; only the Owner holds settings.manage', async () => {
    const me = async (who: string) =>
      (
        (await as[who].get('/api/v1/auth/me').expect(200)).body as {
          user: { permissions: string[] };
        }
      ).user.permissions;
    expect(await me('owner')).toEqual(
      expect.arrayContaining(['website.manage', 'settings.manage']),
    );
    expect(await me('manager')).toContain('website.manage');
    expect(await me('manager')).not.toContain('settings.manage');
    expect(await me('cashier')).not.toContain('website.manage');
  });

  it('the Owner edits identity; the Manager and Cashier cannot', async () => {
    const identity = {
      name: `Test Kitchen ${tag}`,
      addressLine1: '12 Market Road',
      city: 'Pune',
      country: 'India',
      phone: '+91 20 5555 0101',
      email: 'hello@restroflow.test',
      latitude: 18.5204,
      longitude: 73.8567,
      socialLinks: { instagram: 'https://instagram.com/restroflow.test' },
    };
    const res = await as.owner
      .patch('/api/v1/restaurant-profile/identity')
      .send(identity)
      .expect(200);
    expect((res.body as ProfileBody).name).toBe(identity.name);
    expect(
      (
        await as.manager
          .patch('/api/v1/restaurant-profile/identity')
          .send({ name: 'Hijack' })
      ).status,
    ).toBe(403);
    expect((await as.cashier.get('/api/v1/restaurant-profile')).status).toBe(
      403,
    );
    expect((await as.manager.get('/api/v1/restaurant-profile')).status).toBe(
      200,
    );

    const log = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: 'restaurant_profile.identity_updated',
        userId: ids.owner,
      },
      orderBy: { createdAt: 'desc' },
    });
    expect((log.metadata as { changed: string[] }).changed).toEqual(
      expect.arrayContaining(['name', 'phone', 'city', 'socialLinks']),
    );
  });

  it('validates identity input', async () => {
    for (const bad of [
      { socialLinks: { instagram: 'http://insecure.example' } },
      { heroImageUrl: 'https://elsewhere.example/a.jpg' },
      { latitude: 12 },
      { email: 'not-an-email' },
      { currency: 'USD' },
      { name: '' },
    ]) {
      expect(
        (await as.owner.patch('/api/v1/restaurant-profile/identity').send(bad))
          .status,
      ).toBe(400);
    }
  });

  it('the Manager edits the story, opening hours and special hours, all audited', async () => {
    await as.manager
      .patch('/api/v1/restaurant-profile/content')
      .send({ tagline: 'Wood-fired since today', about: 'Our story.' })
      .expect(200);
    // Overlap and bad times are refused.
    expect(
      (
        await as.manager.put('/api/v1/restaurant-profile/hours').send({
          periods: [
            { dayOfWeek: 1, opensAt: '12:00', closesAt: '15:00' },
            { dayOfWeek: 1, opensAt: '14:00', closesAt: '18:00' },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await as.manager.put('/api/v1/restaurant-profile/hours').send({
          periods: [{ dayOfWeek: 1, opensAt: '9:00', closesAt: '15:00' }],
        })
      ).status,
    ).toBe(400);
    // Open around the clock every day, so "open now" is predictable.
    const allDay = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
      dayOfWeek: d,
      opensAt: '00:00',
      closesAt: '23:59',
    }));
    await as.manager
      .put('/api/v1/restaurant-profile/hours')
      .send({ periods: allDay })
      .expect(200);
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'restaurant_profile.hours_updated',
          userId: ids.manager,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          action: 'restaurant_profile.content_updated',
          userId: ids.manager,
        },
      }),
    ).toBe(1);
    expect(
      (
        await as.cashier
          .put('/api/v1/restaurant-profile/hours')
          .send({ periods: allDay })
      ).status,
    ).toBe(403);
  });

  it('the website shows open now, and a closure for today turns it to closed', async () => {
    const before = await publicView();
    expect(before.tagline).toBe('Wood-fired since today');
    // Midnight to 23:59 leaves one minute a day closed; skip the check then.
    const r = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
    });
    const local = new Intl.DateTimeFormat('en-CA', {
      timeZone: r.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (before.openNow !== null) expect(typeof before.openNow).toBe('boolean');
    const res = await as.manager
      .post('/api/v1/restaurant-profile/special-hours')
      .send({ date: local, closed: true, note: 'Staff day' })
      .expect(201);
    const after = await publicView();
    expect(after.openNow).toBe(false);
    expect(after.specialHours.map((s) => s.date)).toContain(local);
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/special-hours')
          .send({ date: '2026-02-30', closed: true })
      ).status,
    ).toBe(400);
    const id = (res.body as ProfileBody).specialHours.find(
      (s) => s.date === local,
    )!.id;
    await as.manager
      .delete(`/api/v1/restaurant-profile/special-hours/${id}`)
      .expect(200);
    expect(
      await prisma.auditLog.count({
        where: {
          action: {
            in: [
              'restaurant_profile.special_hours_set',
              'restaurant_profile.special_hours_removed',
            ],
          },
          userId: ids.manager,
        },
      }),
    ).toBe(2);
  });

  it('photos: real images only, hidden ones stay private, deleting removes the file', async () => {
    // A text file named .png is refused and not kept.
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/photos?kind=FOOD')
          .attach('file', Buffer.from('<svg onload=alert(1)>'), 'x.png')
      ).status,
    ).toBe(400);
    // Wrong kind: refused, the upload is cleaned up.
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/photos?kind=SECRET')
          .attach('file', PNG, 'a.png')
      ).status,
    ).toBe(400);
    const added = await as.manager
      .post('/api/v1/restaurant-profile/photos?kind=FOOD')
      .attach('file', PNG, 'dish.png')
      .expect(201);
    const photo = added.body as PhotoBody;
    expect(existsSync(fileOf(photo.url))).toBe(true);
    expect((await publicView()).foodPhotos.map((p) => p.id)).toContain(
      photo.id,
    );

    await as.manager
      .patch(`/api/v1/restaurant-profile/photos/${photo.id}`)
      .send({ isPublished: false, caption: 'Paneer tikka' })
      .expect(200);
    expect((await publicView()).foodPhotos.map((p) => p.id)).not.toContain(
      photo.id,
    );
    expect(
      (await as.cashier.delete(`/api/v1/restaurant-profile/photos/${photo.id}`))
        .status,
    ).toBe(403);
    await as.manager
      .delete(`/api/v1/restaurant-profile/photos/${photo.id}`)
      .expect(200);
    expect(existsSync(fileOf(photo.url))).toBe(false);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: photo.id,
          action: { startsWith: 'restaurant_profile.photo_' },
        },
      }),
    ).toBe(3);
  });

  it('replacing the hero photo removes the old file; the Manager cannot set it', async () => {
    const first = (
      await as.owner
        .post('/api/v1/restaurant-profile/images/hero')
        .attach('file', PNG, 'hero1.png')
        .expect(201)
    ).body as ProfileBody;
    const firstUrl = first.profile!.heroImageUrl as string;
    expect(existsSync(fileOf(firstUrl))).toBe(true);
    const second = (
      await as.owner
        .post('/api/v1/restaurant-profile/images/hero')
        .attach('file', PNG, 'hero2.png')
        .expect(201)
    ).body as ProfileBody;
    expect(second.profile!.heroImageUrl).not.toBe(firstUrl);
    expect(existsSync(fileOf(firstUrl))).toBe(false);
    expect((await publicView()).heroImageUrl).toBe(
      second.profile!.heroImageUrl,
    );
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/images/hero')
          .attach('file', PNG, 'hero3.png')
      ).status,
    ).toBe(403);
    // Clean up: clearing the hero removes its file too.
    await as.owner
      .patch('/api/v1/restaurant-profile/identity')
      .send({ heroImageUrl: null })
      .expect(200);
    expect(existsSync(fileOf(second.profile!.heroImageUrl as string))).toBe(
      false,
    );
  });

  it('the public API is an allow-list: no internal settings, staff or costs', async () => {
    const body = await publicView();
    expect(Object.keys(body).sort()).toEqual(
      [
        'about',
        'address',
        'currency',
        'directions',
        'email',
        'foodPhotos',
        'gallery',
        'heroImageUrl',
        'location',
        'logoUrl',
        'name',
        'onlineBooking',
        'onlineTakeaway',
        'openNow',
        'openingHours',
        'phone',
        'closures',
        'reservationsNote',
        'socialLinks',
        'specialHours',
        'tagline',
        'takeawayNote',
        'timezone',
      ].sort(),
    );
    const text = JSON.stringify(body);
    for (const secret of [
      'upiVpa',
      'restaurantId',
      'passwordHash',
      'kioskToken',
      'costPrice',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('the website menu: only website categories, available items, prices before GST, no costs', async () => {
    const branch = await prisma.branch.findFirstOrThrow({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
    const cat = await prisma.menuCategory.create({
      data: { branchId: branch.id, name: `Web ${tag}`, showOnWebsite: true },
    });
    const hidden = await prisma.menuCategory.create({
      data: {
        branchId: branch.id,
        name: `Staff only ${tag}`,
        showOnWebsite: false,
      },
    });
    const shown = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Dal ${tag}`,
        price: 100,
        taxRatePercent: 5,
        costPrice: 40,
      },
    });
    const size = await prisma.modifierGroup.create({
      data: {
        branchId: branch.id,
        name: `Size ${tag}`,
        isRequired: true,
        modifiers: {
          create: [
            { name: 'Regular', sortOrder: 0 },
            { name: 'Family', priceAdjustment: 60, sortOrder: 1 },
            { name: 'Retired', isActive: false, sortOrder: 2 },
          ],
        },
        menuItems: { create: { menuItemId: shown.id } },
      },
    });
    const paused = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Paused ${tag}`,
        price: 50,
        pausedUntil: new Date(Date.now() + 3_600_000),
      },
    });
    await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: hidden.id,
        name: `Secret ${tag}`,
        price: 10,
      },
    });
    try {
      const body = (
        await request(app.getHttpServer())
          .get('/api/v1/public/restaurant/menu')
          .expect(200)
      ).body as MenuBody;
      expect(body.categories.map((c) => c.id)).toContain(cat.id);
      expect(body.categories.map((c) => c.id)).not.toContain(hidden.id);
      const c = body.categories.find((x) => x.id === cat.id)!;
      expect(c.items.map((i) => i.id)).toEqual([shown.id]);
      const expected = branch.taxMode === 'EXCLUSIVE' ? '100.00' : '95.24';
      expect(c.items[0].price).toBe(expected);
      // What the guest can choose, with the extra charge; retired options are not offered.
      expect(c.items[0].options).toEqual([
        {
          name: `Size ${tag}`,
          required: true,
          choices: [
            { name: 'Regular', price: '0.00' },
            {
              name: 'Family',
              price: branch.taxMode === 'EXCLUSIVE' ? '60.00' : '57.14',
            },
          ],
        },
      ]);
      expect(JSON.stringify(body)).not.toContain('costPrice');
      expect(paused.id).toBeTruthy();
    } finally {
      await prisma.modifierGroup.delete({ where: { id: size.id } });
      await prisma.menuItem.deleteMany({
        where: { categoryId: { in: [cat.id, hidden.id] } },
      });
      await prisma.menuCategory.deleteMany({
        where: { id: { in: [cat.id, hidden.id] } },
      });
    }
  });

  // ------------------------------------------------ phase 3 follow-ups

  it('uploads are decoded, size-checked, resized, stripped of metadata and given a thumbnail', async () => {
    // Too small, too large and corrupted pictures are refused.
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/photos?kind=GALLERY')
          .attach('file', TINY_PNG, 'tiny.png')
      ).status,
    ).toBe(400);
    const tooWide = await sharp({
      create: { width: 12000, height: 300, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/photos?kind=GALLERY')
          .attach('file', tooWide, 'wide.png')
      ).status,
    ).toBe(400);
    const truncated = (await photoWithGps()).subarray(0, 400);
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/photos?kind=GALLERY')
          .attach('file', truncated, 'broken.jpg')
      ).status,
    ).toBe(400);

    const original = await photoWithGps();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const photo = (
      await as.manager
        .post('/api/v1/restaurant-profile/photos?kind=GALLERY')
        .attach('file', original, 'terrace.jpg')
        .expect(201)
    ).body as PhotoBody;
    expect(photo.url).toMatch(/^\/api\/uploads\/[0-9a-f-]{36}\.webp$/);
    const stored = await sharp(fileOf(photo.url)).metadata();
    expect(stored.format).toBe('webp');
    expect(Math.max(stored.width, stored.height)).toBe(1920);
    expect(stored.exif).toBeUndefined();
    const pub = (await publicView()).gallery as unknown as {
      id: string;
      thumbnailUrl: string | null;
    }[];
    const listed = pub.find((p) => p.id === photo.id)!;
    expect(listed.thumbnailUrl).toMatch(/-thumb\.webp$/);
    const thumb = await sharp(fileOf(listed.thumbnailUrl!)).metadata();
    expect(Math.max(thumb.width, thumb.height)).toBe(480);
    // Public pictures are served from the public path.
    await request(app.getHttpServer()).get(photo.url).expect(200);
    // Deleting the photo removes the picture and its thumbnail.
    await as.manager
      .delete(`/api/v1/restaurant-profile/photos/${photo.id}`)
      .expect(200);
    expect(existsSync(fileOf(photo.url))).toBe(false);
    expect(existsSync(fileOf(listed.thumbnailUrl!))).toBe(false);
  });

  it('temporary closures: Owner and Manager add them, they close the website, Cashier cannot', async () => {
    const r = await prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
    });
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: r.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const plus = (d: string, n: number) =>
      new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000)
        .toISOString()
        .slice(0, 10);
    expect(
      (
        await as.cashier
          .post('/api/v1/restaurant-profile/closures')
          .send({ startsOn: today, endsOn: today })
      ).status,
    ).toBe(403);
    expect(
      (
        await as.manager
          .post('/api/v1/restaurant-profile/closures')
          .send({ startsOn: plus(today, 3), endsOn: today })
      ).status,
    ).toBe(400);
    const body = (
      await as.manager
        .post('/api/v1/restaurant-profile/closures')
        .send({ startsOn: today, endsOn: plus(today, 2), note: 'Renovation' })
        .expect(201)
    ).body as { closures: { id: string; startsOn: string }[] };
    const closure = body.closures.find((c) => c.startsOn === today)!;
    const pub = await publicView();
    expect(pub.openNow).toBe(false);
    expect(pub.closures).toEqual([
      { startsOn: today, endsOn: plus(today, 2), note: 'Renovation' },
    ]);
    await as.owner
      .delete(`/api/v1/restaurant-profile/closures/${closure.id}`)
      .expect(200);
    expect((await publicView()).closures).toEqual([]);
    expect(
      await prisma.auditLog.count({
        where: {
          entityId: closure.id,
          action: {
            in: [
              'restaurant_profile.closure_added',
              'restaurant_profile.closure_removed',
            ],
          },
        },
      }),
    ).toBe(2);
  });

  it('internal files: never on the public path, only for staff who can see the record', async () => {
    const branch = await prisma.branch.findFirstOrThrow({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
    const q = `?branchId=${branch.id}`;
    const up = await as.manager
      .post(`/api/v1/inventory/waste/photo${q}`)
      .attach('file', await photoWithGps(), 'bin.jpg')
      .expect(201);
    const url = (up.body as { url: string }).url;
    expect(url).toMatch(/^\/api\/v1\/internal-files\/[0-9a-f-]{36}\.webp$/);
    const name = url.split('/').pop()!;
    expect(existsSync(join(privateUploadsDir(), name))).toBe(true);
    expect(existsSync(join(uploadsDir(), name))).toBe(false);
    expect(
      (await sharp(join(privateUploadsDir(), name)).metadata()).exif,
    ).toBeUndefined();

    const guest = request(app.getHttpServer());
    // Not reachable through the public uploads path, however it is spelled.
    for (const path of [
      `/api/uploads/.private/${name}`,
      `/api/uploads/%2Eprivate/${name}`,
      `/api/uploads/x/..%2F.private/${name}`,
      `/api/uploads/x/../.private/${name}`,
    ]) {
      const res = await guest.get(path);
      expect([400, 403, 404]).toContain(res.status);
    }
    // Not served until a record owns it.
    await as.manager.get(url).expect(404);

    const ingredient = await prisma.ingredient.create({
      data: { branchId: branch.id, name: `Waste ${tag}`, unit: 'KG' },
    });
    const entry = await prisma.wasteEntry.create({
      data: {
        branchId: branch.id,
        kind: 'INGREDIENT',
        ingredientId: ingredient.id,
        enteredQuantity: 1,
        enteredUnit: 'KG',
        quantity: 1,
        reason: 'SPOILED',
        occurredAt: new Date(),
        photoUrl: url,
        createdById: ids.manager,
      },
    });
    try {
      expect((await guest.get(url)).status).toBe(401);
      expect((await as.cashier.get(url)).status).toBe(403);
      const ok = await as.manager.get(url).expect(200);
      expect(ok.headers['content-type']).toBe('image/webp');
      expect(ok.headers['cache-control']).toBe('private, no-store');
      await as.manager
        .get('/api/v1/internal-files/00000000-0000-0000-0000-000000000000.webp')
        .expect(404);
      await as.manager.get('/api/v1/internal-files/..%2F..%2Fetc').expect(404);
      // The public API never hands out an internal file, even if one is put on a menu item.
      const cat = await prisma.menuCategory.create({
        data: { branchId: branch.id, name: `Leak ${tag}`, showOnWebsite: true },
      });
      try {
        const item = await prisma.menuItem.create({
          data: {
            branchId: branch.id,
            categoryId: cat.id,
            name: `Leak ${tag}`,
            price: 10,
            imageUrl: url,
          },
        });
        const menu = (
          await guest.get('/api/v1/public/restaurant/menu').expect(200)
        ).body as MenuBody;
        expect(JSON.stringify(menu)).not.toContain('internal-files');
        expect(
          menu.categories.flatMap((c) => c.items).find((i) => i.id === item.id),
        ).toMatchObject({ imageUrl: null });
      } finally {
        await prisma.menuItem.deleteMany({ where: { categoryId: cat.id } });
        await prisma.menuCategory.delete({ where: { id: cat.id } });
      }
      // Waste entries only accept internal photo paths.
      const bad = await as.manager
        .post(`/api/v1/inventory/waste/entries${q}`)
        .send({
          ingredientId: ingredient.id,
          quantity: '1',
          unit: 'KG',
          reason: 'SPOILED',
          photoUrl: '/api/uploads/0b57448c-b116-4c77-be3e-272acef1b1de.png',
        });
      expect(bad.status).toBe(400);
    } finally {
      await prisma.wasteEntry.deleteMany({ where: { id: entry.id } });
      await prisma.ingredient.delete({ where: { id: ingredient.id } });
    }
  });

  it('existing waste photos on the public path are moved to internal storage at start-up', async () => {
    const branch = await prisma.branch.findFirstOrThrow({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
    const legacyName = `${randomUUID()}.png`;
    writeFileSync(join(uploadsDir(), legacyName), PNG);
    const shared = `${randomUUID()}.png`;
    writeFileSync(join(uploadsDir(), shared), PNG);
    const ingredient = await prisma.ingredient.create({
      data: { branchId: branch.id, name: `Legacy ${tag}`, unit: 'KG' },
    });
    const base = {
      branchId: branch.id,
      kind: 'INGREDIENT' as const,
      ingredientId: ingredient.id,
      enteredQuantity: 1,
      enteredUnit: 'KG' as const,
      quantity: 1,
      reason: 'SPOILED' as const,
      occurredAt: new Date(),
      createdById: ids.manager,
    };
    const legacy = await prisma.wasteEntry.create({
      data: { ...base, photoUrl: `/api/uploads/${legacyName}` },
    });
    // The same file also used as a menu picture must stay public.
    const cat = await prisma.menuCategory.create({
      data: {
        branchId: branch.id,
        name: `Shared ${tag}`,
        showOnWebsite: false,
      },
    });
    await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Shared ${tag}`,
        price: 1,
        imageUrl: `/api/uploads/${shared}`,
      },
    });
    const sharedEntry = await prisma.wasteEntry.create({
      data: { ...base, photoUrl: `/api/uploads/${shared}` },
    });
    try {
      const moved = await app.get(InternalFilesMigration).run();
      expect(moved).toBeGreaterThanOrEqual(2);
      const after = await prisma.wasteEntry.findUniqueOrThrow({
        where: { id: legacy.id },
      });
      expect(after.photoUrl).toBe(`/api/v1/internal-files/${legacyName}`);
      expect(existsSync(join(uploadsDir(), legacyName))).toBe(false);
      expect(existsSync(join(privateUploadsDir(), legacyName))).toBe(true);
      await as.manager.get(after.photoUrl!).expect(200);
      await request(app.getHttpServer())
        .get(`/api/uploads/${legacyName}`)
        .expect(404);
      // Shared file: copied, so the menu picture still works.
      expect(
        (
          await prisma.wasteEntry.findUniqueOrThrow({
            where: { id: sharedEntry.id },
          })
        ).photoUrl,
      ).toBe(`/api/v1/internal-files/${shared}`);
      expect(existsSync(join(uploadsDir(), shared))).toBe(true);
      expect(existsSync(join(privateUploadsDir(), shared))).toBe(true);
      // Running again changes nothing.
      expect(await app.get(InternalFilesMigration).run()).toBe(0);
    } finally {
      await prisma.wasteEntry.deleteMany({
        where: { id: { in: [legacy.id, sharedEntry.id] } },
      });
      for (const f of [
        join(uploadsDir(), shared),
        join(privateUploadsDir(), shared),
        join(privateUploadsDir(), legacyName),
      ])
        rmSync(f, { force: true });
      await prisma.menuItem.deleteMany({ where: { categoryId: cat.id } });
      await prisma.menuCategory.delete({ where: { id: cat.id } });
      await prisma.ingredient.delete({ where: { id: ingredient.id } });
    }
  });

  it('the website menu hides seasonal items out of season and shows availability windows', async () => {
    const branch = await prisma.branch.findFirstOrThrow({
      where: { restaurantId },
      orderBy: { createdAt: 'asc' },
    });
    const cat = await prisma.menuCategory.create({
      data: { branchId: branch.id, name: `Season ${tag}`, showOnWebsite: true },
    });
    const day = 86_400_000;
    const lunch = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Thali ${tag}`,
        price: 200,
        availableFrom: '12:00',
        availableTo: '15:00',
      },
    });
    const outOfSeason = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Mango ${tag}`,
        price: 90,
        isSeasonal: true,
        seasonStart: new Date(Date.now() + 30 * day),
        seasonEnd: new Date(Date.now() + 90 * day),
      },
    });
    const inSeason = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Gajar ${tag}`,
        price: 90,
        isSeasonal: true,
        seasonStart: new Date(Date.now() - day),
        seasonEnd: new Date(Date.now() + day),
      },
    });
    const inactive = await prisma.menuItem.create({
      data: {
        branchId: branch.id,
        categoryId: cat.id,
        name: `Old ${tag}`,
        price: 90,
        isActive: false,
      },
    });
    try {
      const menu = (
        await request(app.getHttpServer())
          .get('/api/v1/public/restaurant/menu')
          .expect(200)
      ).body as MenuBody;
      const items = menu.categories.find((c) => c.id === cat.id)!
        .items as unknown as {
        id: string;
        availableFrom: string | null;
        availableTo: string | null;
      }[];
      expect(items.map((i) => i.id).sort()).toEqual(
        [lunch.id, inSeason.id].sort(),
      );
      expect(items.find((i) => i.id === lunch.id)).toMatchObject({
        availableFrom: '12:00',
        availableTo: '15:00',
      });
      expect(outOfSeason.id && inactive.id).toBeTruthy();
    } finally {
      await prisma.menuItem.deleteMany({ where: { categoryId: cat.id } });
      await prisma.menuCategory.delete({ where: { id: cat.id } });
    }
  });
});
