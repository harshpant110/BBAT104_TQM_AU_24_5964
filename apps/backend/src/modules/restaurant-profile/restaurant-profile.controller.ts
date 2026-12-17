import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import {
  closureSchema,
  openingHoursSchema,
  photoUpdateSchema,
  restaurantIdentitySchema,
  specialHoursSchema,
  websiteContentSchema,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { imageUploadOptions } from '../../common/upload/image-upload.config';
import {
  IMAGE_PRESETS,
  processUploadedImage,
} from '../../common/upload/image-processing';
import { RestaurantProfileService } from './restaurant-profile.service';

/**
 * RestroFlow Restaurant Profile management.
 *   settings.manage (Owner): identity, logo, hero photo, contact, map, social.
 *   website.manage (Owner, Manager): story, hours, special hours, photos.
 * Reading needs website.manage (both roles hold it).
 */
@ApiTags('restaurant-profile')
@Controller('v1/restaurant-profile')
export class RestaurantProfileController {
  constructor(private readonly profile: RestaurantProfileService) {}

  @Auth('website.manage')
  @Get()
  get(@CurrentUser() user: SessionUser) {
    return this.profile.get(user.restaurantId);
  }

  @Auth('settings.manage')
  @Patch('identity')
  updateIdentity(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(restaurantIdentitySchema)) body: unknown,
  ) {
    return this.profile.updateIdentity(
      user.restaurantId,
      user.id,
      body as never,
    );
  }

  @Auth('settings.manage')
  @Post('images/:slot')
  @UseInterceptors(FileInterceptor('file', imageUploadOptions))
  async uploadImage(
    @CurrentUser() user: SessionUser,
    @Param('slot') slot: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    if (slot !== 'logo' && slot !== 'hero') {
      this.profile.discardUpload(file.path);
      throw new BadRequestException('slot must be logo or hero');
    }
    // Real image bytes, size and dimensions checked; metadata stripped;
    // optimized copy stored (the original upload is deleted).
    const img = await processUploadedImage(
      file,
      slot === 'logo' ? IMAGE_PRESETS.logo : IMAGE_PRESETS.photo,
    );
    return this.profile.setImage(user.restaurantId, user.id, slot, img.url);
  }

  @Auth('website.manage')
  @Patch('content')
  updateContent(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(websiteContentSchema)) body: unknown,
  ) {
    return this.profile.updateContent(
      user.restaurantId,
      user.id,
      body as never,
    );
  }

  @Auth('website.manage')
  @Put('hours')
  replaceHours(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(openingHoursSchema)) body: unknown,
  ) {
    return this.profile.replaceOpeningHours(
      user.restaurantId,
      user.id,
      body as never,
    );
  }

  @Auth('website.manage')
  @Post('special-hours')
  setSpecialHours(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(specialHoursSchema)) body: unknown,
  ) {
    return this.profile.upsertSpecialHours(
      user.restaurantId,
      user.id,
      body as never,
    );
  }

  @Auth('website.manage')
  @Delete('special-hours/:id')
  deleteSpecialHours(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
  ) {
    return this.profile.deleteSpecialHours(user.restaurantId, user.id, id);
  }

  @Auth('website.manage')
  @Post('closures')
  addClosure(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(closureSchema)) body: unknown,
  ) {
    return this.profile.addClosure(user.restaurantId, user.id, body as never);
  }

  @Auth('website.manage')
  @Delete('closures/:id')
  deleteClosure(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.profile.deleteClosure(user.restaurantId, user.id, id);
  }

  @Auth('website.manage')
  @Post('photos')
  @UseInterceptors(FileInterceptor('file', imageUploadOptions))
  async addPhoto(
    @CurrentUser() user: SessionUser,
    @Query('kind') kind: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    this.profile.assertPhotoKind(kind, file.path);
    const img = await processUploadedImage(file, IMAGE_PRESETS.photo);
    return this.profile.addPhoto(user.restaurantId, user.id, kind, img.url);
  }

  @Auth('website.manage')
  @Patch('photos/:id')
  updatePhoto(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(photoUpdateSchema)) body: unknown,
  ) {
    return this.profile.updatePhoto(
      user.restaurantId,
      user.id,
      id,
      body as never,
    );
  }

  @Auth('website.manage')
  @Delete('photos/:id')
  deletePhoto(@CurrentUser() user: SessionUser, @Param('id') id: string) {
    return this.profile.deletePhoto(user.restaurantId, user.id, id);
  }
}
