import { z } from "zod";

// RestroFlow GST (India). Shared by the API and the web app so validation and
// state names never drift. RestroFlow records and reports GST; it does not
// register a business, file returns or talk to the GST portal.

export const GST_REGISTRATION_STATUSES = ["REGISTERED", "UNREGISTERED"] as const;
export type GstRegistrationStatus = (typeof GST_REGISTRATION_STATUSES)[number];

/** REGULAR charges GST on a tax invoice; COMPOSITION may not collect GST and issues a bill of supply. */
export const GST_REGISTRATION_TYPES = ["REGULAR", "COMPOSITION"] as const;
export type GstRegistrationType = (typeof GST_REGISTRATION_TYPES)[number];

/**
 * How GST applies to a menu item. Only TAXABLE items carry their rate onto a bill.
 * NON_GST covers supplies outside GST (for example alcoholic liquor for human consumption).
 */
export const GST_TREATMENTS = ["TAXABLE", "EXEMPT", "NIL_RATED", "NON_GST"] as const;
export type GstTreatment = (typeof GST_TREATMENTS)[number];

export const GST_SUPPLY_TYPES = ["INTRA_STATE", "INTER_STATE"] as const;
export type GstSupplyType = (typeof GST_SUPPLY_TYPES)[number];

/** Document a bill is issued as, fixed when the order is created. */
export const GST_INVOICE_TYPES = ["TAX_INVOICE", "BILL_OF_SUPPLY"] as const;
export type GstInvoiceType = (typeof GST_INVOICE_TYPES)[number];

/** GST state / union territory codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

export function gstStateName(code: string | null | undefined): string | null {
  return code ? (GST_STATES[code] ?? null) : null;
}

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** The 15th character of a GSTIN, computed from the first 14 (modulus 36 check). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

/** Why a GSTIN is not acceptable, or null when its format, state code and check character are valid. */
export function gstinProblem(value: string): string | null {
  const v = value.trim().toUpperCase();
  if (!GSTIN_SHAPE.test(v)) return "A GSTIN has 15 characters: 2-digit state code, 10-character PAN, entity number, Z and a check character";
  if (!GST_STATES[v.slice(0, 2)]) return "The first two digits are not a GST state code";
  if (gstinCheckChar(v.slice(0, 14)) !== v[14]) return "The check character does not match; please re-check the GSTIN";
  return null;
}

export const gstinSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .superRefine((v, ctx) => {
    const problem = gstinProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

export const gstStateCodeSchema = z.string().refine((c) => !!GST_STATES[c], "Unknown GST state code");

/** HSN (goods) or SAC (services) code: 4 to 8 digits. */
export const hsnSacSchema = z.string().trim().regex(/^\d{4,8}$/, "HSN/SAC codes have 4 to 8 digits");

export const gstSettingsSchema = z
  .strictObject({
    status: z.enum(GST_REGISTRATION_STATUSES),
    registrationType: z.enum(GST_REGISTRATION_TYPES).nullable().optional(),
    gstin: gstinSchema.nullable().optional(),
    legalName: z.string().trim().max(200).nullable().optional(),
    tradeName: z.string().trim().max(200).nullable().optional(),
    address: z.string().trim().max(500).nullable().optional(),
    stateCode: gstStateCodeSchema.nullable().optional(),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    defaultSacCode: hsnSacSchema.nullable().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.status !== "REGISTERED") return;
    for (const key of ["gstin", "legalName", "stateCode", "registrationType", "effectiveDate"] as const) {
      if (!d[key]) ctx.addIssue({ code: "custom", path: [key], message: "Required for a registered business" });
    }
    if (d.gstin && d.stateCode && d.gstin.slice(0, 2) !== d.stateCode) {
      ctx.addIssue({ code: "custom", path: ["gstin"], message: "The GSTIN's first two digits must match the state of registration" });
    }
  });
export type GstSettingsDto = z.infer<typeof gstSettingsSchema>;

/** B2B details on one bill: the buyer's GSTIN and the place of supply. */
export const orderGstDetailsSchema = z.strictObject({
  customerGstin: gstinSchema.nullable().optional(),
  customerGstName: z.string().trim().max(200).nullable().optional(),
  placeOfSupplyStateCode: gstStateCodeSchema.nullable().optional(),
});
export type OrderGstDetailsDto = z.infer<typeof orderGstDetailsSchema>;
