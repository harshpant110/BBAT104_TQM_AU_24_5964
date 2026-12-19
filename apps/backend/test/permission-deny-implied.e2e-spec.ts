/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// DENY overrides through real authenticated requests: a DENY must beat a
// permission that is only implied (menu.manage -> menu.view), take effect on an
// already-open session, stay inert once expired, never leak into role listings,
// and the privilege ceiling must stop a limited manager editing a stronger
// account. Opt-in:
//   OVERRIDES_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand permission-deny-implied
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { createLegacyCustomRole, createStaff } from './restroflow-fixtures';

const run = process.env.OVERRIDES_E2E ? describe : describe.skip;
const BRANCH = 'demo-branch';
const q = `?branchId=${BRANCH}`;
const tag = randomUUID().slice(0, 6);

type Agent = ReturnType<typeof request.agent>;

run('DENY overrides, implied permissions and the ceiling (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: Agent;
  const roleId: Record<string, string> = {};

  const login = async (email: string) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password: 'Password123!' })
      .expect(201);
    return a;
  };
  const makeUser = async (role: string, label: string) => {
    const email = `${label}-${tag}@demo.local`;
    const res = await createStaff(app, owner, {
      name: `${label} ${tag}`,
      email,
      password: 'Password123!',
      roleId: roleId[role],
      branchIds: [BRANCH],
    });
    return { id: res.body.id, agent: await login(email) };
  };
  const setOverrides = (targetId: string, overrides: object[], as = owner) =>
    as
      .put(`/api/v1/users/${targetId}/permission-overrides`)
      .send({ overrides });
  const deny = (key: string) => ({ permissionKey: key, effect: 'DENY' });
  const viewMenu = (a: Agent) => a.get(`/api/v1/menu/categories${q}`);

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
    owner = await login('owner@demo.local');
    const roles = (await owner.get('/api/v1/roles').expect(200)).body as {
      id: string;
      name: string;
    }[];
    for (const r of roles) roleId[r.name] = r.id;
    // The OrderRestro Chef grants (kitchen plus menu.manage, which implies
    // menu.view), as an account from before the upgrade could still hold.
    roleId.LEGACY_CHEF = (
      await createLegacyCustomRole(app, BRANCH, {
        name: `LEGACY_CHEF_${tag}`.toUpperCase(),
        label: 'Legacy chef',
        permissionKeys: ['kds.manage', 'menu.manage'],
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('a DENY on menu.view beats the menu.view implied by menu.manage, on the open session', async () => {
    const chef = await makeUser('LEGACY_CHEF', 'chef-deny');
    await viewMenu(chef.agent).expect(200);
    await setOverrides(chef.id, [deny('menu.view')]).expect(200);
    await viewMenu(chef.agent).expect(403);
    // Unrelated privileges are untouched.
    await chef.agent.get(`/api/v1/kds/tickets${q}`).expect(200);
  });

  it('does not expose the internal marker to the user or in role listings', async () => {
    const chef = await makeUser('LEGACY_CHEF', 'chef-leak');
    await setOverrides(chef.id, [deny('menu.view')]).expect(200);
    const me = await chef.agent.get('/api/v1/auth/me').expect(200);
    const perms: string[] = me.body.user.permissions;
    expect(perms).not.toContain('menu.view');
    const roles = await owner.get('/api/v1/roles').expect(200);
    expect(JSON.stringify(roles.body)).not.toContain('"!');
  });

  it('removing the DENY restores access and an expired DENY is inert', async () => {
    const chef = await makeUser('LEGACY_CHEF', 'chef-expire');
    await setOverrides(chef.id, [deny('menu.view')]).expect(200);
    await viewMenu(chef.agent).expect(403);
    await setOverrides(chef.id, []).expect(200);
    await viewMenu(chef.agent).expect(200);

    const perm = await prisma.permission.findFirstOrThrow({
      where: { key: 'menu.view' },
    });
    await prisma.userPermissionOverride.create({
      data: {
        userId: chef.id,
        permissionId: perm.id,
        effect: 'DENY',
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    await viewMenu(chef.agent).expect(200);
  });

  it('a limited staff manager cannot edit the overrides of a stronger account', async () => {
    // RestroFlow refuses such a role through the API (roles.manage is
    // Owner-only; users.manage only on the Owner and Manager roles)...
    await owner
      .post('/api/v1/roles')
      .send({
        name: `LIMITED_${tag}`.toUpperCase(),
        label: 'Limited manager',
        permissionKeys: ['users.manage', 'roles.manage', 'tables.view'],
      })
      .expect(400);
    // ...so build it directly, as a pre-RestroFlow install could have, and
    // prove the ceiling still holds for it.
    const me = await prisma.user.findFirstOrThrow({
      where: { email: 'owner@demo.local' },
    });
    const keys = await prisma.permission.findMany({
      where: { key: { in: ['users.manage', 'roles.manage', 'tables.view'] } },
    });
    const role = await prisma.role.create({
      data: {
        restaurantId: me.restaurantId,
        name: `LIMITED_${tag}`.toUpperCase(),
        label: 'Limited manager',
        isSystem: false,
        permissions: { create: keys.map((k) => ({ permissionId: k.id })) },
      },
    });
    roleId.LIMITED = role.id;
    const manager = await makeUser('LIMITED', 'limited');
    const stronger = await makeUser('INVENTORY_MANAGER', 'stronger');

    const res = await setOverrides(
      stronger.id,
      [deny('inventory.manage')],
      manager.agent,
    );
    expect(res.status).toBe(403);
    expect(
      await prisma.userPermissionOverride.count({
        where: { userId: stronger.id },
      }),
    ).toBe(0);
  });

  it('the owner can still manage any account', async () => {
    const target = await makeUser('INVENTORY_MANAGER', 'owner-edits');
    await setOverrides(target.id, [deny('inventory.manage')]).expect(200);
  });
});
