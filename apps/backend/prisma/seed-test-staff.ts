// Creates RestroFlow test staff (manager, cashier, two waiters, kitchen) on the
// restaurant that already exists. Development and QA only.
//
//   pnpm --filter @nodedr-restaurant/backend seed:test-staff
//   TEST_STAFF_PASSWORD='...' pnpm --filter @nodedr-restaurant/backend seed:test-staff
//   docker compose exec backend npx ts-node prisma/seed-test-staff.ts
//
// Env: TEST_STAFF_PASSWORD (optional, 8+ chars; generated and printed when unset),
//      TEST_STAFF_RESET=true (reset passwords of accounts that already exist),
//      ALLOW_TEST_STAFF_SEED=true (needed when NODE_ENV=production).
import { PrismaClient } from '@prisma/client';
import { seedTestStaff } from './test-staff';

const prisma = new PrismaClient();

async function main() {
  const result = await seedTestStaff(prisma, {
    password: process.env.TEST_STAFF_PASSWORD || undefined,
    allowProduction: process.env.ALLOW_TEST_STAFF_SEED === 'true',
    resetExisting: process.env.TEST_STAFF_RESET === 'true',
  });
  console.log('RestroFlow test staff:');
  for (const s of result.staff) {
    console.log(
      `  ${s.key.padEnd(8)} ${s.email.padEnd(26)} ${s.roleName.padEnd(19)} ${s.created ? 'created' : 'already existed'}`,
    );
  }
  const anyNewPassword =
    result.staff.some((s) => s.created) ||
    process.env.TEST_STAFF_RESET === 'true';
  if (result.passwordGenerated && anyNewPassword) {
    console.log(`Password for new or reset accounts: ${result.password}`);
  } else if (!anyNewPassword) {
    console.log(
      'No passwords changed (set TEST_STAFF_RESET=true to reset them).',
    );
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
