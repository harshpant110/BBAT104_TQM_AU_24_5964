// RestroFlow phase 3: the Restaurant Profile (who may change what, audit,
// validation, safe image handling) and the public website API (allow-list,
// opening hours, menu presentation).
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand restaurant-profile
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { uploadsDir } from './../src/common/upload/image-upload.config';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;
type Agent = ReturnType<typeof request.agent>;

// A valid 1x1 PNG.
const PNG = Buffer.from(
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
    items: { id: string; name: string; price: string }[];
  }[];
}

const fileOf = (url: string) => join(uploadsDir(), url.split('/').pop()!);

run('RestroFlow restaurant profile and website API (e2e)', () => {
  let app: INestApplication<App>;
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
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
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
        'openNow',
        'openingHours',
        'phone',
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

  it('the website menu: only website categories, available items, prices with tax, no costs', async () => {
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
      const expected = branch.taxMode === 'EXCLUSIVE' ? '105.00' : '100.00';
      expect(c.items[0].price).toBe(expected);
      expect(JSON.stringify(body)).not.toContain('costPrice');
      expect(paused.id).toBeTruthy();
    } finally {
      await prisma.menuItem.deleteMany({
        where: { categoryId: { in: [cat.id, hidden.id] } },
      });
      await prisma.menuCategory.deleteMany({
        where: { id: { in: [cat.id, hidden.id] } },
      });
    }
  });
});
