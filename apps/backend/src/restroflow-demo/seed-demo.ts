/**
 * RestroFlow demo environment seed for "The Saffron Table".
 *
 *   DEMO_STAFF_PASSWORD='<temporary password>' node dist/src/demo/seed-demo.js --confirm
 *
 * Safe to run again: every record is looked up before it is created, so a
 * second run adds nothing. It never deletes or resets data, never changes the
 * Owner account and never changes a staff password that already exists.
 * History (15 days of orders) is created through the same services the app
 * uses (orders, kitchen tickets, checkout, refunds, till shifts), then moved
 * back to its day. See docs/RESTROFLOW_DEMO_DATA.md.
 */
import { NestFactory } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { SessionUser } from '@nodedr-restaurant/types';
import * as bcrypt from 'bcrypt';
import { copyFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { AppModule } from '../app.module';
import { AuditService } from '../audit/audit.service';
import {
  effectivePermissions,
  sessionPermissionInclude,
} from '../auth/effective-permissions';
import { normalisePhone, phoneKey } from '../common/phone';
import { addDaysToDate, localDate, zonedDayStart } from '../common/time';
import {
  IMAGE_PRESETS,
  type ImagePreset,
  processUploadedImage,
} from '../common/upload/image-processing';
import { uploadsDir } from '../common/upload/image-upload.config';
import { CashierShiftsService } from '../modules/accounting/cashier-shifts.service';
import { InventoryService } from '../modules/inventory/inventory.service';
import { WasteService } from '../modules/inventory/waste.service';
import { nextCategoryPosition } from '../modules/menu/category-order';
import { OrdersService } from '../modules/orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import {
  CATEGORIES,
  CUSTOMERS,
  DEMO_MARK,
  DEMO_ORDER_PREFIX,
  DEMO_STAFF,
  EXPENSES,
  FLOORS,
  INGREDIENTS,
  ITEMS,
  MODIFIER_GROUPS,
  OPENING_HOURS,
  PROFILE,
  STATIONS,
  SUPPLIER_FOR_CATEGORY,
  SUPPLIERS,
  WASTE,
} from './demo-data';

const HISTORY_DAYS = 15;
const ASSETS = join(__dirname, '..', '..', '..', 'prisma', 'demo-assets');

/** Small deterministic PRNG so every install gets the same demo history. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
    weighted: <T extends { weight: number }>(xs: readonly T[]) => {
      const total = xs.reduce((s, x) => s + x.weight, 0);
      let r = next() * total;
      for (const x of xs) if ((r -= x.weight) < 0) return x;
      return xs[xs.length - 1];
    },
  };
}

const log = (msg: string) => process.stdout.write(`[demo-seed] ${msg}\n`);

async function main() {
  const args = new Set(process.argv.slice(2));
  if (!args.has('--confirm')) {
    log(
      'Adds the Saffron Table demo data to this database. Nothing is deleted.',
    );
    log(
      'Run again with --confirm to proceed. Set DEMO_STAFF_PASSWORD to create the five staff accounts.',
    );
    process.exit(2);
  }
  const password = process.env.DEMO_STAFF_PASSWORD ?? '';
  if (password && password.length < 8) {
    log('DEMO_STAFF_PASSWORD must be at least 8 characters.');
    process.exit(2);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    await new Seeder(app).run(password);
  } finally {
    await app.close();
  }
}

type App = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

class Seeder {
  private prisma: PrismaService;
  private orders: OrdersService;
  private shifts: CashierShiftsService;
  private inventory: InventoryService;
  private waste: WasteService;
  private audit: AuditService;
  private restaurantId = '';
  private branchId = '';
  private tz = 'Asia/Kolkata';
  private ownerId = '';
  private staff: Record<string, string> = {};
  private items = new Map<
    string,
    { id: string; price: number; modifierIds: string[] }
  >();
  private tableIds: { id: string; capacity: number }[] = [];
  private customerIds: string[] = [];
  private counts: Record<string, number> = {};

  constructor(app: App) {
    this.prisma = app.get(PrismaService);
    this.orders = app.get(OrdersService);
    this.shifts = app.get(CashierShiftsService);
    this.inventory = app.get(InventoryService);
    this.waste = app.get(WasteService);
    this.audit = app.get(AuditService);
    // No socket server in a script: live screens refresh from the database on their next load.
    const gateway = app.get(RealtimeGateway);
    if (!gateway.server)
      gateway.server = {
        to: () => ({ emit: () => true }),
      } as unknown as RealtimeGateway['server'];
  }

  private bump(key: string, n = 1) {
    this.counts[key] = (this.counts[key] ?? 0) + n;
  }

  async run(password: string) {
    const restaurants = await this.prisma.restaurant.findMany({
      select: { id: true, name: true, timezone: true },
      orderBy: { createdAt: 'asc' },
    });
    if (restaurants.length === 0)
      throw new Error(
        'No restaurant yet: complete the first-run Owner setup, then run this again.',
      );
    if (restaurants.length > 1)
      throw new Error(
        'More than one restaurant in this database: the demo seed only runs on a single-restaurant install.',
      );
    const r = restaurants[0];
    this.restaurantId = r.id;
    this.tz = r.timezone;
    const branch = await this.prisma.branch.findFirst({
      where: { restaurantId: r.id, isActive: true },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    if (!branch) throw new Error('The restaurant has no active branch.');
    this.branchId = branch.id;
    const owner = await this.prisma.user.findFirst({
      where: { restaurantId: r.id, role: { name: 'OWNER' }, isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!owner) throw new Error('No active Owner account found.');
    this.ownerId = owner.id;
    log(
      `Restaurant "${r.name}", branch "${branch.name}", time zone ${this.tz}.`,
    );

    await this.seedStaff(password);
    await this.seedSettings();
    await this.seedProfileAndWebsite();
    await this.seedMenu();
    await this.seedInventory();
    await this.seedTablesAndCustomers();
    if (
      this.staff.CASHIER &&
      this.staff.WAITER &&
      this.staff.RESTAURANT_MANAGER &&
      this.staff.CHEF
    ) {
      await this.seedHistory();
      await this.seedLive();
    } else {
      log(
        'History skipped: the Manager, Cashier, Waiter and Chef accounts are needed. Set DEMO_STAFF_PASSWORD and run again.',
      );
    }
    await this.seedReservations();
    log(
      `Done. Created: ${
        Object.entries(this.counts)
          .map(([k, v]) => `${k} ${v}`)
          .join(', ') || 'nothing (already seeded)'
      }.`,
    );
  }

  // ---------------------------------------------------------------- staff
  private async seedStaff(password: string) {
    const hash = password ? await bcrypt.hash(password, 12) : null;
    for (const s of DEMO_STAFF) {
      const existing = await this.prisma.user.findFirst({
        where: { restaurantId: this.restaurantId, email: s.email },
        select: { id: true, role: { select: { name: true } } },
      });
      if (existing) {
        if (existing.role.name === 'OWNER')
          throw new Error(
            `${s.email} is the Owner account: refusing to touch it.`,
          );
        this.staff[s.role] = existing.id;
        // Staff only see a branch they are assigned to.
        await this.prisma.userBranch.upsert({
          where: {
            userId_branchId: { userId: existing.id, branchId: this.branchId },
          },
          create: { userId: existing.id, branchId: this.branchId },
          update: {},
        });
        continue;
      }
      if (!hash) {
        log(`${s.email} not created: DEMO_STAFF_PASSWORD is not set.`);
        continue;
      }
      const role = await this.prisma.role.findFirst({
        where: {
          restaurantId: this.restaurantId,
          name: s.role,
          retiredAt: null,
        },
      });
      if (!role) throw new Error(`Role ${s.role} not found.`);
      const u = await this.prisma.user.create({
        data: {
          restaurantId: this.restaurantId,
          roleId: role.id,
          name: s.name,
          email: s.email,
          passwordHash: hash,
          mustChangePassword: true,
          branches: { create: [{ branchId: this.branchId }] },
        },
      });
      await this.audit.record({
        userId: this.ownerId,
        action: 'staff.created',
        entity: 'User',
        entityId: u.id,
        metadata: {
          email: s.email,
          role: s.role,
          source: 'demo-seed',
          mustChangePassword: true,
        },
      });
      this.staff[s.role] = u.id;
      this.bump('staff accounts');
    }
  }

  private async session(userId: string): Promise<SessionUser> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: sessionPermissionInclude,
    });
    return {
      id: u.id,
      restaurantId: u.restaurantId,
      name: u.name,
      roleId: u.roleId,
      roleName: u.role.name,
      permissions: effectivePermissions(u),
    };
  }

  // ---------------------------------------------------------------- settings
  private async seedSettings() {
    const b = await this.prisma.branch.findUniqueOrThrow({
      where: { id: this.branchId },
    });
    // GST: the demo restaurant is not registered. Never set a GSTIN here.
    if (b.taxRegime === 'INDIA_GST' && b.gstRegistrationStatus === null) {
      await this.prisma.branch.update({
        where: { id: this.branchId },
        data: {
          gstRegistrationStatus: 'UNREGISTERED',
          gstLegalName: 'The Saffron Table (demo)',
          gstDefaultSacCode: '996331',
        },
      });
      this.bump('GST profile (unregistered)');
    }
    if (!b.websiteBookingEnabled || !b.websiteTakeawayEnabled) {
      await this.prisma.branch.update({
        where: { id: this.branchId },
        data: { websiteBookingEnabled: true, websiteTakeawayEnabled: true },
      });
    }
  }

  // ---------------------------------------------------------------- images
  private async upload(
    file: string,
    preset: ImagePreset,
  ): Promise<string | null> {
    const src = join(ASSETS, file);
    if (!existsSync(src)) {
      log(`Image ${file} missing, skipped.`);
      return null;
    }
    const tmp = join(
      uploadsDir(),
      `demo-${Date.now()}-${Math.random().toString(36).slice(2)}${file.slice(file.lastIndexOf('.'))}`,
    );
    copyFileSync(src, tmp);
    const img = await processUploadedImage(
      { path: tmp, originalname: file, size: 0 } as Express.Multer.File,
      preset,
    );
    return img.url;
  }

  private async logo(): Promise<string> {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
      <rect width="512" height="512" rx="96" fill="#5b1a2b"/>
      <circle cx="256" cy="256" r="196" fill="none" stroke="#c9a24a" stroke-width="10"/>
      <text x="256" y="300" font-family="Georgia, serif" font-size="150" fill="#e0b862" text-anchor="middle">ST</text>
    </svg>`;
    const tmp = join(uploadsDir(), `demo-logo-${Date.now()}.png`);
    await sharp(Buffer.from(svg)).png().toFile(tmp);
    return (
      await processUploadedImage(
        { path: tmp, originalname: 'logo.png', size: 0 } as Express.Multer.File,
        IMAGE_PRESETS.logo,
      )
    ).url;
  }

  private async seedProfileAndWebsite() {
    const r = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: this.restaurantId },
      include: { profile: true },
    });
    if (!r.logoUrl) {
      await this.prisma.restaurant.update({
        where: { id: r.id },
        data: { logoUrl: await this.logo() },
      });
      this.bump('logo');
    }
    const p = r.profile;
    const fill = <K extends keyof typeof PROFILE>(k: K) =>
      p?.[k] ? undefined : PROFILE[k];
    const data = {
      tagline: fill('tagline'),
      about: fill('about'),
      reservationsNote: fill('reservationsNote'),
      takeawayNote: fill('takeawayNote'),
      heroImageUrl: p?.heroImageUrl
        ? undefined
        : await this.upload('spread-hero.webp', IMAGE_PRESETS.photo),
    };
    if (!p) {
      await this.prisma.restaurantProfile.create({
        data: { restaurantId: r.id, ...data },
      });
      this.bump('website profile');
    } else if (Object.values(data).some((v) => v !== undefined)) {
      await this.prisma.restaurantProfile.update({ where: { id: p.id }, data });
      this.bump('website profile');
    }
    if (
      (await this.prisma.restaurantOpeningHours.count({
        where: { restaurantId: r.id },
      })) === 0
    ) {
      await this.prisma.restaurantOpeningHours.createMany({
        data: OPENING_HOURS.map((h, i) => ({
          restaurantId: r.id,
          ...h,
          sortOrder: i % 2,
        })),
      });
      this.bump('opening hours');
    }
    const photos: [string, 'FOOD' | 'GALLERY', string][] = [
      ['spread-hero.webp', 'FOOD', 'Butter chicken, biryani, naan and tikka'],
      ['curry-kadai-wide.webp', 'FOOD', 'Curries served in copper kadais'],
      ['biryani-closeup.webp', 'FOOD', 'Chicken dum biryani'],
      [
        'tandoori-plate.webp',
        'FOOD',
        'Tandoori chicken with naan and mint chutney',
      ],
      ['menu-kebabs.webp', 'FOOD', 'Chicken seekh kebab'],
      ['interior-curries.webp', 'GALLERY', 'The dining room in the evening'],
      ['family-table.webp', 'GALLERY', 'A family dinner'],
      ['staff-serving-family.webp', 'GALLERY', 'Dinner service'],
    ];
    for (const [i, [file, kind, caption]] of photos.entries()) {
      if (
        await this.prisma.restaurantPhoto.findFirst({
          where: { restaurantId: r.id, caption },
        })
      )
        continue;
      const url = await this.upload(file, IMAGE_PRESETS.photo);
      if (!url) continue;
      await this.prisma.restaurantPhoto.create({
        data: {
          restaurantId: r.id,
          kind,
          url,
          caption,
          altText: `${caption} (illustrative photo)`,
          sortOrder: i,
        },
      });
      this.bump('website photos');
    }
  }

  // ---------------------------------------------------------------- menu
  private async seedMenu() {
    const stationIds: Record<string, string> = {};
    for (const name of STATIONS) {
      const s =
        (await this.prisma.kitchenStation.findFirst({
          where: { branchId: this.branchId, name },
        })) ??
        (this.bump('kitchen stations'),
        await this.prisma.kitchenStation.create({
          data: { branchId: this.branchId, name },
        }));
      stationIds[name] = s.id;
    }
    const catIds: Record<string, string> = {};
    for (const name of CATEGORIES) {
      const c =
        (await this.prisma.menuCategory.findFirst({
          where: { branchId: this.branchId, name },
        })) ??
        (this.bump('menu categories'),
        await this.prisma.$transaction(async (tx) =>
          tx.menuCategory.create({
            data: {
              branchId: this.branchId,
              name,
              sortOrder: await nextCategoryPosition(tx, this.branchId),
            },
          }),
        ));
      catIds[name] = c.id;
    }
    const groupIds: Record<string, { id: string; modifierIds: string[] }> = {};
    for (const [key, g] of Object.entries(MODIFIER_GROUPS)) {
      let group = await this.prisma.modifierGroup.findFirst({
        where: { branchId: this.branchId, name: g.name },
        include: { modifiers: true },
      });
      if (!group) {
        group = await this.prisma.modifierGroup.create({
          data: {
            branchId: this.branchId,
            name: g.name,
            minSelect: g.minSelect,
            maxSelect: g.maxSelect,
            modifiers: {
              create: (
                g.options as readonly {
                  name: string;
                  price: number;
                  kitchenNote: string;
                }[]
              ).map((o, i) => ({
                name: o.name,
                priceAdjustment: o.price,
                kitchenNote: o.kitchenNote,
                sortOrder: i,
              })),
            },
          },
          include: { modifiers: true },
        });
        this.bump('modifier groups');
      }
      groupIds[key] = {
        id: group.id,
        modifierIds: group.modifiers.map((m) => m.id),
      };
    }
    for (const [i, it] of ITEMS.entries()) {
      let item = await this.prisma.menuItem.findFirst({
        where: { branchId: this.branchId, name: it.name },
      });
      if (!item) {
        item = await this.prisma.menuItem.create({
          data: {
            branchId: this.branchId,
            categoryId: catIds[it.category],
            stationId: stationIds[it.station],
            name: it.name,
            description: it.description,
            price: it.price,
            // Restaurant service, SAC 996331. 5% is the usual rate for a standalone restaurant;
            // an unregistered branch charges none. Confirm with a chartered accountant.
            taxRatePercent: 5,
            hsnSacCode: '996331',
            gstTreatment: 'TAXABLE',
            costPrice:
              Math.round(
                it.recipe.reduce(
                  (s, [n, q]) =>
                    s + q * (INGREDIENTS.find((x) => x.name === n)?.cost ?? 0),
                  0,
                ) * 100,
              ) / 100,
            prepTimeMinutes: it.prep,
            isVeg: it.isVeg,
            spiceLevel: it.spice ?? 'NONE',
            allergens: it.allergens ?? [],
            sortOrder: i,
            imageUrl: it.image
              ? await this.upload(it.image, IMAGE_PRESETS.menuItem)
              : null,
            modifierGroups: {
              create: (it.modifiers ?? []).map((k, j) => ({
                modifierGroupId: groupIds[k].id,
                sortOrder: j,
              })),
            },
          },
        });
        this.bump('menu items');
      }
      const mods = (it.modifiers ?? []).flatMap((k) =>
        k === 'spice' ? [] : groupIds[k].modifierIds,
      );
      this.items.set(it.name, {
        id: item.id,
        price: Number(item.price),
        modifierIds: mods,
      });
    }
  }

  // ---------------------------------------------------------------- inventory
  private async seedInventory() {
    const supplierIds: string[] = [];
    for (const s of SUPPLIERS) {
      const found =
        (await this.prisma.supplier.findFirst({
          where: { branchId: this.branchId, name: s.name },
        })) ??
        (this.bump('suppliers'),
        await this.prisma.supplier.create({
          data: { branchId: this.branchId, ...s },
        }));
      supplierIds.push(found.id);
    }
    const ingIds = new Map<string, string>();
    const openingAt = new Date(
      zonedDayStart(this.day(-HISTORY_DAYS - 1), this.tz).getTime() +
        10 * 3600_000,
    );
    for (const ing of INGREDIENTS) {
      let row = await this.prisma.ingredient.findFirst({
        where: { branchId: this.branchId, name: ing.name },
      });
      if (!row) {
        row = await this.prisma.$transaction(async (tx) => {
          const created = await tx.ingredient.create({
            data: {
              branchId: this.branchId,
              name: ing.name,
              unit: ing.unit,
              category: ing.category,
              reorderLevel: ing.reorder,
              parLevel: ing.opening,
              costPerUnit: ing.cost,
              currentStock: ing.opening,
            },
          });
          await tx.stockMovement.create({
            data: {
              branchId: this.branchId,
              ingredientId: created.id,
              type: 'OPENING',
              quantity: ing.opening,
              note: `${DEMO_MARK}: opening stock`,
              createdById: this.ownerId,
              createdAt: openingAt,
            },
          });
          return created;
        });
        this.bump('stock items');
      }
      ingIds.set(ing.name, row.id);
    }
    for (const it of ITEMS) {
      const item = this.items.get(it.name)!;
      if (
        (await this.prisma.recipeIngredient.count({
          where: { menuItemId: item.id },
        })) > 0
      )
        continue;
      await this.inventory.setRecipe(
        this.branchId,
        item.id,
        it.recipe.map(([n, q]) => ({
          ingredientId: ingIds.get(n)!,
          quantity: q,
        })),
      );
      await this.inventory.setTracking(this.branchId, item.id, {
        inventoryTracking: 'RECIPE',
      });
      this.bump('recipes');
    }
    this.ingredientIds = ingIds;
    this.supplierIds = supplierIds;
  }
  private ingredientIds = new Map<string, string>();
  private supplierIds: string[] = [];

  /** Goods received from the suppliers on delivery days: tops every item back up to its par level. */
  private async receiveStock(day: string, at: Date) {
    const ings = await this.prisma.ingredient.findMany({
      where: {
        branchId: this.branchId,
        id: { in: [...this.ingredientIds.values()] },
      },
    });
    for (const ing of ings) {
      const par = Number(ing.parLevel ?? 0);
      const need = Math.round((par - Number(ing.currentStock)) * 1000) / 1000;
      if (need <= par * 0.25) continue;
      const supplier =
        SUPPLIERS[SUPPLIER_FOR_CATEGORY[ing.category ?? ''] ?? 2].name;
      await this.prisma.$transaction([
        this.prisma.ingredient.update({
          where: { id: ing.id },
          data: { currentStock: { increment: need } },
        }),
        this.prisma.stockMovement.create({
          data: {
            branchId: this.branchId,
            ingredientId: ing.id,
            type: 'RECEIPT',
            quantity: need,
            note: `${DEMO_MARK}: delivery from ${supplier} on ${day}`,
            createdById: this.staff.RESTAURANT_MANAGER,
            createdAt: at,
          },
        }),
      ]);
      this.bump('stock receipts');
    }
  }

  // ---------------------------------------------------------------- tables, customers
  private async seedTablesAndCustomers() {
    for (const [fi, f] of FLOORS.entries()) {
      const floor =
        (await this.prisma.floor.findFirst({
          where: { branchId: this.branchId, name: f.name },
        })) ??
        (this.bump('floors'),
        await this.prisma.floor.create({
          data: { branchId: this.branchId, name: f.name, sortOrder: fi },
        }));
      for (const [ti, [number, capacity]] of f.tables.entries()) {
        let t = await this.prisma.table.findFirst({
          where: { floor: { branchId: this.branchId }, number },
        });
        if (!t) {
          t = await this.prisma.table.create({
            data: {
              floorId: floor.id,
              number,
              capacity,
              posX: 40 + (ti % 5) * 140,
              posY: 40 + Math.floor(ti / 5) * 140,
              shape: capacity >= 6 ? 'rectangle' : 'square',
              width: capacity >= 6 ? 140 : 80,
              assignedWaiterId: fi === 0 ? (this.staff.WAITER ?? null) : null,
            },
          });
          this.bump('tables');
        }
        this.tableIds.push({ id: t.id, capacity: t.capacity });
      }
    }
    for (const c of CUSTOMERS) {
      const phone = normalisePhone(c.phone);
      const found =
        (await this.prisma.customer.findFirst({
          where: { branchId: this.branchId, phone },
        })) ??
        (this.bump('customers'),
        await this.prisma.customer.create({
          data: {
            branchId: this.branchId,
            name: c.name,
            phone,
            phoneKey: phoneKey(phone),
            email: c.email,
            notes: `${DEMO_MARK}: fictional guest`,
            createdAt: zonedDayStart(this.day(-HISTORY_DAYS - 20), this.tz),
          },
        }));
      this.customerIds.push(found.id);
    }
  }

  // ---------------------------------------------------------------- time helpers
  private today() {
    return localDate(new Date(), this.tz);
  }
  private day(offset: number) {
    return addDaysToDate(this.today(), offset);
  }
  /** A local wall-clock time on a business day, as an instant. */
  private at(day: string, hh: number, mm: number) {
    return new Date(
      zonedDayStart(day, this.tz).getTime() + (hh * 60 + mm) * 60_000,
    );
  }

  /**
   * Moves one order and everything it produced to its business day. Rows made
   * before checkout move to `createdAt`; rows from checkout on move to `billedAt`.
   */
  private async moveOrder(
    orderId: string,
    realStart: Date,
    realCheckout: Date,
    createdAt: Date,
    billedAt: Date,
    day: string,
  ) {
    const d1 = createdAt.getTime() - realStart.getTime();
    const d2 = billedAt.getTime() - realCheckout.getTime();
    const shift = (col: string) =>
      `"${col}" = CASE WHEN "${col}" IS NULL THEN NULL WHEN "${col}" < $1 THEN "${col}" + ($2 * interval '1 millisecond') ELSE "${col}" + ($3 * interval '1 millisecond') END`;
    const tables: [string, string[]][] = [
      [
        'kots',
        [
          'createdAt',
          'acceptedAt',
          'readyAt',
          'servedAt',
          'printedAt',
          'heldAt',
          'rejectedAt',
        ],
      ],
      ['payments', ['createdAt']],
      ['refunds', ['createdAt']],
      ['stock_movements', ['createdAt']],
      ['points_ledger', ['createdAt']],
      ['public_order_keys', ['createdAt']],
      ['approval_requests', ['createdAt', 'updatedAt', 'usedAt', 'decidedAt']],
    ];
    const orderCols = [
      'createdAt',
      'updatedAt',
      'billedAt',
      'cancelledAt',
      'acceptedAt',
      'voidedAt',
      'billRequestedAt',
      'billTakenAt',
    ];
    await this.prisma.$transaction(async (tx) => {
      const ids = new Set<string>([orderId]);
      for (const t of ['kots', 'payments', 'refunds']) {
        const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM "${t}" WHERE "orderId" = $1`,
          orderId,
        );
        rows.forEach((r) => ids.add(r.id));
      }
      for (const [t, cols] of tables)
        await tx.$executeRawUnsafe(
          `UPDATE "${t}" SET ${cols.map(shift).join(', ')} WHERE "orderId" = $4`,
          realCheckout,
          d1,
          d2,
          orderId,
        );
      // Audit entries are append-only by design and keep the time the seed ran.
      for (const t of ['notifications'])
        await tx.$executeRawUnsafe(
          `UPDATE "${t}" SET ${shift('createdAt')} WHERE "entityId" = ANY($4)`,
          realCheckout,
          d1,
          d2,
          [...ids],
        );
      await tx.$executeRawUnsafe(
        `UPDATE "orders" SET ${orderCols.map(shift).join(', ')} WHERE id = $4`,
        realCheckout,
        d1,
        d2,
        orderId,
      );
      // Bill number on the business day, next in that day's sequence.
      const prefix = day.replaceAll('-', '');
      const last = await tx.order.findFirst({
        where: {
          branchId: this.branchId,
          orderNumber: { startsWith: `${prefix}-` },
        },
        orderBy: { orderNumber: 'desc' },
        select: { orderNumber: true },
      });
      const next = (last ? Number(last.orderNumber.split('-')[1]) : 0) + 1;
      await tx.order.update({
        where: { id: orderId },
        data: { orderNumber: `${prefix}-${String(next).padStart(4, '0')}` },
      });
    });
  }

  /** Kitchen tickets: accepted a minute in, ready after the prep time, served shortly after. */
  private async cookTickets(orderId: string, prep: number, serve: boolean) {
    const kots = await this.prisma.kot.findMany({
      where: { orderId },
      select: { id: true },
    });
    const steps = serve
      ? ['ACCEPTED', 'PREPARING', 'READY', 'SERVED']
      : ['ACCEPTED', 'PREPARING'];
    for (const k of kots)
      for (const s of steps)
        await this.orders.updateKotStatus(
          this.branchId,
          k.id,
          s,
          this.staff.CHEF,
        );
    return { kots: kots.map((k) => k.id), prep };
  }
  private async retimeTickets(kotIds: string[], createdAt: Date, prep: number) {
    if (!kotIds.length) return;
    const ms = (m: number) => new Date(createdAt.getTime() + m * 60_000);
    await this.prisma.kot.updateMany({
      where: { id: { in: kotIds } },
      data: {
        createdAt,
        acceptedAt: ms(1),
        readyAt: ms(prep),
        servedAt: ms(prep + 3),
      },
    });
  }

  // ---------------------------------------------------------------- history
  private async seedHistory() {
    const cashier = await this.session(this.staff.CASHIER);
    const manager = await this.session(this.staff.RESTAURANT_MANAGER);
    for (let off = -HISTORY_DAYS; off <= -1; off++) {
      const day = this.day(off);
      const marker = `demo-seed:day:${day}`;
      if (
        await this.prisma.auditLog.findFirst({
          where: { action: 'demo.seed_day', entityId: marker },
        })
      )
        continue;
      const partial = await this.prisma.order.count({
        where: {
          branchId: this.branchId,
          clientRequestId: { startsWith: `${DEMO_ORDER_PREFIX}${day}:` },
        },
      });
      if (partial > 0)
        throw new Error(
          `Demo history for ${day} is incomplete (an earlier run stopped part-way). See "Recovering from an interrupted run" in docs/RESTROFLOW_DEMO_DATA.md.`,
        );
      await this.seedDay(day, cashier, manager);
      await this.audit.record({
        userId: this.ownerId,
        action: 'demo.seed_day',
        entity: 'DemoSeed',
        entityId: marker,
        metadata: { day },
      });
      log(`History for ${day} added.`);
    }
  }

  private async seedDay(
    day: string,
    cashier: SessionUser,
    manager: SessionUser,
  ) {
    const r = rng(Number(day.replaceAll('-', '')));
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const weekend = weekday === 0 || weekday === 5 || weekday === 6;
    const count = weekend ? r.int(26, 32) : r.int(16, 22);

    if (weekday === 1 || weekday === 4)
      await this.receiveStock(day, this.at(day, 10, 30));
    await this.attendance(day, r);

    let refundsToday = r.next() < 0.25 ? 1 : 0;
    for (let n = 1; n <= count; n++) {
      const lunch = n <= Math.round(count * 0.4);
      const minute = lunch
        ? r.int(12 * 60 + 15, 14 * 60 + 45)
        : r.int(19 * 60, 21 * 60 + 45);
      const createdAt = this.at(day, Math.floor(minute / 60), minute % 60);
      const takeaway = r.next() < 0.28;
      const cancel = !takeaway && r.next() < 0.04;
      const payLater = !takeaway && !cancel && r.next() < 0.015;
      const guests = takeaway ? 1 : r.int(2, 6);
      const table = takeaway
        ? null
        : r.pick(
            this.tableIds.filter((t) => t.capacity >= guests).length
              ? this.tableIds.filter((t) => t.capacity >= guests)
              : this.tableIds,
          );
      const lines = new Map<
        string,
        { menuItemId: string; quantity: number; modifierIds: string[] }
      >();
      const nLines = takeaway
        ? r.int(1, 4)
        : Math.min(8, r.int(2, 3) + Math.floor(guests / 2));
      for (let i = 0; i < nLines; i++) {
        const it = r.weighted(ITEMS);
        const ref = this.items.get(it.name)!;
        const prev = lines.get(it.name);
        if (prev) prev.quantity += 1;
        else
          lines.set(it.name, {
            menuItemId: ref.id,
            quantity:
              it.category === 'Breads' ? r.int(2, Math.max(2, guests)) : 1,
            modifierIds:
              ref.modifierIds.length && r.next() < 0.12
                ? [r.pick(ref.modifierIds)]
                : [],
          });
      }
      const customerId = r.next() < 0.35 ? r.pick(this.customerIds) : undefined;
      const prep =
        Math.max(
          ...[...lines.keys()].map(
            (k) => ITEMS.find((i) => i.name === k)!.prep,
          ),
        ) + r.int(2, 8);

      const realStart = new Date();
      const order = await this.orders.createOrder(
        this.branchId,
        takeaway ? this.staff.CASHIER : this.staff.WAITER,
        {
          type: takeaway ? 'TAKEAWAY' : 'DINE_IN',
          ...(table ? { tableId: table.id, guestCount: guests } : {}),
          ...(customerId ? { customerId } : {}),
          notes: DEMO_MARK,
          items: [...lines.values()],
        },
        { clientRequestId: `${DEMO_ORDER_PREFIX}${day}:${n}` },
      );
      const { kots } = await this.cookTickets(order.id, prep, !cancel);
      const realCheckout = new Date();
      const duration = takeaway ? prep + r.int(3, 10) : prep + r.int(30, 65);
      const billedAt = new Date(createdAt.getTime() + duration * 60_000);

      if (cancel) {
        await this.orders.cancelOrder(
          this.branchId,
          order.id,
          this.staff.RESTAURANT_MANAGER,
          r.pick([
            'Guest left before the food was served',
            'Ordered at the wrong table',
            'Guest changed their mind',
          ]),
          { confirmStarted: true },
        );
        this.bump('cancelled orders');
      } else {
        const discount = customerId && r.next() < 0.3 ? 10 : 0;
        const bill = await this.orders.previewBill(
          this.branchId,
          order.id,
          discount ? { discountPercent: discount } : {},
        );
        const due = (bill as { balanceDue: number }).balanceDue;
        const roll = r.next();
        const method = roll < 0.45 ? 'UPI' : roll < 0.75 ? 'CARD' : 'CASH';
        const split = !takeaway && due > 1500 && r.next() < 0.1;
        const payments = payLater
          ? [
              {
                method: 'UPI' as const,
                amount: Math.round(due * 0.5),
                reference: 'DEMO-UPI',
              },
            ]
          : split
            ? [
                {
                  method: 'CASH' as const,
                  amount: Math.round(due / 2),
                  tendered: Math.ceil(due / 2 / 100) * 100,
                },
                {
                  method: 'UPI' as const,
                  amount: Math.round((due - Math.round(due / 2)) * 100) / 100,
                  reference: 'DEMO-UPI',
                },
              ]
            : [
                method === 'CASH'
                  ? {
                      method: 'CASH' as const,
                      amount: due,
                      tendered: Math.ceil(due / 100) * 100,
                    }
                  : { method, amount: due, reference: `DEMO-${method}` },
              ];
        await this.orders.checkout(
          this.branchId,
          order.id,
          this.staff.CASHIER,
          {
            payments,
            ...(discount
              ? { discountPercent: discount, discountReason: 'Regular guest' }
              : {}),
            ...(payLater ? { allowPartial: true } : {}),
          } as Parameters<OrdersService['checkout']>[3],
        );
        this.bump(payLater ? 'part-paid bills' : 'paid bills');
        if (refundsToday && lunch && !payLater && due > 600) {
          refundsToday = 0;
          await this.orders.refund(
            this.branchId,
            order.id,
            this.staff.RESTAURANT_MANAGER,
            {
              amount: Math.round(due * 0.15),
              reason: r.pick([
                'Dish served cold, partial refund',
                'Wrong item served, refunded that item',
                'Long wait, goodwill refund',
              ]),
              method: payments[0].method,
            } as Parameters<OrdersService['refund']>[3],
            undefined,
            undefined,
            { approvedById: null },
          );
          this.bump('refunds');
        }
      }
      await this.moveOrder(
        order.id,
        realStart,
        realCheckout,
        createdAt,
        billedAt,
        day,
      );
      await this.retimeTickets(kots, createdAt, prep);
      await this.prisma.refund.updateMany({
        where: { orderId: order.id },
        data: { createdAt: new Date(billedAt.getTime() + 20 * 60_000) },
      });
      if (!takeaway && table)
        await this.prisma.table.update({
          where: { id: table.id },
          data: { status: 'AVAILABLE', statusSince: new Date() },
        });
      this.bump('orders');
    }

    // Till: opened before lunch, counted at closing and approved by the Manager.
    // Written here rather than through the till screens so each count carries its own day's times
    // (counts are permanent once written). Figures come from the same calculation the till uses.
    const open = this.at(day, 11, 0);
    const close = this.at(day, 23, 30);
    const decidedAt = new Date(close.getTime() + 15 * 60_000);
    const sh = await this.prisma.cashierShift.create({
      data: {
        branchId: this.branchId,
        cashierId: cashier.id,
        openingFloat: 3000,
        status: 'SUBMITTED',
        openedAt: open,
        closedAt: close,
        createdAt: open,
      },
    });
    const f = await this.shifts.figures(sh, close);
    const short = r.next() < 0.15 ? 50 : 0;
    const counted = Math.round((f.expectedCash - short) * 100) / 100;
    const sub = await this.prisma.cashierShiftSubmission.create({
      data: {
        shiftId: sh.id,
        attempt: 1,
        cashSales: f.cashSales,
        cashRefunds: f.cashRefunds,
        cashExpenses: f.cashExpenses,
        pendingExpenses: f.pendingExpenses,
        summary: f.summary,
        expectedCash: f.expectedCash,
        countedCash: counted,
        variance: -short,
        note: short ? 'Fifty short, recounted twice' : null,
        submittedById: cashier.id,
        submittedAt: close,
      },
    });
    await this.prisma.$transaction([
      this.prisma.cashierShiftSubmission.update({
        where: { id: sub.id },
        data: {
          status: 'APPROVED',
          decidedById: manager.id,
          decidedAt,
          decisionReason: short
            ? 'Small difference accepted after recount'
            : null,
        },
      }),
      this.prisma.cashierShift.update({
        where: { id: sh.id },
        data: { status: 'APPROVED' },
      }),
    ]);
    await this.audit.record({
      userId: manager.id,
      action: 'cashier_shift.approved',
      entity: 'CashierShift',
      entityId: sh.id,
      metadata: {
        cashierId: cashier.id,
        day,
        expectedCash: f.expectedCash,
        countedCash: counted,
        variance: -short,
        source: 'demo-seed',
      },
    });
    this.bump('till shifts');

    // Expenses and waste: one or two a day.
    const e = r.pick(EXPENSES);
    await this.prisma.expense.create({
      data: {
        branchId: this.branchId,
        spentOn: zonedDayStart(day, this.tz),
        category: e.category,
        amount: r.int(e.amount[0], e.amount[1]),
        note: `${e.note} (${DEMO_MARK})`,
        status: 'APPROVED',
        decidedById: this.staff.RESTAURANT_MANAGER,
        decidedAt: this.at(day, 16, 0),
        createdById: this.staff.RESTAURANT_MANAGER,
        createdAt: this.at(day, 16, 0),
      },
    });
    this.bump('expenses');
    if (r.next() < 0.4) {
      const w = r.pick(WASTE);
      const before = new Date();
      await this.waste.logWaste(this.branchId, this.staff.CHEF, {
        ingredientId: this.ingredientIds.get(w.ingredient)!,
        quantity: w.qty,
        reason: w.reason,
        notes: `${w.note} (${DEMO_MARK})`,
      });
      const when = this.at(day, 22, 30);
      await this.prisma.$transaction([
        this.prisma.wasteLog.updateMany({
          where: { branchId: this.branchId, createdAt: { gte: before } },
          data: { createdAt: when },
        }),
        this.prisma.stockMovement.updateMany({
          where: {
            branchId: this.branchId,
            type: 'WASTE',
            createdAt: { gte: before },
          },
          data: { createdAt: when },
        }),
      ]);
      this.bump('waste entries');
    }
  }

  private async attendance(day: string, r: ReturnType<typeof rng>) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    for (const [i, s] of DEMO_STAFF.entries()) {
      const userId = this.staff[s.role];
      if (!userId) continue;
      if (
        (weekday + i) % 7 === 2 &&
        s.role !== 'CASHIER' &&
        s.role !== 'WAITER' &&
        s.role !== 'CHEF'
      )
        continue; // weekly off
      const inAt = this.at(day, 10, r.int(25, 55));
      await this.prisma.attendance.create({
        data: {
          branchId: this.branchId,
          userId,
          clockInAt: inAt,
          clockOutAt: this.at(day, 23, r.int(15, 50)),
          breakMinutes: r.pick([30, 45, 60]),
          note: DEMO_MARK,
        },
      });
      this.bump('attendance shifts');
    }
  }

  /** A few orders in progress right now, so the Waiter, Chef and Kitchen screens have work on them. */
  private async seedLive() {
    const day = this.today();
    if (
      await this.prisma.order.count({
        where: {
          branchId: this.branchId,
          clientRequestId: { startsWith: `${DEMO_ORDER_PREFIX}live:${day}:` },
        },
      })
    )
      return;
    const plans: {
      table: number;
      items: [string, number][];
      kitchen: 'NEW' | 'COOKING' | 'READY';
    }[] = [
      {
        table: 2,
        items: [
          ['Butter Chicken', 1],
          ['Dal Makhani', 1],
          ['Butter Naan', 4],
          ['Jeera Rice', 1],
        ],
        kitchen: 'COOKING',
      },
      {
        table: 4,
        items: [
          ['Paneer Tikka', 1],
          ['Murgh Tikka', 1],
          ['Fresh Lime Soda', 2],
        ],
        kitchen: 'NEW',
      },
      {
        table: 6,
        items: [
          ['Chicken Dum Biryani', 2],
          ['Masala Chai', 2],
        ],
        kitchen: 'READY',
      },
    ];
    for (const [i, p] of plans.entries()) {
      const table = this.tableIds[p.table];
      const order = await this.orders.createOrder(
        this.branchId,
        this.staff.WAITER,
        {
          type: 'DINE_IN',
          tableId: table.id,
          guestCount: Math.min(table.capacity, 4),
          notes: DEMO_MARK,
          items: p.items.map(([name, quantity]) => ({
            menuItemId: this.items.get(name)!.id,
            quantity,
            modifierIds: [],
          })),
        },
        { clientRequestId: `${DEMO_ORDER_PREFIX}live:${day}:${i + 1}` },
      );
      const kots = await this.prisma.kot.findMany({
        where: { orderId: order.id },
        select: { id: true },
      });
      const steps =
        p.kitchen === 'NEW'
          ? []
          : p.kitchen === 'COOKING'
            ? ['ACCEPTED', 'PREPARING']
            : ['ACCEPTED', 'PREPARING', 'READY'];
      for (const k of kots)
        for (const s of steps)
          await this.orders.updateKotStatus(
            this.branchId,
            k.id,
            s,
            this.staff.CHEF,
          );
      this.bump('live orders');
    }
  }

  // ---------------------------------------------------------------- reservations
  private async seedReservations() {
    if (
      await this.prisma.reservation.count({
        where: {
          branchId: this.branchId,
          specialRequests: { contains: DEMO_MARK },
        },
      })
    )
      return;
    const r = rng(42);
    const rows: Prisma.ReservationCreateManyInput[] = [];
    for (let off = -HISTORY_DAYS; off <= 7; off++) {
      if (off === 0) continue;
      const day = this.day(off);
      for (let k = 0; k < (off < 0 ? r.int(1, 3) : r.int(1, 2)); k++) {
        const c = r.pick(CUSTOMERS);
        const guests = r.int(2, 8);
        const t = r.pick(
          this.tableIds.filter((x) => x.capacity >= guests).length
            ? this.tableIds.filter((x) => x.capacity >= guests)
            : this.tableIds,
        );
        const roll = r.next();
        const reservedAt = this.at(
          day,
          r.pick([13, 20, 20, 21]),
          r.pick([0, 30]),
        );
        // The app would refuse a second booking this close on the same table (90 minutes plus the hour's gap).
        if (
          rows.some(
            (x) =>
              x.tableId === t.id &&
              Math.abs(
                (x.reservedAt as Date).getTime() - reservedAt.getTime(),
              ) <
                150 * 60_000,
          )
        )
          continue;
        rows.push({
          branchId: this.branchId,
          customerName: c.name,
          phone: normalisePhone(c.phone),
          email: c.email,
          guestCount: guests,
          reservedAt,
          tableId: t.id,
          specialRequests: `${r.pick(['Birthday dinner', 'Window table if possible', 'High chair needed', 'Anniversary', 'No special requests'])} (${DEMO_MARK})`,
          status:
            off > 0
              ? roll < 0.6
                ? 'CONFIRMED'
                : 'RESERVED'
              : roll < 0.8
                ? 'COMPLETED'
                : roll < 0.9
                  ? 'NO_SHOW'
                  : 'CANCELLED',
          channel: r.next() < 0.5 ? 'ONLINE' : 'STAFF',
          createdAt: this.at(this.day(Math.min(off, 0) - 2), 18, 0),
        });
      }
    }
    await this.prisma.reservation.createMany({ data: rows });
    this.bump('reservations', rows.length);
  }
}

main().catch((e: unknown) => {
  process.stderr.write(
    `[demo-seed] Failed: ${e instanceof Error ? (process.env.DEMO_SEED_DEBUG ? e.stack : e.message) : String(e)}\n`,
  );
  process.exit(1);
});
