"use client";

import { customerRegisterSchema, type CustomerRegisterDto } from "@nodedr-restaurant/types";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { useCustomerRegister } from "@/hooks/use-customer";
import { formResolver } from "@/lib/form-validation";
import { useI18n } from "@/lib/i18n/context";
import { useSite } from "../site-layout";
import { CTA_WINE, TEXT_LINK } from "../parts";
import { AuthShell, FormError, TextField, useNext } from "./auth-shell";

export function CustomerRegisterPage() {
  const { t } = useI18n();
  const r = useSite();
  const { query } = useNext();
  const signUp = useCustomerRegister();
  const { register, handleSubmit, formState: { errors } } = useForm<CustomerRegisterDto>({ resolver: formResolver(customerRegisterSchema), defaultValues: { name: "", phone: "", email: "", password: "" } });
  return (
    <AuthShell title={t("Create an account")} intro={t("Give us a mobile number, an email address, or both. You sign in with either one.")}>
      <form method="post" noValidate onSubmit={handleSubmit((dto) => signUp.mutate(dto))} className="flex flex-col gap-5">
        <TextField id="name" label={t("Full name")} error={errors.name} field={register("name")} autoComplete="name" maxLength={60} />
        <TextField id="phone" label={t("Mobile number")} error={errors.phone} field={register("phone")} type="tel" inputMode="tel" autoComplete="tel" maxLength={24} />
        <TextField id="email" label={t("Email address")} hint={t("Needed if you ever forget your password.")} error={errors.email} field={register("email")} type="email" autoComplete="email" maxLength={200} />
        <TextField id="password" label={t("Password")} hint={t("At least 8 characters")} error={errors.password} field={register("password")} password autoComplete="new-password" />
        <div>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-primary" aria-invalid={!!errors.acceptTerms} aria-describedby={errors.acceptTerms ? "terms-error" : undefined} {...register("acceptTerms")} />
            <span>{t("I agree that {restaurant} keeps these details to run my account and handle my orders.", { restaurant: r.name })}</span>
          </label>
          {errors.acceptTerms && <p id="terms-error" className="mt-1 text-sm text-destructive">{t("Please tick this to create an account")}</p>}
        </div>
        <FormError error={signUp.error} />
        <button type="submit" className={CTA_WINE} disabled={signUp.isPending}>{signUp.isPending ? t("Creating your account…") : t("Create account")}</button>
      </form>
      <p className="mt-6 text-muted-foreground">
        {t("Already have an account?")} <Link href={`/account/login${query}`} className={TEXT_LINK}>{t("Sign in")}</Link>
      </p>
    </AuthShell>
  );
}
