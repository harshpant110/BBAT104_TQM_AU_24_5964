import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  activateEmergencyAccessSchema,
  endEmergencyAccessSchema,
  type ActivateEmergencyAccessDto,
  type EndEmergencyAccessDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Auth } from '../common/decorators/auth.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EmergencyAccessService } from './emergency-access.service';

@ApiTags('auth')
@Controller('v1/auth/emergency-access')
export class EmergencyAccessController {
  constructor(private readonly emergency: EmergencyAccessService) {}

  @Auth('emergency.activate')
  @Get()
  status(@CurrentUser() user: SessionUser) {
    return this.emergency.status(user);
  }

  @Auth('emergency.activate')
  @Post()
  activate(
    @CurrentUser() user: SessionUser,
    @Body(new ZodValidationPipe(activateEmergencyAccessSchema))
    body: ActivateEmergencyAccessDto,
  ) {
    return this.emergency.activate(user, body);
  }

  @Auth('emergency.activate')
  @Post(':id/end')
  end(
    @CurrentUser() user: SessionUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(endEmergencyAccessSchema))
    body: EndEmergencyAccessDto,
  ) {
    return this.emergency.end(user, id, body ?? {});
  }
}
