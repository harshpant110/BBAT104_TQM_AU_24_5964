"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarCheck, CalendarDays, Users } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { SiteThemeToggle } from "@/components/website/site-theme";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { uuid } from "@/lib/uuid";

// RestroFlow phase 6: book a table on the restaurant website, no account.
interface Availability {
  open: boolean;
  date?: string;
  today?: string;
  lastDate?: string;
  maxGuests?: number;
  timezone?: string;
  autoConfirm?: boolean;
  reason?: string | null;
  slots: { time: string; at: string; available: boolean }[];
}
interface Booked {
  status: string;
  reservedAt: string;
  guestCount: number;
  token: string;
}

// Why a day has nothing to offer, in words the guest can act on.
const NO_TIMES: Record<string, string> = {
  NO_HOURS: "book.none.hours",
  NO_TABLES: "book.none.hours",
  CLOSED: "book.none.closed",
  FULL: "book.none.full",
  TOO_LATE: "book.none.late",
};

export function BookingApp() {
  const { t, locale } = useI18n();
  const [date, setDate] = useState("");
  const [guests, setGuests] = useState(2);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [requests, setRequests] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const requestId = useRef<string | null>(null);

  const q = useQuery({
    queryKey: ["public-booking", date, guests],
    queryFn: () => api.get<Availability>(`/public/booking/availability?date=${encodeURIComponent(date)}&guests=${guests}`),
    staleTime: 30_000,
  });
  const a = q.data;
  const day = date || a?.today || "";
  const phoneOk = /^\+?[0-9][0-9 -]{5,19}$/.test(phone.trim());
  const emailOk = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const canSend = !!slot && name.trim().length > 0 && phoneOk && emailOk && !sending;
  const fmtWhen = (iso: string) =>
    // Always in the restaurant's own time zone: the slots are its local times.
    new Date(iso).toLocaleString(LOCALE_TAGS[locale], { dateStyle: "full", timeStyle: "short", timeZone: a?.timezone });

  const submit = async () => {
    if (!canSend) return;
    setSending(true);
    setError(null);
    requestId.current ??= uuid();
    try {
      const b = await api.post<Booked>("/public/booking", {
        requestId: requestId.current,
        customerName: name.trim(),
        phone: phone.trim(),
        ...(email.trim() ? { email: email.trim() } : {}),
        guestCount: guests,
        reservedAt: slot,
        ...(requests.trim() ? { specialRequests: requests.trim() } : {}),
      });
      setBooked(b);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) {
        requestId.current = null;
        setError(e.message);
        setSlot(null);
        void q.refetch();
      } else setError("takeaway.unreachable");
    } finally {
      setSending(false);
    }
  };

  const header = (
    <header className="flex items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
      <Link href="/" className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t("takeaway.backToSite")}
      </Link>
      <div className="flex items-center gap-1"><SiteThemeToggle /><LanguageSwitcher /></div>
    </header>
  );

  if (booked)
    return (
      <div className="min-h-dvh bg-background">
        {header}
        <main className="mx-auto flex max-w-lg flex-col gap-4 p-4 md:p-6">
          <section className="rounded-2xl border border-border bg-card p-5" role="status" aria-live="polite" data-testid="booking-confirmation">
            <CalendarCheck className="h-8 w-8 text-success" aria-hidden />
            <h1 className="mt-2 text-2xl font-semibold">
              {booked.status === "CONFIRMED" ? t("book.confirmed") : t("book.requested")}
            </h1>
            <p className="mt-2 text-muted-foreground">
              {t("book.summary", { when: fmtWhen(booked.reservedAt), count: booked.guestCount })}
            </p>
            {booked.status !== "CONFIRMED" && <p className="mt-2 text-sm">{t("book.waitConfirm")}</p>}
            <p className="mt-3 text-sm text-muted-foreground">{t("book.keepLink")}</p>
            <Link
              href={`/reservations/cancel/${encodeURIComponent(booked.token)}`}
              className="mt-4 inline-flex rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-muted"
            >
              {t("book.manage")}
            </Link>
          </section>
        </main>
      </div>
    );

  return (
    <div className="min-h-dvh bg-background">
      {header}
      <main className="mx-auto flex max-w-2xl flex-col gap-5 p-4 md:p-6">
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <CalendarDays className="h-6 w-6 text-primary" aria-hidden /> {t("book.title")}
        </h1>

        {q.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : !a?.open ? (
          <p role="status" className="rounded-2xl border border-border bg-card p-5 text-muted-foreground">
            {q.isError ? t("takeaway.unreachable") : t("book.disabled")}
          </p>
        ) : (
          <>
            <section className="grid gap-4 rounded-2xl border border-border bg-card p-4 sm:grid-cols-2" aria-label={t("book.when")}>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-date">{t("book.date")}</Label>
                <Input
                  id="bk-date"
                  type="date"
                  min={a.today}
                  max={a.lastDate}
                  value={day}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setSlot(null);
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bk-guests">{t("book.guests")}</Label>
                <select
                  id="bk-guests"
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                  value={guests}
                  onChange={(e) => {
                    setGuests(Number(e.target.value));
                    setSlot(null);
                  }}
                >
                  {Array.from({ length: Math.max(a.maxGuests ?? 0, 1) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Users className="h-3.5 w-3.5" aria-hidden /> {t("book.bigParty", { count: a.maxGuests ?? 0 })}
                </p>
              </div>
            </section>

            <section className="rounded-2xl border border-border bg-card p-4" aria-labelledby="bk-times">
              <h2 id="bk-times" className="font-semibold">{t("book.time")}</h2>
              {q.isFetching && !a.slots.length ? (
                <Skeleton className="mt-3 h-10 w-full" />
              ) : a.reason || a.slots.length === 0 ? (
                <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="booking-no-times">
                  {t(NO_TIMES[a.reason ?? ""] ?? "book.noSlots")}
                </p>
              ) : (
                <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5" role="radiogroup" aria-labelledby="bk-times">
                  {a.slots.map((s) => (
                    <button
                      key={s.at}
                      type="button"
                      role="radio"
                      aria-checked={slot === s.at}
                      disabled={!s.available}
                      onClick={() => setSlot(s.at)}
                      className={`rounded-lg border px-2 py-2 text-sm font-medium tabular-nums disabled:cursor-not-allowed disabled:opacity-40 ${slot === s.at ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}
                    >
                      {s.time}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <form
              className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
              aria-labelledby="bk-details"
            >
              <h2 id="bk-details" className="font-semibold">{t("takeaway.details")}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-name">{t("takeaway.name")}</Label>
                  <Input id="bk-name" autoComplete="name" maxLength={80} required value={name} onChange={(e) => setName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-phone">{t("takeaway.phone")}</Label>
                  <Input id="bk-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} required aria-invalid={phone.length > 0 && !phoneOk} value={phone} onChange={(e) => setPhone(e.target.value)} />
                  {phone.length > 0 && !phoneOk && <p className="text-xs text-destructive">{t("takeaway.phoneInvalid")}</p>}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-email">{t("book.email")}</Label>
                  <Input id="bk-email" type="email" autoComplete="email" maxLength={200} aria-invalid={!emailOk} value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bk-req">{t("book.requests")}</Label>
                  <Input id="bk-req" maxLength={300} value={requests} onChange={(e) => setRequests(e.target.value)} />
                </div>
              </div>
              {slot && <p className="text-sm font-medium">{t("book.summary", { when: fmtWhen(slot), count: guests })}</p>}
              {error && <p role="alert" className="text-sm text-destructive">{t(error)}</p>}
              <Button type="submit" size="lg" disabled={!canSend}>
                {sending ? t("book.sending") : t("book.submit")}
              </Button>
              <p className="text-xs text-muted-foreground">{t("takeaway.noAccount")}</p>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
