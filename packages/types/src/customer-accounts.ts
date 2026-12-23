import { z } from "zod";
import { publicTakeawayOrderSchema } from "./orders";

// Website customer accounts. These are guests, never staff: every schema is strict, so a request that tries to
// send a role, a permission or somebody else's id is refused instead of being quietly ignored.

export const CUSTOMER_PASSWORD_MIN = 8;
const password = z
  .string()
  .min(CUSTOMER_PASSWORD_MIN, "Use at least 8 characters")
  // bcrypt reads only the first 72 bytes; refusing more is clearer than ignoring the rest.
  .refine((v) => new TextEncoder().encode(v).length <= 72, "Use at most 72 characters");
const name = z.string().trim().min(2, "Enter your full name").max(60);
const email = z.string().trim().toLowerCase().max(200).email("Enter a valid email address");
const phone = z
  .string()
  .trim()
  .max(24)
  .regex(/^\+?[0-9 ()-]+$/, "Enter a valid mobile number")
  .refine((v) => {
    const digits = v.replace(/\D/g, "").length;
    return digits >= 8 && digits <= 15;
  }, "Enter a valid mobile number");
/** An empty box means "not given". */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

export const customerRegisterSchema = z
  .strictObject({
    name,
    email: optional(email),
    phone: optional(phone),
    password,
    acceptTerms: z.literal(true, { error: "Please accept the terms to create an account" }),
  })
  .refine((d) => d.email || d.phone, {
    message: "Enter your mobile number or your email address",
    path: ["phone"],
  });
export type CustomerRegisterDto = z.infer<typeof customerRegisterSchema>;

export const customerLoginSchema = z.strictObject({
  // Email address or mobile number.
  identifier: z.string().trim().min(1, "Enter your mobile number or email").max(200),
  password: z.string().min(1, "Enter your password").max(200),
  // Off unless asked for: on a shared browser the next visitor must not start as someone else.
  remember: z.boolean().optional(),
});
export type CustomerLoginDto = z.infer<typeof customerLoginSchema>;

export const customerProfileSchema = z
  .strictObject({
    name,
    email: optional(email),
    phone: optional(phone),
    // Needed only when the email or the mobile number changes, because they are what the person signs in with.
    currentPassword: z.string().max(200).optional(),
  })
  .refine((d) => d.email || d.phone, {
    message: "Keep a mobile number or an email address to sign in with",
    path: ["phone"],
  });
export type CustomerProfileDto = z.infer<typeof customerProfileSchema>;

export const customerChangePasswordSchema = z
  .strictObject({ currentPassword: z.string().min(1, "Enter your current password").max(200), newPassword: password })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: "The new password must differ from the current one",
    path: ["newPassword"],
  });
export type CustomerChangePasswordDto = z.infer<typeof customerChangePasswordSchema>;

export const customerForgotPasswordSchema = z.strictObject({ email });
export type CustomerForgotPasswordDto = z.infer<typeof customerForgotPasswordSchema>;

export const customerResetPasswordSchema = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/, "This reset link is not valid"),
  password,
});
export type CustomerResetPasswordDto = z.infer<typeof customerResetPasswordSchema>;

/** What the customer's own browser is told about them. */
export interface CustomerMe {
  name: string;
  email: string | null;
  phone: string | null;
  memberSince: string;
}

// --- ordering ---------------------------------------------------------------------------------------------------

/** The only two ways to pay online. Cash and wallets are never offered here. */
export const onlinePaymentMethodSchema = z.enum(["UPI", "CARD"]);
export type OnlinePaymentMethod = z.infer<typeof onlinePaymentMethodSchema>;

export const customerPaySchema = z.strictObject({ method: onlinePaymentMethodSchema });
export type CustomerPayDto = z.infer<typeof customerPaySchema>;

// A signed-in takeaway order is the same basket and contact details as the guest one; it is always paid online.
export const customerTakeawayOrderSchema = z.strictObject(publicTakeawayOrderSchema.shape);
export type CustomerTakeawayOrderDto = z.infer<typeof customerTakeawayOrderSchema>;
