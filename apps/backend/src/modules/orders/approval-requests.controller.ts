import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  createApprovalRequestSchema,
  decideApprovalRequestSchema,
  type CreateApprovalRequestDto,
  type DecideApprovalRequestDto,
  type SessionUser,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { ApprovalRequestsService } from './approval-requests.service';

// Permissions are checked per kind in the service: asking needs discounts.apply (DISCOUNT) or
// orders.create / orders.cancel (CANCEL); deciding needs discounts.unlimited / orders.cancel.approve.
@ApiTags('approval-requests')
@Controller('v1/approval-requests')
export class ApprovalRequestsController {
  constructor(
    private readonly requests: ApprovalRequestsService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth()
  @Post()
  async create(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Body(new ZodValidationPipe(createApprovalRequestSchema))
    body: CreateApprovalRequestDto,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.create(u, branchId, body);
  }

  @Auth()
  @Get()
  async list(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Query('status') status?: string,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.list(u, branchId, status);
  }

  @Auth()
  @Get('mine')
  async mine(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Query('orderId') orderId?: string,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.mine(u, branchId, orderId);
  }

  @Auth()
  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideApprovalRequestSchema))
    body: DecideApprovalRequestDto,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.decide(u, branchId, id, true, body.reason);
  }

  @Auth()
  @Post(':id/reject')
  @HttpCode(200)
  async reject(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(decideApprovalRequestSchema))
    body: DecideApprovalRequestDto,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.decide(u, branchId, id, false, body.reason);
  }

  @Auth()
  @Post(':id/withdraw')
  @HttpCode(200)
  async withdraw(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Param('id') id: string,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.requests.withdraw(u, branchId, id);
  }
}
