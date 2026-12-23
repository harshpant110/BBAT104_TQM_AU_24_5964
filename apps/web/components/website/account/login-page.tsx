"use client";

import { customerLoginSchema, type CustomerLoginDto } from "@nodedr-restaurant/types";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { useCustomerLogin } from "@/hooks/use-customer";
import { formResolver } from "@/lib/form-validation";
import { useI18n } from "@/lib/i18n/context";
import { CTA_WINE, TEXT_LINK } from "../parts";
import { AuthShell, FormError, TextField, useNext } from "./auth-shell";

export function CustomerLoginPage() {
  const { t } = useI18n();
  const { query } = useNext();
  const login = useCustomerLogin();
  const { register, handleSubmit, formState: { errors } } = useForm<CustomerLoginDto>({ resolver: formResolver(customerLoginSchema), defaultValues: { identifier: "", password: "", remember: false } });
  return (
    <AuthShell title={t("Sign in")} intro={t("Welcome back. Sign in to order and to see your orders.")}>
      {/* method="post": submitted before the page is ready, the password must not end up in the address bar. */}
      <form method="post" noValidate onSubmit={handleSubmit((dto) => login.mutate(dto))} className="flex flex-col gap-5">
        <TextField id="identifier" label={t("Mobile number or email")} error={errors.identifier} field={register("identifier")} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        <TextField id="password" label={t("Password")} error={errors.password} field={register("password")} password autoComplete="current-password" />
        <label className="flex min-h-9 items-center gap-3">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" {...register("remember")} />
          <span>{t("Keep me signed in on this device")}</span>
        </label>
        <FormError error={login.error} />
        <button type="submit" className={CTA_WINE} disabled={login.isPending}>{login.isPending ? t("Signing in…") : t("Sign in")}</button>
      </form>
      <div className="mt-6 flex flex-col items-start">
        <Link href="/account/forgot" className={TEXT_LINK}>{t("Forgot your password?")}</Link>
        <Link href={`/account/register${query}`} className={TEXT_LINK}>{t("Create an account")}</Link>
      </div>
      <p className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">
        {t("Do you work here?")} <Link href="/login" className="underline">{t("site.staffLogin")}</Link>
      </p>
    </AuthShell>
  );
}
