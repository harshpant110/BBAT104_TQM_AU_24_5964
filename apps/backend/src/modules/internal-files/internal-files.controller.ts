import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { SessionUser } from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { BranchAccessService } from '../../common/services/branch-access.service';
import {
  INTERNAL_FILE_PREFIX,
  privateUploadsDir,
} from '../../common/upload/image-processing';
import { PrismaService } from '../../prisma/prisma.service';

const NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpe?g|png|gif)$/;
const TYPES: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
};

/**
 * Internal (staff-only) files. A file is served only when
 *  1. the caller is signed in and holds the permission of the record type that owns it, and
 *  2. a record the caller may see (same restaurant, a branch they can access) points at it.
 * A file name alone, however it was learned, opens nothing. Today the only internal files are
 * waste evidence photos (owned by waste entries, readable with production.record).
 */
@ApiTags('internal-files')
@Controller('v1/internal-files')
export class InternalFilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('production.record')
  @Get(':name')
  async get(
    @CurrentUser() user: SessionUser,
    @Param('name') name: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const notFound = new NotFoundException('File not found');
    if (!NAME.test(name)) throw notFound;
    const owner = await this.prisma.wasteEntry.findFirst({
      where: { photoUrl: INTERNAL_FILE_PREFIX + name },
      select: { branchId: true, branch: { select: { restaurantId: true } } },
    });
    if (!owner || owner.branch.restaurantId !== user.restaurantId)
      throw notFound;
    try {
      await this.branchAccess.assertAccess(user.restaurantId, owner.branchId);
    } catch {
      throw notFound;
    }
    const path = join(privateUploadsDir(), name);
    if (!existsSync(path)) throw notFound;
    const ext = name.slice(name.lastIndexOf('.') + 1);
    res.set({
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="${name}"`,
    });
    return new StreamableFile(createReadStream(path));
  }
}
