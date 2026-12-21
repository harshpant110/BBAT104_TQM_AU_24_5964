/**
 * DEMO ONLY: records the Manager review, with demo coverage confirmation, of every
 * active allergen declaration in the Saffron Table demo restaurant (synthetic data
 * for the TQM project).
 *
 *   node dist/src/restroflow-demo/review-demo-allergens.js            # dry run
 *   node dist/src/restroflow-demo/review-demo-allergens.js --confirm  # record
 *
 * - Goes through AllergensService.review, so the server decides the outcome and the
 *   usual fingerprint and audit checks apply.
 * - Demo coverage (allergen_reviews.demoCoverage) confirms, for synthetic data only,
 *   that allergens a declaration leaves UNKNOWN were not declared. Results stay
 *   UNKNOWN (never turned into DECLARED_ABSENT); the resolver then counts the item as
 *   complete, so it reaches REVIEWED. Positive results are untouched.
 * - Never edits or creates declarations.
 * - Reviewer is the demo Manager (manager@gmail.com); the review name and every
 *   audit entry carry the demo designation. It is not a real-world inspection.
 * - Ingredients and modifiers are reviewed before the dishes that use them, because
 *   a component's new review invalidates any earlier review of the dish.
 * - Re-running reviews only items without a current demo-coverage review, so history
 *   is never duplicated.
 * See docs/RESTROFLOW_DEMO_DATA.md.
 */
import { NestFactory } from '@nestjs/core';
import {
  permissionSatisfied,
  type AllergenSubjectKind,
} from '@nodedr-restaurant/types';
import { AppModule } from '../app.module';
import { AuditService } from '../audit/audit.service';
import {
  effectivePermissions,
  sessionPermissionInclude,
} from '../auth/effective-permissions';
import { AllergenGraphService } from '../modules/allergens/allergen-graph.service';
import { AllergensService } from '../modules/allergens/allergens.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEMO_MARK, DEMO_STAFF } from './demo-data';

const log = (msg: string) => console.log(`[demo-allergen-review] ${msg}`);
const DEMO_NOTE = `${DEMO_MARK}: synthetic demo review for the college TQM project; not a real-world food-safety inspection`;

async function main() {
  const confirm = process.argv.includes('--confirm');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const prisma = app.get(PrismaService);
    const allergens = app.get(AllergensService);
    const loader = app.get(AllergenGraphService);
    const audit = app.get(AuditService);

    // Restricted to the demo install: one restaurant, seeded by seed-demo.
    const restaurants = await prisma.restaurant.findMany({
      select: { id: true, branches: { select: { id: true } } },
    });
    if (restaurants.length !== 1)
      throw new Error('Refusing: expected exactly one restaurant (the demo).');
    const restaurant = restaurants[0];
    if (
      !(await prisma.auditLog.findFirst({ where: { action: 'demo.seed_day' } }))
    )
      throw new Error(
        'Refusing: this database was not filled by the demo seed.',
      );
    const configs = await prisma.allergenConfig.findMany({
      where: {
        enabled: true,
        branchId: { in: restaurant.branches.map((b) => b.id) },
      },
    });
    if (configs.length !== 1)
      throw new Error(
        'Refusing: expected one branch with allergen declarations enabled.',
      );
    const branchId = configs[0].branchId;

    const email = DEMO_STAFF.find(
      (s) => s.role === 'RESTAURANT_MANAGER',
    )?.email;
    const manager = await prisma.user.findFirst({
      where: { email, restaurantId: restaurant.id, isActive: true },
      include: sessionPermissionInclude,
    });
    if (!manager)
      throw new Error(`Refusing: demo Manager ${email} not found or inactive.`);
    if (!permissionSatisfied(effectivePermissions(manager), 'allergens.review'))
      throw new Error(
        'Refusing: the demo Manager does not hold allergens.review.',
      );
    const actor = {
      id: manager.id,
      name: `${manager.name} (DEMO review)`,
      restaurantId: restaurant.id,
    };

    const reviewed: { key: string; outcome: string }[] = [];
    // Each pass reviews subjects whose components already hold a demo-coverage review.
    const done = (s?: { review: { demoCoverage?: boolean } | null }) =>
      s?.review?.demoCoverage === true;
    for (let pass = 0; pass < 100; pass++) {
      const [{ subjects }, graph] = await Promise.all([
        allergens.workspace(branchId),
        prisma.$transaction((tx) => loader.load(branchId, tx)),
      ]);
      const status = new Map(subjects.map((s) => [s.key, s]));
      const pending = subjects.filter(
        (s) => s.active && s.heads.length === 1 && !done(s),
      );
      const ready = pending.filter((s) =>
        graph.nodes[s.key].dependencies.every((d) => done(status.get(d.key))),
      );
      if (!ready.length) {
        if (pending.length)
          log(
            `${pending.length} pending subject(s) wait on a component that cannot be reviewed: ${pending.map((s) => s.name).join(', ')}`,
          );
        break;
      }
      if (!confirm) {
        log(
          `Dry run: ${pending.length} active declaration(s) without a demo-coverage review; nothing recorded. Re-run with --confirm.`,
        );
        return;
      }
      for (const s of ready) {
        const [kind, id] = s.key.split(':') as [AllergenSubjectKind, string];
        const review = await allergens.review(
          branchId,
          kind,
          id,
          {
            revisionId: s.heads[0],
            expectedReviewHeads: s.reviewHeads,
            fingerprint: s.fingerprint,
            coverageConfirmed: true,
            nextReviewAt: null,
          },
          actor,
          {
            coverage: true,
            source: 'review-demo-allergens',
            note: DEMO_NOTE,
          },
        );
        reviewed.push({ key: s.key, outcome: review.outcome });
      }
    }

    if (reviewed.length)
      await audit.record({
        userId: manager.id,
        action: 'demo.allergen_review_backfill',
        entity: 'Branch',
        entityId: branchId,
        metadata: {
          demo: true,
          demoCoverage: true,
          note: DEMO_NOTE,
          reviews: reviewed.length,
          outcomes: countBy(reviewed.map((r) => r.outcome)),
        },
      });

    const { subjects } = await allergens.workspace(branchId);
    const active = subjects.filter((s) => s.active);
    log(
      `Recorded ${reviewed.length} demo review(s)${reviewed.length ? '' : ' (all already demo-covered)'}.`,
    );
    log(
      `Active declarations by status: ${JSON.stringify(countBy(active.map((s) => s.reviewStatus)))}`,
    );
  } finally {
    await app.close();
  }
}

function countBy(values: string[]) {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}

main().catch((error: unknown) => {
  log(`Failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
