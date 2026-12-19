import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import {
  gstSettingsSchema,
  type GstSettingsDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { GST_CERTIFICATE_MAX_BYTES, GstService } from './gst.service';

// Owner-only (settings.manage is reserved for the Owner role).
@ApiTags('settings')
@Controller('v1/settings/gst')
export class GstController {
  constructor(
    private readonly gst: GstService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('settings.manage')
  @Get()
  async get(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.gst.get(branchId);
  }

  @Auth('settings.manage')
  @Put()
  async update(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Body(new ZodValidationPipe(gstSettingsSchema)) body: GstSettingsDto,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    return this.gst.update(branchId, user.id, body);
  }

  @Auth('settings.manage')
  @Post('certificate')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: GST_CERTIFICATE_MAX_BYTES, files: 1 },
    }),
  )
  async upload(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    if (!file) throw new BadRequestException('Choose a file (max 5 MB)');
    return this.gst.uploadCertificate(branchId, user.id, file);
  }

  @Auth('settings.manage')
  @Get('certificate')
  async download(
    @CurrentUser() user: SessionUser,
    @Query('branchId') branchId: string,
    @Res() res: Response,
  ) {
    await this.branchAccess.assertAccess(user.restaurantId, branchId);
    const f = await this.gst.certificateFile(branchId);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Always a download, never rendered inline on the app's origin.
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(f.fileName)}"`,
    );
    res.send(Buffer.from(f.data));
  }
}
