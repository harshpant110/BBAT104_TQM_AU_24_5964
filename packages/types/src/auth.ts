import { z } from "zod";
import { countryCodeSchema, currencyCodeSchema, timezoneSchema } from "./region";
import { TAX_REGIMES } from "./tax";
import { themeModeSchema, themePreferenceSchema } from "./theme";

export const loginSchema = z.object({
  // Login ID: an email address or a phone number (delivery riders sign in with their phone).
  email: z.string().trim().min(3).max(200),
  password: z.string().min(4).max(200),
  // Authenticator code or recovery code, once two-factor auth is on.
  totp: z.string().trim().min(6).max(20).optional(),
  // The phone app sends its own id so the session belongs to that phone and ends when the owner removes it.
  deviceId: z.string().trim().min(8).max(120).optional(),
});
export type LoginDto = z.infer<typeof loginSchema>;

export const regionalSettingsSchema = z.object({
  country: countryCodeSchema,
  currency: currencyCodeSchema,
  timezone: timezoneSchema,
  taxRegime: z.enum(TAX_REGIMES),
});
export type RegionalSettingsDto = z.infer<typeof regionalSettingsSchema>;

export const registerSchema = z.object({
  restaurantName: z.string().min(1),
  branchName: z.string().min(1).default("Main Branch"),
  ownerName: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  regionalSettings: regionalSettingsSchema.optional(),
  // First-run only: the token the server operator can read on the server.
  setupToken: z.string().trim().max(200).optional(),
});
export type RegisterDto = z.infer<typeof registerSchema>;

export const pinLoginSchema = z.object({
  userId: z.string(),
  pin: z.string().min(4).max(8),
});
export type PinLoginDto = z.infer<typeof pinLoginSchema>;

export const sessionUserSchema = z.object({
  id: z.string(),
  restaurantId: z.string(),
  name: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  permissions: z.array(z.string()),
  /** Live Owner emergency access, when one is active (RestroFlow). */
  emergencyAccess: z
    .object({
      id: z.string(),
      permissions: z.array(z.string()),
      expiresAt: z.string(),
    })
    .nullable()
    .optional(),
  /** Temporary password: no permissions until the person changes it (RestroFlow). */
  mustChangePassword: z.boolean().optional(),
  /** Personal colour theme preference persisted per user (Q03 Custom Themes). */
  themePreference: themePreferenceSchema.optional(),
  themeMode: themeModeSchema.optional(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

// Own password change (RestroFlow). Signs out every other session of the account.
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(8).max(200),
  })
  .refine((d) => d.newPassword !== d.currentPassword, {
    message: "The new password must differ from the current one",
    path: ["newPassword"],
  });
export type ChangePasswordDto = z.infer<typeof changePasswordSchema>;

// Own basic profile (RestroFlow ALL-006). Email and role stay with Owner/Manager.
export const updateOwnProfileSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(30).nullable().optional(),
});
export type UpdateOwnProfileDto = z.infer<typeof updateOwnProfileSchema>;

// Owner emergency access (RestroFlow). Bounds are enforced again on the server.
export const activateEmergencyAccessSchema = z.object({
  permissions: z.array(z.string().min(1)).min(1).max(20),
  reason: z.string().trim().min(10).max(500),
  durationMinutes: z.number().int().min(15).max(240),
});
export type ActivateEmergencyAccessDto = z.infer<typeof activateEmergencyAccessSchema>;

export const endEmergencyAccessSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type EndEmergencyAccessDto = z.infer<typeof endEmergencyAccessSchema>;

export const twoFactorCodeSchema = z.object({ code: z.string().trim().min(6).max(20) });
export const twoFactorDisableSchema = z.object({
  password: z.string().min(1),
  code: z.string().trim().min(6).max(20),
});
