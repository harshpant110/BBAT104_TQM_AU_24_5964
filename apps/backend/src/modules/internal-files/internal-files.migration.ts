import { existsSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { uploadsDir } from '../../common/upload/image-upload.config';
import {
  INTERNAL_FILE_PREFIX,
  privateUploadsDir,
} from '../../common/upload/image-processing';
import { PrismaService } from '../../prisma/prisma.service';

const LEGACY = /^\/api\/uploads\/([A-Za-z0-9._-]+)$/;
const UUID_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpe?g|png|gif)$/;

/**
 * One-time, idempotent move of waste photos stored before RestroFlow split
 * public and internal files: each file referenced by a waste entry from the
 * public uploads path is moved into the private folder and the entry is
 * pointed at its internal URL. Runs at start-up; does nothing once done.
 * If another (public) record still uses the same file, it is copied rather
 * than moved so that record keeps working.
 */
@Injectable()
export class InternalFilesMigration implements OnApplicationBootstrap {
  private readonly logger = new Logger(InternalFilesMigration.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    try {
      const moved = await this.run();
      if (moved > 0)
        this.logger.log(`Moved ${moved} waste photo(s) to internal storage`);
    } catch (e) {
      this.logger.error(`Internal file migration failed: ${String(e)}`);
    }
  }

  async run(): Promise<number> {
    const entries = await this.prisma.wasteEntry.findMany({
      where: { photoUrl: { startsWith: '/api/uploads/' } },
      select: { id: true, photoUrl: true },
    });
    let moved = 0;
    for (const e of entries) {
      const m = LEGACY.exec(e.photoUrl ?? '');
      if (!m) continue;
      const name = basename(m[1]);
      const src = join(uploadsDir(), name);
      // Legacy names are random UUIDs; anything else becomes unreadable
      // rather than public (the entry keeps its history, without the photo link).
      const target = UUID_NAME.test(name) ? name : null;
      if (target && existsSync(src)) {
        const dest = join(privateUploadsDir(), target);
        const stillPublic = await this.usedPublicly(e.photoUrl!);
        if (stillPublic) copyFileSync(src, dest);
        else {
          try {
            renameSync(src, dest);
          } catch {
            copyFileSync(src, dest);
            unlinkSync(src);
          }
        }
      }
      await this.prisma.wasteEntry.updateMany({
        where: { photoUrl: e.photoUrl },
        data: { photoUrl: target ? INTERNAL_FILE_PREFIX + target : null },
      });
      moved++;
    }
    return moved;
  }

  private async usedPublicly(url: string) {
    const [a, b, c, d, f] = await Promise.all([
      this.prisma.restaurant.count({ where: { logoUrl: url } }),
      this.prisma.restaurantProfile.count({ where: { heroImageUrl: url } }),
      this.prisma.restaurantPhoto.count({ where: { url } }),
      this.prisma.menuItem.count({ where: { imageUrl: url } }),
      this.prisma.displayAd.count({ where: { url } }),
    ]);
    return a + b + c + d + f > 0;
  }
}
