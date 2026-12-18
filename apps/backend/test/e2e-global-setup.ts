// e2e only: suites written before RestroFlow phase 9 take cash without opening a till shift.
// Turn the till-shift rule off for the seeded restaurants; restroflow-shift.e2e-spec turns it
// back on for the tests of the rule itself. Production keeps the default (on).
import { PrismaClient } from '@prisma/client';

export default async function globalSetup() {
  if (!process.env.DATABASE_URL) return;
  const prisma = new PrismaClient();
  try {
    await prisma.restaurant.updateMany({
      data: { requireTillShiftForCash: false },
    });
  } catch {
    // An empty or unmigrated database (first-run suite): nothing to relax.
  } finally {
    await prisma.$disconnect();
  }
}
