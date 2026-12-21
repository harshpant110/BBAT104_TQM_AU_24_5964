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
 * - A subject is done only when its current review is demo-covered AND recorded as
 *   REVIEWED. Others get a new review (history is append-only, nothing is edited); one
 *   that a new review still could not move to REVIEWED is skipped and its reasons are
 *   printed, so a re-run records nothing.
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
import { planDemoReviews } from './demo-allergen-review-plan';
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
    // Each pass reviews subjects whose components are done (demo-covered and REVIEWED).
    for (let pass = 0; pass < 100; pass++) {
      const graph = await prisma.$transaction((tx) =>
        loader.load(branchId, tx),
      );
      const { ready, waiting, blocked } = planDemoReviews(graph);
      const name = (key: string) => graph.nodes[key]?.name ?? key;
      if (!ready.length || !confirm) {
        for (const b of blocked)
          log(
            `Not reviewed again, a new review would still need verification: ${name(b.key)} (${b.reasons.join('; ')})`,
          );
        if (waiting.length)
          log(
            `${waiting.length} subject(s) wait on a component that is not done: ${waiting.map(name).join(', ')}`,
          );
        if (!confirm)
          log(
            `Dry run: ${ready.length} subject(s) ready in the first pass (their dishes follow in later passes); nothing recorded. Re-run with --confirm.`,
          );
        break;
      }
      for (const step of ready) {
        const [kind, id] = step.key.split(':') as [AllergenSubjectKind, string];
        const review = await allergens.review(
          branchId,
          kind,
          id,
          {
            revisionId: step.revisionId,
            expectedReviewHeads: step.expectedReviewHeads,
            fingerprint: step.fingerprint,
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
        reviewed.push({ key: step.key, outcome: review.outcome });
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
    if (confirm)
      log(
        `Recorded ${reviewed.length} demo review(s)${reviewed.length ? '' : ' (nothing to correct)'}.`,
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
