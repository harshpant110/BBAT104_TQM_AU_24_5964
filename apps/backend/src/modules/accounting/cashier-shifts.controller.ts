import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  openShiftSchema,
  permissionSatisfied,
  shiftDecisionSchema,
  submitShiftSchema,
  type OpenShiftDto,
  type SessionUser,
  type ShiftDecisionDto,
  type SubmitShiftDto,
} from '@nodedr-restaurant/types';
import { Auth } from '../../common/decorators/auth.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { CashierShiftsService } from './cashier-shifts.service';

// Who may do what, with existing permissions only:
// - payments.collect (Cashier, Manager; Owner only via emergency access): run my own shift.
// - accounting.manage (Manager, Owner): review, approve and reject other people's shifts.
// - reports.financial.view (Owner): read the shift history.
const canReview = (u: SessionUser) =>
  permissionSatisfied(u.permissions, 'accounting.manage') ||
  permissionSatisfied(u.permissions, 'reports.financial.view');

@ApiTags('cashier-shifts')
@Controller('v1/cashier-shifts')
export class CashierShiftsController {
  constructor(
    private readonly shifts: CashierShiftsService,
    private readonly branchAccess: BranchAccessService,
  ) {}

  @Auth('payments.collect')
  @Get('current')
  async current(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.shifts.current(u, branchId);
  }

  @Auth('payments.collect')
  @Post('open')
  async open(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Body(new ZodValidationPipe(openShiftSchema)) body: OpenShiftDto,
  ) {
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.shifts.open(u, branchId, body);
  }

  @Auth('payments.collect')
  @Post(':id/submit')
  @HttpCode(200)
  submit(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitShiftSchema)) body: SubmitShiftDto,
  ) {
    return this.shifts.submit(u, id, body);
  }

  // @Auth with several keys requires ALL of them, so "either" is checked here.
  @Auth()
  @Get()
  async list(
    @CurrentUser() u: SessionUser,
    @Query('branchId') branchId: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    if (!canReview(u)) throw new ForbiddenException('Missing permission');
    await this.branchAccess.assertAccess(u.restaurantId, branchId);
    return this.shifts.list(branchId, { status, from, to });
  }

  @Auth()
  @Get(':id')
  detail(@CurrentUser() u: SessionUser, @Param('id') id: string) {
    const review = canReview(u);
    if (!review && !permissionSatisfied(u.permissions, 'payments.collect')) {
      throw new ForbiddenException('Missing permission');
    }
    return this.shifts.detail(u, id, review);
  }

  @Auth()
  @Get(':id/settlement.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  settlementCsv(@CurrentUser() u: SessionUser, @Param('id') id: string) {
    const review = canReview(u);
    if (!review && !permissionSatisfied(u.permissions, 'payments.collect')) {
      throw new ForbiddenException('Missing permission');
    }
    return this.shifts.settlementCsv(u, id, review);
  }

  @Auth('accounting.manage')
  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(shiftDecisionSchema)) body: ShiftDecisionDto,
  ) {
    return this.shifts.decide(u, id, true, body);
  }

  @Auth('accounting.manage')
  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() u: SessionUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(shiftDecisionSchema)) body: ShiftDecisionDto,
  ) {
    return this.shifts.decide(u, id, false, body);
  }
}
