"use client";

import {
  customerChangePasswordSchema,
  customerProfileSchema,
  type CustomerChangePasswordDto,
  type CustomerMe,
  type CustomerProfileDto,
} from "@nodedr-restaurant/types";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useCustomer, useCustomerChangePassword, useCustomerLogout, useCustomerOrders, useUpdateCustomer } from "@/hooks/use-customer";
import { formatCurrency } from "@/lib/format";
import { formResolver } from "@/lib/form-validation";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { CTA_LINE, CTA_WINE, MoreLink, TEXT_LINK } from "../parts";
import { useSite } from "../site-layout";
import { FormError, TextField } from "./auth-shell";
import { useStageLabel } from "./order-page";

/** Everything inside belongs to one signed-in customer; anyone else is asked to sign in and comes back afterwards. */
export function AccountGate({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const { data, isPending, isError, refetch } = useCustomer();
  // The header may already know the customer; the first render still has to match the server's.
  const hydrated = useSyncExternalStore(() => () => undefined, () => true, () => false);
  const customer = hydrated ? data : undefined;
  useEffect(() => {
    if (customer === null) router.replace(`/account/login?next=${encodeURIComponent(path)}`);
  }, [customer, path, router]);
  return (
    <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
      {customer ? (
        <Suspense>{children}</Suspense>
      ) : isError ? (
        <div className="flex flex-col items-start gap-4">
          <p role="alert">{t("takeaway.unreachable")}</p>
          <button type="button" className={CTA_WINE} onClick={() => void refetch()}>{t("takeaway.retry")}</button>
        </div>
      ) : (
        <div className="h-72 animate-pulse rounded-md bg-muted" aria-busy={isPending} />
      )}
    </div>
  );
}

export function AccountPage() {
  return (
    <AccountGate>
      <Account />
    </AccountGate>
  );
}

function Account() {
  const { t } = useI18n();
  const { data: me } = useCustomer();
  const logout = useCustomerLogout();
  if (!me) return null;
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl leading-tight text-primary [overflow-wrap:anywhere] sm:text-5xl">{t("Hello, {name}", { name: me.name.split(" ")[0] })}</h1>
        <button type="button" className={CTA_LINE} disabled={logout.isPending} onClick={() => logout.mutate()}>{t("Sign out")}</button>
      </div>
      {logout.isError && <div className="mt-4"><FormError error={logout.error} /></div>}
      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[1fr_24rem]">
        <Orders />
        <div className="flex flex-col gap-10">
          <Profile me={me} />
          <Password />
        </div>
      </div>
    </>
  );
}

function Orders() {
  const { t, locale } = useI18n();
  const r = useSite();
  const stageLabel = useStageLabel();
  const { data: orders, isPending, isError, refetch } = useCustomerOrders(true);
  return (
    <section aria-labelledby="your-orders">
      <h2 id="your-orders" className="font-display text-2xl text-primary">{t("Your orders")}</h2>
      {isPending ? (
        <div className="mt-4 h-40 animate-pulse rounded-md bg-muted" aria-busy="true" />
      ) : isError ? (
        <div className="mt-4 flex flex-col items-start gap-3">
          <p role="alert">{t("takeaway.unreachable")}</p>
          <button type="button" className={CTA_WINE} onClick={() => void refetch()}>{t("takeaway.retry")}</button>
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-4">
          <p className="text-muted-foreground">{t("You have not ordered with this account yet.")}</p>
          <MoreLink href="/order-online">{t("Order online")}</MoreLink>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {orders.map((o) => (
            <li key={o.id}>
              <Link href={`/account/orders/${o.id}`} className="group flex items-center gap-4 py-4 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium group-hover:text-primary">{stageLabel(o)}</span>
                  <span className="block text-sm text-muted-foreground">
                    {[
                      o.type === "TAKEAWAY" ? t("Takeaway") : t("Dine-in"),
                      new Date(o.placedAt).toLocaleDateString(LOCALE_TAGS[locale], { dateStyle: "medium" }),
                      o.itemCount === 1 ? t("1 item") : t("{count} items", { count: o.itemCount }),
                      o.orderNumber,
                    ].join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-end">
                  <span className="block font-medium tabular-nums">{formatCurrency(o.total, r.currency, LOCALE_TAGS[locale])}</span>
                  <span className="block text-sm text-muted-foreground">{o.paid ? t("takeaway.paid") : t("Not paid")}</span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground rtl:-scale-x-100" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Profile({ me }: { me: CustomerMe }) {
  const { t } = useI18n();
  const save = useUpdateCustomer();
  const values = (c: CustomerMe) => ({ name: c.name, phone: c.phone ?? "", email: c.email ?? "", currentPassword: "" });
  const { register, handleSubmit, control, reset, formState: { errors, isDirty } } = useForm<CustomerProfileDto>({ resolver: formResolver(customerProfileSchema), defaultValues: values(me) });
  const [email, phone] = useWatch({ control, name: ["email", "phone"] });
  // What someone signs in with changes only with the password, so an unlocked phone is not enough to take the account.
  const needsPassword = (email ?? "").trim().toLowerCase() !== (me.email ?? "") || (phone ?? "").trim() !== (me.phone ?? "");
  return (
    <section aria-labelledby="your-details">
      <h2 id="your-details" className="font-display text-2xl text-primary">{t("takeaway.details")}</h2>
      <form method="post" noValidate className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit((dto) => save.mutate({ ...dto, currentPassword: needsPassword ? dto.currentPassword : undefined }, { onSuccess: (saved) => reset(values(saved)) }))}>
        <TextField id="name" label={t("Full name")} error={errors.name} field={register("name")} autoComplete="name" maxLength={60} />
        <TextField id="phone" label={t("Mobile number")} error={errors.phone} field={register("phone")} type="tel" inputMode="tel" autoComplete="tel" maxLength={24} />
        <TextField id="email" label={t("Email address")} error={errors.email} field={register("email")} type="email" autoComplete="email" maxLength={200} />
        {needsPassword && <TextField id="profile-password" label={t("Current password")} hint={t("Needed to change how you sign in.")} error={errors.currentPassword} field={register("currentPassword")} password autoComplete="current-password" />}
        <FormError error={save.error} />
        {save.isSuccess && !isDirty && <p role="status" className="text-success">{t("Your details are saved.")}</p>}
        <button type="submit" className={`${CTA_LINE} self-start`} disabled={save.isPending || !isDirty}>{save.isPending ? t("Saving…") : t("Save details")}</button>
      </form>
    </section>
  );
}

function Password() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const change = useCustomerChangePassword();
  const { register, handleSubmit, reset, formState: { errors } } = useForm<CustomerChangePasswordDto>({ resolver: formResolver(customerChangePasswordSchema), defaultValues: { currentPassword: "", newPassword: "" } });
  if (!open)
    return (
      <div>
        {change.isSuccess && <p role="status" className="text-success">{t("Your new password is saved. Other devices were signed out.")}</p>}
        <button type="button" className={TEXT_LINK} onClick={() => { change.reset(); setOpen(true); }}>{t("Change password")}</button>
      </div>
    );
  return (
    <section aria-labelledby="your-password">
      <h2 id="your-password" className="font-display text-2xl text-primary">{t("Change password")}</h2>
      <form method="post" noValidate className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit((dto) => change.mutate(dto, { onSuccess: () => { reset(); setOpen(false); } }))}>
        <TextField id="current" label={t("Current password")} error={errors.currentPassword} field={register("currentPassword")} password autoComplete="current-password" />
        <TextField id="new" label={t("New password")} hint={t("At least 8 characters")} error={errors.newPassword} field={register("newPassword")} password autoComplete="new-password" />
        <FormError error={change.error} />
        <div className="flex gap-3">
          <button type="submit" className={CTA_LINE} disabled={change.isPending}>{change.isPending ? t("Saving…") : t("Save password")}</button>
          <button type="button" className="min-h-12 px-2 underline" onClick={() => { reset(); setOpen(false); }}>{t("Cancel")}</button>
        </div>
      </form>
    </section>
  );
}
