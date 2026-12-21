-- RestroFlow GST management. Additive only: new enums, nullable columns and a
-- column with a default. Existing branches keep gstRegistrationStatus NULL, which
-- keeps their current tax behaviour until the Owner sets it.
CREATE TYPE "GstRegistrationStatus" AS ENUM ('REGISTERED', 'UNREGISTERED');
CREATE TYPE "GstRegistrationType" AS ENUM ('REGULAR', 'COMPOSITION');
CREATE TYPE "GstTreatment" AS ENUM ('TAXABLE', 'EXEMPT', 'NIL_RATED', 'NON_GST');
CREATE TYPE "GstSupplyType" AS ENUM ('INTRA_STATE', 'INTER_STATE');
CREATE TYPE "GstInvoiceType" AS ENUM ('TAX_INVOICE', 'BILL_OF_SUPPLY');

ALTER TABLE "branches"
  ADD COLUMN "gstRegistrationStatus" "GstRegistrationStatus",
  ADD COLUMN "gstRegistrationType" "GstRegistrationType",
  ADD COLUMN "gstLegalName" TEXT,
  ADD COLUMN "gstTradeName" TEXT,
  ADD COLUMN "gstAddress" TEXT,
  ADD COLUMN "gstStateCode" TEXT,
  ADD COLUMN "gstEffectiveDate" DATE,
  ADD COLUMN "gstDefaultSacCode" TEXT,
  ADD COLUMN "gstCertificateDocumentId" TEXT;

ALTER TABLE "menu_items"
  ADD COLUMN "hsnSacCode" TEXT,
  ADD COLUMN "gstTreatment" "GstTreatment" NOT NULL DEFAULT 'TAXABLE';

ALTER TABLE "order_items"
  ADD COLUMN "hsnSacSnapshot" TEXT,
  ADD COLUMN "gstTreatmentSnapshot" "GstTreatment";

ALTER TABLE "orders"
  ADD COLUMN "gstInvoiceType" "GstInvoiceType",
  ADD COLUMN "supplierGstin" TEXT,
  ADD COLUMN "supplierStateCode" TEXT,
  ADD COLUMN "placeOfSupplyStateCode" TEXT,
  ADD COLUMN "gstSupplyType" "GstSupplyType",
  ADD COLUMN "customerGstin" TEXT,
  ADD COLUMN "customerGstName" TEXT;
