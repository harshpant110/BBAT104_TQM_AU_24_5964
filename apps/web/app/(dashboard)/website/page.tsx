"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Globe, ImagePlus, Plus, Trash2 } from "lucide-react";
import {
  SOCIAL_NETWORKS,
  type OpeningPeriod,
  type RestaurantIdentityDto,
  type SocialLinks,
} from "@nodedr-restaurant/types";
import { BrandIcon, isBrand } from "@/components/ui/brand-icon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QueryError } from "@/components/ui/query-error";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { UploadImage } from "@/components/ui/upload-image";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import {
  useAddPhoto,
  useDeletePhoto,
  useAddClosure,
  useDeleteClosure,
  useDeleteSpecialHours,
  useRestaurantProfile,
  useSaveHours,
  useSetSpecialHours,
  useUpdateContent,
  useUpdateIdentity,
  useUpdatePhoto,
  useUploadProfileImage,
  type RestaurantPhoto,
  type RestaurantProfileView,
} from "@/hooks/use-restaurant-profile";
import { ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

const SOCIAL_LABELS: Record<(typeof SOCIAL_NETWORKS)[number], string> = {
  website: "Website",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
  youtube: "YouTube",
  tiktok: "TikTok",
  tripadvisor: "Tripadvisor",
  google: "Google Business",
};

function useFail() {
  const { t } = useI18n();
  return (e: unknown) =>
    toast.error(e instanceof ApiError ? e.message : t("Could not save. Check your connection and try again."));
}

export default function WebsitePage() {
  const { t } = useI18n();
  const { data: me } = useCurrentUser();
  const { data, isLoading, isError, error, refetch, isFetching, dataUpdatedAt } = useRestaurantProfile();
  const canIdentity = hasPermission(me?.user, "settings.manage");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Restaurant website")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("What guests see on the restaurant's website. Every change is recorded in the audit log.")}
          </p>
        </div>
        <Link href="/" target="_blank" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline">
          {t("View the website")} <ExternalLink className="h-4 w-4" aria-hidden />
        </Link>
      </div>
      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : isError || !data ? (
        <QueryError error={error} what={t("the restaurant profile")} onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
        <>
          {/* Keyed by the last fetch so each form restarts from the saved values after a save. */}
          <IdentityCard key={`id-${dataUpdatedAt}`} data={data} editable={canIdentity} />
          <ContentCard key={`c-${dataUpdatedAt}`} data={data} />
          <HoursCard key={`h-${dataUpdatedAt}`} data={data} />
          <SpecialHoursCard data={data} />
          <ClosuresCard data={data} />
          <PhotosCard data={data} kind="FOOD" />
          <PhotosCard data={data} kind="GALLERY" />
        </>
      )}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </Card>
  );
}

function Field({ id, label, icon, children }: { id: string; label: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{icon}{label}</Label>
      {children}
    </div>
  );
}

type IdentityForm = {
  name: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  latitude: string;
  longitude: string;
  directions: string;
  socialLinks: SocialLinks;
};

function identityForm(d: RestaurantProfileView): IdentityForm {
  const p = d.profile;
  return {
    name: d.name,
    addressLine1: p?.addressLine1 ?? "",
    addressLine2: p?.addressLine2 ?? "",
    city: p?.city ?? "",
    region: p?.region ?? "",
    postalCode: p?.postalCode ?? "",
    country: p?.country ?? "",
    phone: p?.phone ?? "",
    email: p?.email ?? "",
    latitude: p?.latitude == null ? "" : String(p.latitude),
    longitude: p?.longitude == null ? "" : String(p.longitude),
    directions: p?.directions ?? "",
    socialLinks: p?.socialLinks ?? {},
  };
}

function IdentityCard({ data, editable }: { data: RestaurantProfileView; editable: boolean }) {
  const { t } = useI18n();
  const fail = useFail();
  const save = useUpdateIdentity();
  const upload = useUploadProfileImage();
  const [form, setForm] = useState(() => identityForm(data));
  const logoInput = useRef<HTMLInputElement>(null);
  const heroInput = useRef<HTMLInputElement>(null);
  const set = (k: keyof IdentityForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = () => {
    const lat = form.latitude.trim();
    const lng = form.longitude.trim();
    if (!!lat !== !!lng) return toast.error(t("Give both latitude and longitude, or neither."));
    const dto: RestaurantIdentityDto = {
      name: form.name,
      addressLine1: form.addressLine1,
      addressLine2: form.addressLine2,
      city: form.city,
      region: form.region,
      postalCode: form.postalCode,
      country: form.country,
      phone: form.phone,
      email: form.email,
      latitude: lat ? Number(lat) : null,
      longitude: lng ? Number(lng) : null,
      directions: form.directions,
      socialLinks: form.socialLinks,
    };
    save.mutate(dto, { onSuccess: () => toast.success(t("Saved")), onError: fail });
  };
  const pick = (slot: "logo" | "hero") => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) upload.mutate({ slot, file }, { onSuccess: () => toast.success(t("Saved")), onError: fail });
  };

  return (
    <Section
      title={t("Restaurant identity")}
      hint={editable ? t("Name, logo, address and contact details. Only the Owner can change these.") : t("Only the Owner can change these details.")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex items-center gap-3">
          {data.logoUrl ? (
            <UploadImage src={data.logoUrl} width={64} height={64} alt={t("Logo")} className="h-16 w-16 rounded-lg object-contain" />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">{t("No logo")}</div>
          )}
          {editable && (
            <>
              <input ref={logoInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={pick("logo")} />
              <Button type="button" variant="outline" onClick={() => logoInput.current?.click()} disabled={upload.isPending}>
                <ImagePlus className="h-4 w-4" aria-hidden /> {t("Upload logo")}
              </Button>
            </>
          )}
        </div>
        <div className="flex items-center gap-3">
          {data.profile?.heroImageUrl ? (
            <UploadImage src={data.profile.heroImageUrl} width={112} height={64} alt={t("Hero photo")} className="h-16 w-28 rounded-lg object-cover" />
          ) : (
            <div className="flex h-16 w-28 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">{t("No hero photo")}</div>
          )}
          {editable && (
            <>
              <input ref={heroInput} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={pick("hero")} />
              <Button type="button" variant="outline" onClick={() => heroInput.current?.click()} disabled={upload.isPending}>
                <ImagePlus className="h-4 w-4" aria-hidden /> {t("Upload hero photo")}
              </Button>
            </>
          )}
        </div>
      </div>
      <fieldset disabled={!editable} className="grid gap-4 sm:grid-cols-2">
        <Field id="rp-name" label={t("Restaurant name")}><Input id="rp-name" value={form.name} onChange={set("name")} maxLength={120} /></Field>
        <Field id="rp-phone" label={t("Phone number")}><Input id="rp-phone" value={form.phone} onChange={set("phone")} inputMode="tel" /></Field>
        <Field id="rp-email" label={t("Contact email")}><Input id="rp-email" type="email" value={form.email} onChange={set("email")} /></Field>
        <Field id="rp-a1" label={t("Address line 1")}><Input id="rp-a1" value={form.addressLine1} onChange={set("addressLine1")} /></Field>
        <Field id="rp-a2" label={t("Address line 2")}><Input id="rp-a2" value={form.addressLine2} onChange={set("addressLine2")} /></Field>
        <Field id="rp-city" label={t("City")}><Input id="rp-city" value={form.city} onChange={set("city")} /></Field>
        <Field id="rp-region" label={t("State or region")}><Input id="rp-region" value={form.region} onChange={set("region")} /></Field>
        <Field id="rp-postal" label={t("Postal code")}><Input id="rp-postal" value={form.postalCode} onChange={set("postalCode")} /></Field>
        <Field id="rp-country" label={t("Country")}><Input id="rp-country" value={form.country} onChange={set("country")} /></Field>
        <Field id="rp-lat" label={t("Map latitude")}><Input id="rp-lat" value={form.latitude} onChange={set("latitude")} inputMode="decimal" /></Field>
        <Field id="rp-lng" label={t("Map longitude")}><Input id="rp-lng" value={form.longitude} onChange={set("longitude")} inputMode="decimal" /></Field>
        <div className="sm:col-span-2">
          <Field id="rp-dir" label={t("Directions (parking, landmarks, entrance)")}>
            <Textarea id="rp-dir" value={form.directions} onChange={set("directions")} maxLength={1000} rows={2} />
          </Field>
        </div>
        {SOCIAL_NETWORKS.map((n) => (
          <Field key={n} id={`rp-social-${n}`} label={SOCIAL_LABELS[n]} icon={isBrand(n) ? <BrandIcon brand={n} className="h-4 w-4" /> : <Globe className="h-4 w-4" aria-hidden />}>
            <Input
              id={`rp-social-${n}`}
              value={form.socialLinks[n] ?? ""}
              placeholder="https://"
              onChange={(e) => setForm((f) => ({ ...f, socialLinks: { ...f.socialLinks, [n]: e.target.value } }))}
            />
          </Field>
        ))}
      </fieldset>
      {editable && (
        <div>
          <Button type="button" onClick={submit} disabled={save.isPending}>{t("Save identity")}</Button>
        </div>
      )}
    </Section>
  );
}

function ContentCard({ data }: { data: RestaurantProfileView }) {
  const { t } = useI18n();
  const fail = useFail();
  const save = useUpdateContent();
  const initial = () => ({
    tagline: data.profile?.tagline ?? "",
    about: data.profile?.about ?? "",
    reservationsNote: data.profile?.reservationsNote ?? "",
    takeawayNote: data.profile?.takeawayNote ?? "",
  });
  const [form, setForm] = useState(initial);
  const set = (k: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Section title={t("Story and notes")} hint={t("The tagline under your name, your story, and short notes for reservations and takeaway.")}>
      <Field id="rp-tagline" label={t("Tagline")}><Input id="rp-tagline" value={form.tagline} onChange={set("tagline")} maxLength={160} /></Field>
      <Field id="rp-about" label={t("Our story (About us)")}><Textarea id="rp-about" value={form.about} onChange={set("about")} maxLength={5000} rows={6} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="rp-res" label={t("Reservations note")}><Textarea id="rp-res" value={form.reservationsNote} onChange={set("reservationsNote")} maxLength={500} rows={2} /></Field>
        <Field id="rp-take" label={t("Takeaway note")}><Textarea id="rp-take" value={form.takeawayNote} onChange={set("takeawayNote")} maxLength={500} rows={2} /></Field>
      </div>
      <div>
        <Button type="button" onClick={() => save.mutate(form, { onSuccess: () => toast.success(t("Saved")), onError: fail })} disabled={save.isPending}>
          {t("Save story and notes")}
        </Button>
      </div>
    </Section>
  );
}

function weekdayNames(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  // 2023-01-01 was a Sunday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2023, 0, 1 + i))));
}

function HoursCard({ data }: { data: RestaurantProfileView }) {
  const { t, locale } = useI18n();
  const fail = useFail();
  const save = useSaveHours();
  const [periods, setPeriods] = useState<OpeningPeriod[]>(data.openingHours);
  const days = weekdayNames(locale);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const update = (i: number, patch: Partial<OpeningPeriod>) =>
    setPeriods((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <Section title={t("Opening hours")} hint={t("Add one or more periods per day (for example lunch and dinner). A day with no periods is shown as closed. Times use 24-hour format in the restaurant's time zone ({zone}).", { zone: data.timezone })}>
      <div className="flex flex-col gap-3">
        {order.map((dow) => (
          <div key={dow} className="flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-start">
            <div className="w-32 pt-2 text-sm font-medium">{days[dow]}</div>
            <div className="flex flex-1 flex-col gap-2">
              {periods.map((p, i) =>
                p.dayOfWeek !== dow ? null : (
                  <div key={i} className="flex items-center gap-2">
                    <Input type="time" aria-label={t("Opens at")} value={p.opensAt} onChange={(e) => update(i, { opensAt: e.target.value })} className="w-32" />
                    <span className="text-muted-foreground">–</span>
                    <Input type="time" aria-label={t("Closes at")} value={p.closesAt} onChange={(e) => update(i, { closesAt: e.target.value })} className="w-32" />
                    <Button type="button" variant="ghost" size="icon" aria-label={t("Remove period")} onClick={() => setPeriods((ps) => ps.filter((_, j) => j !== i))}>
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </div>
                ),
              )}
              {!periods.some((p) => p.dayOfWeek === dow) && <span className="pt-2 text-sm text-muted-foreground">{t("Closed")}</span>}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setPeriods((ps) => [...ps, { dayOfWeek: dow, opensAt: "12:00", closesAt: "22:00" }])}>
              <Plus className="h-4 w-4" aria-hidden /> {t("Add period")}
            </Button>
          </div>
        ))}
      </div>
      <div>
        <Button type="button" onClick={() => save.mutate({ periods }, { onSuccess: () => toast.success(t("Saved")), onError: fail })} disabled={save.isPending}>
          {t("Save opening hours")}
        </Button>
      </div>
    </Section>
  );
}

function SpecialHoursCard({ data }: { data: RestaurantProfileView }) {
  const { t } = useI18n();
  const fail = useFail();
  const set = useSetSpecialHours();
  const remove = useDeleteSpecialHours();
  const [date, setDate] = useState("");
  const [closed, setClosed] = useState(true);
  const [opensAt, setOpensAt] = useState("12:00");
  const [closesAt, setClosesAt] = useState("18:00");
  const [note, setNote] = useState("");
  const add = () => {
    if (!date) return toast.error(t("Choose a date."));
    set.mutate(
      { date, closed, opensAt: closed ? null : opensAt, closesAt: closed ? null : closesAt, note },
      { onSuccess: () => { toast.success(t("Saved")); setDate(""); setNote(""); }, onError: fail },
    );
  };
  return (
    <Section title={t("Holidays and special hours")} hint={t("Closures and changed hours for a single date. They replace the weekly hours on that day.")}>
      {data.specialHours.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No special dates.")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.specialHours.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span>
                <span className="font-medium">{s.date}</span>{" "}
                {s.closed ? t("Closed") : `${s.opensAt}–${s.closesAt}`}
                {s.note ? ` · ${s.note}` : ""}
              </span>
              <Button type="button" variant="ghost" size="icon" aria-label={t("Remove date")} onClick={() => remove.mutate(s.id, { onError: fail })}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-5 sm:items-end">
        <Field id="sh-date" label={t("Date")}><Input id="sh-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <div className="flex items-center gap-2 pb-2">
          <Switch id="sh-closed" checked={closed} onCheckedChange={setClosed} />
          <Label htmlFor="sh-closed">{t("Closed all day")}</Label>
        </div>
        {!closed && (
          <>
            <Field id="sh-open" label={t("Opens at")}><Input id="sh-open" type="time" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} /></Field>
            <Field id="sh-close" label={t("Closes at")}><Input id="sh-close" type="time" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} /></Field>
          </>
        )}
        <Field id="sh-note" label={t("Note for guests")}><Input id="sh-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      </div>
      <div>
        <Button type="button" variant="outline" onClick={add} disabled={set.isPending}>
          <Plus className="h-4 w-4" aria-hidden /> {t("Add date")}
        </Button>
      </div>
    </Section>
  );
}

function ClosuresCard({ data }: { data: RestaurantProfileView }) {
  const { t } = useI18n();
  const fail = useFail();
  const add = useAddClosure();
  const remove = useDeleteClosure();
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [note, setNote] = useState("");
  const submit = () => {
    if (!startsOn || !endsOn) return toast.error(t("Choose the first and last day."));
    if (endsOn < startsOn) return toast.error(t("The last day must be on or after the first day."));
    add.mutate(
      { startsOn, endsOn, note },
      { onSuccess: () => { toast.success(t("Saved")); setStartsOn(""); setEndsOn(""); setNote(""); }, onError: fail },
    );
  };
  return (
    <Section title={t("Temporary closures")} hint={t("Close for several days in a row, for example for renovation or a staff holiday. The website shows the restaurant as closed on those days.")}>
      {data.closures.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No temporary closures.")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.closures.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span>
                <span className="font-medium">{c.startsOn === c.endsOn ? c.startsOn : `${c.startsOn} – ${c.endsOn}`}</span>
                {c.note ? ` · ${c.note}` : ""}
              </span>
              <Button type="button" variant="ghost" size="icon" aria-label={t("Remove closure")} onClick={() => remove.mutate(c.id, { onError: fail })}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field id="cl-from" label={t("First day")}><Input id="cl-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></Field>
        <Field id="cl-to" label={t("Last day")}><Input id="cl-to" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} /></Field>
        <Field id="cl-note" label={t("Note for guests")}><Input id="cl-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
      </div>
      <div>
        <Button type="button" variant="outline" onClick={submit} disabled={add.isPending}>
          <Plus className="h-4 w-4" aria-hidden /> {t("Add closure")}
        </Button>
      </div>
    </Section>
  );
}

function PhotosCard({ data, kind }: { data: RestaurantProfileView; kind: "FOOD" | "GALLERY" }) {
  const { t } = useI18n();
  const fail = useFail();
  const add = useAddPhoto();
  const update = useUpdatePhoto();
  const remove = useDeletePhoto();
  const input = useRef<HTMLInputElement>(null);
  const photos = data.photos.filter((p) => p.kind === kind).sort((a, b) => a.sortOrder - b.sortOrder);
  const move = (p: RestaurantPhoto, dir: -1 | 1) => {
    const i = photos.indexOf(p);
    const other = photos[i + dir];
    if (!other) return;
    update.mutate({ id: p.id, dto: { sortOrder: other.sortOrder } }, { onError: fail });
    update.mutate({ id: other.id, dto: { sortOrder: p.sortOrder === other.sortOrder ? p.sortOrder + dir : p.sortOrder } }, { onError: fail });
  };
  return (
    <Section
      title={kind === "FOOD" ? t("Food photographs") : t("Restaurant gallery")}
      hint={t("JPEG, PNG, WebP or GIF, up to 5 MB and at least 200 × 200 pixels. Photos are resized and camera details such as location are removed. Hidden photos stay here but are not shown on the website.")}
    >
      {photos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No photos yet.")}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {photos.map((p, i) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <UploadImage src={p.thumbnailUrl ?? p.url} width={320} height={200} alt={p.altText ?? p.caption ?? ""} className="h-40 w-full rounded-md object-cover" />
              <Input
                aria-label={t("Caption")}
                placeholder={t("Caption")}
                defaultValue={p.caption ?? ""}
                maxLength={200}
                onBlur={(e) => e.target.value !== (p.caption ?? "") && update.mutate({ id: p.id, dto: { caption: e.target.value } }, { onError: fail })}
              />
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={p.isPublished} onCheckedChange={(v) => update.mutate({ id: p.id, dto: { isPublished: v } }, { onError: fail })} />
                  {t("Shown on website")}
                </label>
                <div className="flex gap-1">
                  <Button type="button" variant="ghost" size="icon" aria-label={t("Move earlier")} disabled={i === 0} onClick={() => move(p, -1)}><ArrowUp className="h-4 w-4" aria-hidden /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={t("Move later")} disabled={i === photos.length - 1} onClick={() => move(p, 1)}><ArrowDown className="h-4 w-4" aria-hidden /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label={t("Delete photo")} onClick={() => remove.mutate(p.id, { onError: fail })}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) add.mutate({ kind, file }, { onSuccess: () => toast.success(t("Photo added")), onError: fail });
        }}
      />
      <div>
        <Button type="button" variant="outline" onClick={() => input.current?.click()} disabled={add.isPending}>
          <ImagePlus className="h-4 w-4" aria-hidden /> {t("Add photo")}
        </Button>
      </div>
    </Section>
  );
}
