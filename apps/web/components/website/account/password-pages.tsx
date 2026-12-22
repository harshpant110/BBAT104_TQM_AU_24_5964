"use client";

import {
  customerForgotPasswordSchema,
  customerResetPasswordSchema,
  type CustomerForgotPasswordDto,
  type CustomerResetPasswordDto,
} from "@nodedr-restaurant/types";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { api } from "@/lib/api";
import { formResolver } from "@/lib/form-validation";
import { useI18n } from "@/lib/i18n/context";
import { CTA_WINE, TEXT_LINK } from "../parts";
import { AuthShell, FormError, TextField } from "./auth-shell";

export function CustomerForgotPage() {
  const { t } = useI18n();
  const send = useMutation({ mutationFn: (dto: CustomerForgotPasswordDto) => api.post("/customer/forgot-password", dto) });
  const { register, handleSubmit, formState: { errors } } = useForm<CustomerForgotPasswordDto>({ resolver: formResolver(customerForgotPasswordSchema), defaultValues: { email: "" } });
  return (
    <AuthShell title={t("Reset your password")} intro={t("Enter the email address of your account and we will send you a link.")}>
      {send.isSuccess ? (
        // The same words whether or not the address has an account, so nobody can use this page to find out.
        <p role="status" className="rounded-md bg-secondary px-4 py-4">{t("If an account uses that address, a link is on its way. It works for 30 minutes.")}</p>
      ) : (
        <form method="post" noValidate onSubmit={handleSubmit((dto) => send.mutate(dto))} className="flex flex-col gap-5">
          <TextField id="email" label={t("Email address")} error={errors.email} field={register("email")} type="email" autoComplete="email" />
          <FormError error={send.error} />
          <button type="submit" className={CTA_WINE} disabled={send.isPending}>{send.isPending ? t("Sending…") : t("Send the link")}</button>
        </form>
      )}
      <Link href="/account/login" className={`${TEXT_LINK} mt-6`}>{t("Back to sign in")}</Link>
    </AuthShell>
  );
}

export function CustomerResetPage() {
  const { t } = useI18n();
  const save = useMutation({ mutationFn: (dto: CustomerResetPasswordDto) => api.post("/customer/reset-password", dto) });
  const { register, handleSubmit, setValue, getValues, formState: { errors } } = useForm<CustomerResetPasswordDto>({ resolver: formResolver(customerResetPasswordSchema), defaultValues: { token: "", password: "" } });
  const [missing, setMissing] = useState(false);
  // The token sits behind the #, which browsers never send to a server, and leaves the address bar at once.
  useEffect(() => {
    if (getValues("token")) return;
    const token = window.location.hash.slice(1);
    if (/^[a-f0-9]{64}$/.test(token)) {
      setValue("token", token);
      window.history.replaceState(null, "", window.location.pathname);
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the address bar can only be read in the browser
      setMissing(true);
    }
  }, [setValue, getValues]);
  if (save.isSuccess)
    return (
      <AuthShell title={t("Your new password is saved")} intro={t("You were signed out everywhere. Sign in with the new password.")}>
        <Link href="/account/login" className={CTA_WINE}>{t("Sign in")}</Link>
      </AuthShell>
    );
  if (missing || errors.token)
    return (
      <AuthShell title={t("This link does not work")} intro={t("It may be incomplete or already used. Ask for a new one.")}>
        <Link href="/account/forgot" className={CTA_WINE}>{t("Send a new link")}</Link>
      </AuthShell>
    );
  return (
    <AuthShell title={t("Choose a new password")}>
      <form method="post" noValidate onSubmit={handleSubmit((dto) => save.mutate(dto))} className="flex flex-col gap-5">
        <TextField id="password" label={t("New password")} hint={t("At least 8 characters")} error={errors.password} field={register("password")} password autoComplete="new-password" />
        <FormError error={save.error} />
        <button type="submit" className={CTA_WINE} disabled={save.isPending}>{save.isPending ? t("Saving…") : t("Save password")}</button>
      </form>
    </AuthShell>
  );
}
