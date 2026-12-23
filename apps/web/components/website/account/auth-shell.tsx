"use client";

import { AlertCircle } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import type { FieldError, UseFormRegisterReturn } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { useCustomer } from "@/hooks/use-customer";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { safeNext } from "@/lib/restaurant-website";
import { Threads } from "../parts";

/** Title and narrow column of every sign-in page. */
export function AuthShell({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-5 py-12 sm:py-20">
      <h1 className="font-display text-4xl leading-tight text-primary">{title}</h1>
      <Threads className="mt-3" />
      {intro && <p className="mt-4 text-muted-foreground">{intro}</p>}
      <div className="mt-8">{children}</div>
    </div>
  );
}

/** Where the customer was going before we asked them to sign in, and the way there once they are signed in. */
export function useNext() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const { data: customer } = useCustomer();
  useEffect(() => {
    if (customer) router.replace(next);
  }, [customer, next, router]);
  return { query: params.get("next") ? `?next=${encodeURIComponent(next)}` : "" };
}

export function TextField({
  id,
  label,
  hint,
  error,
  field,
  password,
  ...props
}: { id: string; label: string; hint?: string; error?: FieldError; field: UseFormRegisterReturn; password?: boolean } & Omit<React.ComponentProps<"input">, "id">) {
  const { t } = useI18n();
  const Box = password ? PasswordInput : Input;
  const note = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-base">{label}</Label>
      <Box id={id} className="h-12 bg-card md:text-base" aria-invalid={!!error} aria-describedby={note} {...props} {...field} />
      {error ? (
        <p id={note} className="text-sm text-destructive">{t(error.message ?? "Check this field")}</p>
      ) : (
        hint && <p id={note} className="text-sm text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

export function FormError({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  // A 5xx with a code is our own message (such as password reset without email set up), not a broken server.
  const known = error instanceof ApiError && (error.status < 500 || !!error.code);
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-destructive">
      <AlertCircle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
      <span>{known ? t(error.message) : t("takeaway.unreachable")}</span>
    </p>
  );
}
