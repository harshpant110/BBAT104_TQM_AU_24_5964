import { Module } from '@nestjs/common';
import { AuditModule } from '../../audit/audit.module';
import { BranchAccessService } from '../../common/services/branch-access.service';
import { BranchTimeService } from '../../common/services/branch-time.service';
import { AccountingModule } from '../accounting/accounting.module';
import { GstModule } from '../gst/gst.module';
import { ReportsSummaryService } from './reports-summary.service';
import { ReportSchedulesController } from './report-schedules.controller';
import { ReportSchedulesService } from './report-schedules.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [AccountingModule, AuditModule, GstModule],
  controllers: [ReportsController, ReportSchedulesController],
  providers: [
    ReportsService,
    ReportsSummaryService,
    ReportSchedulesService,
    BranchAccessService,
    BranchTimeService,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
