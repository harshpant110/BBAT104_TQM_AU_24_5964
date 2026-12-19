import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { gstStateName, type GstSettingsDto } from '@nodedr-restaurant/types';
import { AuditService } from '../../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { gstChargeable, gstInvoiceTypeFor } from './gst.calc';

export const GST_CERTIFICATE_MAX_BYTES = 5 * 1024 * 1024;
const CERTIFICATE_TYPES: Record<string, Buffer> = {
  'application/pdf': Buffer.from('%PDF-'),
  'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  'image/jpeg': Buffer.from([0xff, 0xd8, 0xff]),
};

const SELECT = {
  id: true,
  name: true,
  address: true,
  taxRegime: true,
  taxMode: true,
  gstNumber: true,
  gstRegistrationStatus: true,
  gstRegistrationType: true,
  gstLegalName: true,
  gstTradeName: true,
  gstAddress: true,
  gstStateCode: true,
  gstEffectiveDate: true,
  gstDefaultSacCode: true,
  gstCertificateDocumentId: true,
} as const;

const dateOnly = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Tax & GST settings (Settings > Finance). Records the business's own GST
 * registration; it never contacts the GST portal and never registers anyone.
 */
@Injectable()
export class GstService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async get(branchId: string) {
    const b = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: SELECT,
    });
    if (!b) throw new NotFoundException('Branch not found');
    const now = new Date();
    const certificate = b.gstCertificateDocumentId
      ? await this.prisma.documentFile.findFirst({
          where: { documentId: b.gstCertificateDocumentId },
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            size: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    return {
      branchId: b.id,
      taxRegime: b.taxRegime,
      taxMode: b.taxMode,
      status: b.gstRegistrationStatus,
      registrationType: b.gstRegistrationType,
      gstin: b.gstNumber,
      legalName: b.gstLegalName,
      tradeName: b.gstTradeName,
      address: b.gstAddress ?? b.address,
      stateCode: b.gstStateCode,
      stateName: gstStateName(b.gstStateCode),
      effectiveDate: dateOnly(b.gstEffectiveDate),
      defaultSacCode: b.gstDefaultSacCode,
      certificate,
      // What happens to a bill raised now, so the page can say it plainly.
      collectsGstNow: gstChargeable(b, now),
      invoiceTypeNow: gstInvoiceTypeFor(b, now),
    };
  }

  async update(branchId: string, actorId: string, dto: GstSettingsDto) {
    const before = await this.get(branchId);
    if (before.taxRegime !== 'INDIA_GST')
      throw new BadRequestException(
        'GST settings apply to branches using the India GST tax regime',
      );
    const registered = dto.status === 'REGISTERED';
    const data = {
      gstRegistrationStatus: dto.status,
      gstRegistrationType: registered ? (dto.registrationType ?? null) : null,
      gstNumber: registered ? (dto.gstin ?? null) : null,
      gstLegalName: dto.legalName ?? null,
      gstTradeName: dto.tradeName ?? null,
      gstAddress: dto.address ?? null,
      gstStateCode: dto.stateCode ?? null,
      gstEffectiveDate:
        registered && dto.effectiveDate
          ? new Date(`${dto.effectiveDate}T00:00:00.000Z`)
          : null,
      gstDefaultSacCode: dto.defaultSacCode ?? null,
    };
    await this.prisma.branch.update({ where: { id: branchId }, data });
    const after = await this.get(branchId);
    await this.audit.record({
      userId: actorId,
      action: 'settings.gst_updated',
      entity: 'Branch',
      entityId: branchId,
      metadata: {
        before: {
          status: before.status,
          registrationType: before.registrationType,
          gstin: before.gstin,
          stateCode: before.stateCode,
          effectiveDate: before.effectiveDate,
        },
        after: {
          status: after.status,
          registrationType: after.registrationType,
          gstin: after.gstin,
          stateCode: after.stateCode,
          effectiveDate: after.effectiveDate,
        },
      },
    });
    return after;
  }

  /** Stores the registration certificate (PDF, PNG or JPEG, max 5 MB) as an Operations document file. */
  async uploadCertificate(
    branchId: string,
    actorId: string,
    file: {
      originalname: string;
      mimetype: string;
      size: number;
      buffer: Buffer;
    },
  ) {
    const magic = CERTIFICATE_TYPES[file.mimetype];
    if (!magic || !file.buffer.subarray(0, magic.length).equals(magic))
      throw new BadRequestException(
        'Upload the certificate as a PDF, PNG or JPEG file',
      );
    if (file.size > GST_CERTIFICATE_MAX_BYTES)
      throw new BadRequestException('The certificate must be at most 5 MB');
    const branch = await this.prisma.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { gstCertificateDocumentId: true },
    });
    const fileName =
      file.originalname
        // eslint-disable-next-line no-control-regex -- control characters are exactly what is being stripped
        .replace(/[\\/\u0000-\u001f"]/g, '_')
        .slice(0, 150) || 'gst-certificate';
    const result = await this.prisma.$transaction(async (tx) => {
      let documentId = branch.gstCertificateDocumentId;
      const exists =
        documentId &&
        (await tx.document.findFirst({ where: { id: documentId, branchId } }));
      if (!exists) {
        const doc = await tx.document.create({
          data: {
            branchId,
            title: 'GST registration certificate',
            category: 'OTHER',
            body: 'Uploaded from Settings > Finance > Tax & GST.',
          },
        });
        documentId = doc.id;
        await tx.branch.update({
          where: { id: branchId },
          data: { gstCertificateDocumentId: documentId },
        });
      }
      // One current certificate: a new upload replaces the old file.
      await tx.documentFile.deleteMany({ where: { documentId: documentId! } });
      return tx.documentFile.create({
        data: {
          documentId: documentId!,
          fileName,
          mimeType: file.mimetype,
          size: file.size,
          data: new Uint8Array(file.buffer),
        },
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          size: true,
          createdAt: true,
        },
      });
    });
    await this.audit.record({
      userId: actorId,
      action: 'settings.gst_certificate_uploaded',
      entity: 'Branch',
      entityId: branchId,
      metadata: { fileName, size: file.size, mimeType: file.mimetype },
    });
    return result;
  }

  async certificateFile(branchId: string) {
    const b = await this.prisma.branch.findUnique({
      where: { id: branchId },
      select: { gstCertificateDocumentId: true },
    });
    const f = b?.gstCertificateDocumentId
      ? await this.prisma.documentFile.findFirst({
          where: { documentId: b.gstCertificateDocumentId },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    if (!f) throw new NotFoundException('No certificate uploaded');
    return f;
  }
}
