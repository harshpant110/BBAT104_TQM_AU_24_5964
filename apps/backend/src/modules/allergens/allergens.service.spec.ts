/* eslint-disable @typescript-eslint/no-unsafe-assignment -- jest matchers are typed any */
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AllergensService } from './allergens.service';
import {
  createAllergenResolver,
  type AllergenGraph,
} from './allergen-resolver';

function setup() {
  const tx = {
    allergenConfig: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(),
    },
    allergenSubject: { findFirst: jest.fn(), create: jest.fn() },
    allergenRevision: { create: jest.fn() },
    allergenReview: { create: jest.fn() },
    supplier: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const prisma = {
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const audit = { record: jest.fn() };
  const loader = { load: jest.fn() };
  const service = new AllergensService(
    prisma as never,
    audit as never,
    loader as never,
  );
  const graph: AllergenGraph = {
    enabled: true,
    catalogVersion: 'v1',
    catalog: [{ code: 'milk', name: 'Milk' }],
    nodes: {
      'ingredient:one': {
        key: 'ingredient:one',
        name: 'One',
        active: true,
        identity: {},
        dependencies: [],
        legacy: [],
        observedSupplierIds: [],
        unknownProvenance: false,
        revisions: [],
        reviews: [],
      },
    },
  };
  loader.load.mockResolvedValue(graph);
  return { service, tx, audit, loader, graph };
}
const actor = { id: 'reviewer', name: 'Reviewer', restaurantId: 'restaurant' };
const draft = {
  expectedHeads: [],
  sourceScope: 'All current suppliers',
  sources: [
    {
      supplierId: 'other-branch',
      reference: 'Sheet',
      evidenceDate: '2026-12-01',
      results: { milk: 'PRESENT' as const },
    },
  ],
};

describe('allergen evidence service', () => {
  it('rejects a subject outside the requested branch', async () => {
    const { service, tx } = setup();
    await expect(
      service.saveRevision('branch', 'ingredient', 'foreign', draft, actor),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.allergenRevision.create).not.toHaveBeenCalled();
  });
  it('rejects suppliers outside the requested branch', async () => {
    const { service, tx } = setup();
    await expect(
      service.saveRevision('branch', 'ingredient', 'one', draft, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.allergenRevision.create).not.toHaveBeenCalled();
  });
  it('rejects a review when the composition changed after it was inspected', async () => {
    const { service, tx } = setup();
    await expect(
      service.review(
        'branch',
        'ingredient',
        'one',
        {
          revisionId: 'revision',
          fingerprint: '0'.repeat(64),
          expectedReviewHeads: [],
          coverageConfirmed: true,
          nextReviewAt: null,
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.allergenReview.create).not.toHaveBeenCalled();
  });
  it('rejects a stale settings update instead of silently overwriting the catalog', async () => {
    const { service, tx } = setup();
    await expect(
      service.saveSettings(
        'branch',
        {
          enabled: true,
          expectedVersion: 'old',
          reference: 'Local list',
          catalog: [{ code: 'milk', name: 'Milk' }],
        },
        actor,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.allergenConfig.upsert).not.toHaveBeenCalled();
  });
  it('performs the required audit write in the same transaction and propagates its failure', async () => {
    const { service, tx, audit } = setup();
    tx.allergenConfig.upsert.mockResolvedValue({ version: 'new' });
    audit.record.mockRejectedValue(new Error('audit unavailable'));
    await expect(
      service.saveSettings(
        'branch',
        {
          enabled: true,
          expectedVersion: null,
          reference: 'Local list',
          catalog: [{ code: 'milk', name: 'Milk' }],
        },
        actor,
      ),
    ).rejects.toThrow('audit unavailable');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'allergens.settings' }),
      tx,
    );
  });
  it('records an append-only review with reviewer identity and audit entry without altering declarations', async () => {
    const { service, tx, audit, loader, graph } = setup();
    graph.catalog = [
      { code: 'milk', name: 'Milk' },
      { code: 'gluten', name: 'Gluten' },
    ];
    graph.nodes['ingredient:one'].revisions = [
      {
        id: 'rev-1',
        parentIds: [],
        sourceScope: 'Initial declaration; cross-contamination unverified',
        sources: [
          {
            supplierId: null,
            reference: 'Recipe review',
            evidenceDate: '2026-12-21',
            validUntil: null,
            results: { milk: 'PRESENT', gluten: 'UNKNOWN' },
          },
        ],
      },
    ];
    loader.load.mockResolvedValue(graph);
    const resolved = createAllergenResolver(graph)('ingredient:one');
    tx.allergenReview.create.mockResolvedValue({
      id: 'review-1',
      revisionId: 'rev-1',
      reviewedById: 'mgr-1',
      reviewedByName: 'Ananya Rao',
      coverageConfirmed: true,
    });
    const manager = {
      id: 'mgr-1',
      name: 'Ananya Rao',
      restaurantId: 'restaurant',
    };
    const result = await service.review(
      'branch',
      'ingredient',
      'one',
      {
        revisionId: 'rev-1',
        fingerprint: resolved.fingerprint,
        expectedReviewHeads: [],
        coverageConfirmed: true,
        nextReviewAt: null,
      },
      manager,
    );
    expect(result.reviewedById).toBe('mgr-1');
    expect(tx.allergenRevision.create).not.toHaveBeenCalled();
    expect(tx.allergenReview.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        revisionId: 'rev-1',
        fingerprint: resolved.fingerprint,
        coverageConfirmed: true,
        outcome: 'REVIEWED_VERIFICATION_REQUIRED',
        reviewedById: 'mgr-1',
        reviewedByName: 'Ananya Rao',
      }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'mgr-1',
        action: 'allergens.review',
        entity: 'AllergenReview',
        entityId: 'review-1',
        metadata: expect.objectContaining({
          outcome: 'REVIEWED_VERIFICATION_REQUIRED',
        }),
      }),
      tx,
    );
  });
  it('records REVIEWED when all catalog allergens and warnings are complete', async () => {
    const { service, tx, audit, loader, graph } = setup();
    graph.nodes['ingredient:one'].revisions = [
      {
        id: 'rev-complete',
        parentIds: [],
        sourceScope:
          'Full supplier specification covering all listed allergens',
        sources: [
          {
            supplierId: null,
            reference: 'Verified spec sheet',
            evidenceDate: '2026-12-21',
            validUntil: null,
            results: { milk: 'DECLARED_ABSENT' },
          },
        ],
      },
    ];
    loader.load.mockResolvedValue(graph);
    const resolved = createAllergenResolver(graph)('ingredient:one');
    tx.allergenReview.create.mockResolvedValue({
      id: 'review-2',
      revisionId: 'rev-complete',
      outcome: 'REVIEWED',
      reviewedById: 'mgr-1',
      reviewedByName: 'Ananya Rao',
      coverageConfirmed: true,
    });
    await service.review(
      'branch',
      'ingredient',
      'one',
      {
        revisionId: 'rev-complete',
        fingerprint: resolved.fingerprint,
        expectedReviewHeads: [],
        coverageConfirmed: true,
        nextReviewAt: null,
      },
      { id: 'mgr-1', name: 'Ananya Rao', restaurantId: 'restaurant' },
    );
    expect(tx.allergenReview.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ outcome: 'REVIEWED' }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ outcome: 'REVIEWED' }),
      }),
      tx,
    );
  });
});
