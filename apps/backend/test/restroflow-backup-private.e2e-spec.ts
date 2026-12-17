// RestroFlow phase 3 verification: a backup carries the private (internal)
// uploads folder, and restoring it brings those files back, still private.
// Uses the real BackupService (pg_dump, tar, pg_restore) with an in-memory
// S3 bucket standing in for the storage provider.
//   RESTROFLOW_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand backup-private
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'crypto';
import type { SessionUser } from '@nodedr-restaurant/types';
import { AppModule } from './../src/app.module';
import { BackupService } from './../src/backup/backup.service';
import { uploadsDir } from './../src/common/upload/image-upload.config';
import { privateUploadsDir } from './../src/common/upload/image-processing';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.RESTROFLOW_E2E ? describe : describe.skip;

run('RestroFlow backups keep private uploads (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let backups: BackupService;
  const bucket = new Map<string, Buffer>();
  // Other suites (backup-schedule) need these tables empty; put them back the way we found them.
  let backupTablesWereEmpty = false;
  const saved: Record<string, string | undefined> = {};
  const ENV = {
    S3_BACKUP_ENDPOINT: 'https://s3.invalid',
    S3_BACKUP_BUCKET: 'restroflow-test',
    S3_BACKUP_ACCESS_KEY_ID: 'test',
    S3_BACKUP_SECRET_ACCESS_KEY: 'test',
  };

  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    backups = app.get(BackupService);
    const counts = await Promise.all([
      prisma.backup.count(),
      prisma.backupConfig.count(),
      prisma.backupScheduleState.count(),
    ]);
    backupTablesWereEmpty = counts.every((n) => n === 0);
    // In-memory bucket: Put stores the bytes, Get returns them.
    const fake = {
      send: (cmd: {
        constructor: { name: string };
        input: { Key: string; Body?: unknown };
      }) => {
        const name = cmd.constructor.name;
        if (name === 'PutObjectCommand') {
          const body = cmd.input.Body;
          bucket.set(
            cmd.input.Key,
            Buffer.isBuffer(body) ? body : Buffer.from(body as Uint8Array),
          );
          return Promise.resolve({});
        }
        if (name === 'GetObjectCommand') {
          const buf = bucket.get(cmd.input.Key);
          if (!buf) return Promise.reject(new Error('NoSuchKey'));
          return Promise.resolve({
            Body: Readable.from([buf]),
            ContentLength: buf.length,
          });
        }
        return Promise.resolve({});
      },
    };
    jest
      .spyOn(backups as unknown as { s3Client: () => unknown }, 's3Client')
      .mockReturnValue(fake);
  });

  afterAll(async () => {
    if (prisma && backupTablesWereEmpty) {
      await prisma.backup.deleteMany();
      await prisma.backupConfig.deleteMany();
      await prisma.backupScheduleState.deleteMany();
    }
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app?.close();
  });

  it('backs up and restores the private folder alongside public uploads', async () => {
    const owner = await prisma.user.findFirstOrThrow({
      where: { role: { name: 'OWNER' }, isActive: true },
      orderBy: { createdAt: 'asc' },
      include: { role: true },
    });
    const user = {
      id: owner.id,
      restaurantId: owner.restaurantId,
      roleName: 'OWNER',
      name: owner.name,
      permissions: ['backup.manage'],
    } as unknown as SessionUser;

    mkdirSync(uploadsDir(), { recursive: true });
    const privateName = `${randomUUID()}.webp`;
    const publicName = `${randomUUID()}.webp`;
    const privatePath = join(privateUploadsDir(), privateName);
    const publicPath = join(uploadsDir(), publicName);
    writeFileSync(privatePath, 'private-evidence');
    writeFileSync(publicPath, 'public-picture');
    try {
      const result = (await backups.triggerManual(user)) as unknown as {
        id?: string;
        status?: string;
      };
      const record = await prisma.backup.findFirstOrThrow({
        where: { status: 'VERIFIED' },
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toBeDefined();
      // The archive in the bucket holds the private folder.
      const archive = bucket.get(record.s3KeyUploads!)!;
      const tmp = join('/tmp', `rf-archive-${randomUUID()}.tar.gz`);
      writeFileSync(tmp, archive);
      const listing = execFileSync('tar', ['-tzf', tmp]).toString();
      rmSync(tmp, { force: true });
      expect(listing).toContain(`.private/${privateName}`);
      expect(listing).toContain(publicName);

      // Lose both files, then restore.
      rmSync(privatePath);
      rmSync(publicPath);
      await backups.restore(user, record.id, { confirm: 'RESTORE' } as never);
      expect(readFileSync(join(privateUploadsDir(), privateName), 'utf8')).toBe(
        'private-evidence',
      );
      expect(readFileSync(join(uploadsDir(), publicName), 'utf8')).toBe(
        'public-picture',
      );
      // Still inside the dot folder the public file server refuses.
      expect(existsSync(join(uploadsDir(), privateName))).toBe(false);
    } finally {
      rmSync(join(privateUploadsDir(), privateName), { force: true });
      rmSync(join(uploadsDir(), publicName), { force: true });
    }
  });
});
