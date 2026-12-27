import { ArrowDown, ArrowUp, ExternalLink, Globe, ImagePlus, Plus, Trash2 } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes, useId, useState } from "react";
import { call } from "../api";
import { BrandMark, hasMark } from "../brand";
import { useAct, useLive } from "../live";
import { may } from "../nav";
import { keepSignedIn, useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Card, Field, Form, Loading, post, Skeleton, Switch } from "../ui";
import { t } from "../words";

const saved = () => say(t("Saved"));

/** Everything the website says about the restaurant. */
export function WebsiteScreen() {
  const site = useLive<Site>("website");
  const opening = useLive<Opening>("opening");
  const photos = useLive<{ photos: Photo[] }>("site-photos");
  const error = site.error ?? opening.error ?? photos.error;
  const all = photos.data?.photos ?? [];
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[32px] leading-12 font-semibold tracking-tight">{t("Restaurant website")}</h1>
          <p className="text-sm text-muted-foreground">{t("What guests see on the restaurant's website. Every change is recorded in the audit log.")}</p>
        </div>
        <a href="/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary underline">
          {t("View the website")} <ExternalLink className="size-4" aria-hidden />
        </a>
      </div>
      {error ? (
        <Loading error={error} />
      ) : !site.data || !opening.data || !photos.data ? (
        <Skeleton className="h-64" />
      ) : (
        <>
          <Identity data={site.data.identity} photos={all} />
          <Story data={site.data} />
          <Week hours={opening.data.opening_hours} />
          <SpecialDays days={opening.data.special_days} />
          <Closures closures={opening.data.closures} />
          <Photos place="food" title={t("Food photographs")} photos={all} />
          <Photos place="place" title={t("Restaurant gallery")} photos={all} />
        </>
      )}
    </div>
  );
}

const Part = ({ title, hint, children }: { title: string; hint: string; children: ReactNode }) => (
  <Card role="region" aria-label={title} className="gap-4! px-6!">
    <div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-muted-foreground">{hint}</p>
    </div>
    {children}
  </Card>
);

/** Several lines of text. */
function Lines({ label, ...props }: { label: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="leading-none font-medium">
        {label}
      </label>
      <textarea id={id} className="control h-auto! min-h-16 py-2 field-sizing-content" {...props} />
    </div>
  );
}

// ---------------------------------------------------------------- who we are

type Address = { line1: string; line2: string; city: string; region: string; postal_code: string; country: string };
type Link = { name: string; url: string };
type Who = {
  name: string;
  phone: string;
  email: string;
  site_address: Partial<Address>;
  latitude: string | null;
  longitude: string | null;
  directions: string;
  map_link: string;
  links: Link[];
};
type Site = { tagline: string; story: string; booking_note: string; takeaway_note: string; identity: Who };

const NETWORKS = ["Website", "Instagram", "Facebook", "X", "YouTube", "TikTok", "Tripadvisor", "Google Business"];
const markOf = (network: string) => network.toLowerCase().split(" ")[0]!;
const PICTURES = "image/jpeg,image/png,image/webp,image/gif";

function Identity({ data, photos }: { data: Who; photos: Photo[] }) {
  const mine = may(useMe(), "edit_restaurant");
  const save = useAct(
    (body: Who) => call("PUT", "website/identity", body),
    () => (saved(), void keepSignedIn()),
  );
  // Links under other names stay; they came from an older version of this page.
  const others = data.links.filter((link) => !NETWORKS.includes(link.name));
  const send = ({ name = "", phone = "", email = "", latitude, longitude, directions = "", map_link = "", ...rest }: Record<string, string>) => {
    if (Boolean(latitude?.trim()) !== Boolean(longitude?.trim())) return say(t("Give both latitude and longitude, or neither."), true);
    const links = NETWORKS.map((network) => ({ name: network, url: rest[network]?.trim() ?? "" })).filter((link) => link.url);
    const { line1 = "", line2 = "", city = "", region = "", postal_code = "", country = "" } = rest;
    save.mutate(
      {
        name,
        phone,
        email,
        latitude: latitude?.trim() || null,
        longitude: longitude?.trim() || null,
        directions,
        map_link,
        links: [...links, ...others],
        site_address: { line1, line2, city, region, postal_code, country },
      },
      { onError: sayWhy },
    );
  };
  const field = (label: ReactNode, name: string, value: string | null | undefined, more: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label} name={name} defaultValue={value ?? ""} autoComplete="off" error={save.error} {...more} />
  );
  const where = (label: string, name: keyof Address, maxLength = 120) => field(label, name, data.site_address[name], { maxLength });
  return (
    <Part
      title={t("Restaurant identity")}
      hint={mine ? t("Name, logo, address and contact details. Only the Owner can change these.") : t("Only the Owner can change these details.")}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <OnePicture place="logo" photos={photos} mine={mine} none={t("No logo")} label={t("Upload logo")} look="w-16 object-contain" />
        <OnePicture place="opening" photos={photos} mine={mine} none={t("No hero photo")} label={t("Upload hero photo")} look="w-28 object-cover" />
      </div>
      <Form className="flex flex-col gap-4" onSubmit={send}>
        <fieldset disabled={!mine} className="grid gap-4 disabled:opacity-100 sm:grid-cols-2">
          {field(t("Restaurant name"), "name", data.name, { maxLength: 120 })}
          {field(t("Phone number"), "phone", data.phone, { inputMode: "tel" })}
          {field(t("Contact email"), "email", data.email, { type: "email" })}
          {where(t("Address line 1"), "line1")}
          {where(t("Address line 2"), "line2")}
          {where(t("City"), "city", 80)}
          {where(t("State or region"), "region", 80)}
          {where(t("Postal code"), "postal_code", 12)}
          {where(t("Country"), "country", 60)}
          {field(t("Map latitude"), "latitude", data.latitude, { inputMode: "decimal" })}
          {field(t("Map longitude"), "longitude", data.longitude, { inputMode: "decimal" })}
          <div className="sm:col-span-2">
            <Lines label={t("Directions (parking, landmarks, entrance)")} name="directions" rows={2} maxLength={1000} defaultValue={data.directions} />
          </div>
          {NETWORKS.map((network) => {
            const mark = markOf(network);
            return (
              <div key={network}>
                {field(
                  <span className="flex items-center gap-2">
                    {hasMark(mark) ? <BrandMark of={mark} className="size-4" /> : <Globe className="size-4" aria-hidden />}
                    {network === "Website" ? t("Website") : network}
                  </span>,
                  network,
                  data.links.find((link) => link.name === network)?.url,
                  { placeholder: "https://" },
                )}
              </div>
            );
          })}
          <details className="sm:col-span-2" open={Boolean(data.map_link) && !data.latitude}>
            <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
            <div className="mt-3">
              <Field
                label={t("Map link, when there is no latitude and longitude")}
                name="map_link"
                defaultValue={data.map_link}
                placeholder="https://"
                error={save.error}
                hint={t("In your map app, open your restaurant, choose Share, and copy the link.")}
              />
            </div>
          </details>
        </fieldset>
        {mine && (
          <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
            {t("Save identity")}
          </Button>
        )}
      </Form>
    </Part>
  );
}

function OnePicture({
  place,
  photos,
  mine,
  none,
  label,
  look,
}: {
  place: "logo" | "opening";
  photos: Photo[];
  mine: boolean;
  none: string;
  label: string;
  look: string;
}) {
  const photo = photos.find((one) => one.place === place);
  return (
    <div className="flex items-center gap-3">
      {photo ? (
        <img src={photo.url} alt="" className={`h-16 rounded-lg ${look}`} />
      ) : (
        <div
          className={`flex h-16 items-center justify-center rounded-lg border border-dashed border-border text-center text-xs text-muted-foreground ${look}`}
        >
          {none}
        </div>
      )}
      {mine && <Upload place={place} label={label} done={() => (saved(), void keepSignedIn())} />}
    </div>
  );
}

function Upload({ place, label, done }: { place: Place; label: string; done: () => void }) {
  const add = useAct((file: File) => post(`site-photos/add/${place}`, file), done);
  const id = useId();
  return (
    <>
      <input
        id={id}
        type="file"
        accept={PICTURES}
        aria-label={label}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) add.mutate(file, { onError: sayWhy });
        }}
      />
      <Button disabled={add.isPending} onClick={() => document.getElementById(id)!.click()}>
        <ImagePlus aria-hidden /> {label}
      </Button>
    </>
  );
}

function Story({ data }: { data: Site }) {
  const save = useAct((values: Record<string, string>) => call("PUT", "website", values), saved);
  return (
    <Part title={t("Story and notes")} hint={t("The tagline under your name, your story, and short notes for reservations and takeaway.")}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
        <Field label={t("Tagline")} name="tagline" defaultValue={data.tagline} maxLength={160} autoComplete="off" />
        <Lines label={t("Our story (About us)")} name="story" rows={6} maxLength={5000} defaultValue={data.story} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Lines label={t("Reservations note")} name="booking_note" rows={2} maxLength={500} defaultValue={data.booking_note} />
          <Lines label={t("Takeaway note")} name="takeaway_note" rows={2} maxLength={500} defaultValue={data.takeaway_note} />
        </div>
        <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
          {t("Save story and notes")}
        </Button>
      </Form>
    </Part>
  );
}

// ---------------------------------------------------------------- opening hours

type Slots = [string, string][];
type Opening = {
  opening_hours: Slots[];
  special_days: { id: number; day: string; hours: Slots; note: string }[];
  closures: { id: number; first: string; last: string; note: string }[];
};
const DAYS = [t("Monday"), t("Tuesday"), t("Wednesday"), t("Thursday"), t("Friday"), t("Saturday"), t("Sunday")];

function Week({ hours }: { hours: Slots[] }) {
  const [week, setWeek] = useState(hours);
  const save = useAct(() => call("PUT", "opening/week", { opening_hours: week }), saved);
  const change = (day: number, slots: Slots) => setWeek(week.map((old, i) => (i === day ? slots : old)));
  return (
    <Part
      title={t("Opening hours")}
      hint={t(
        "Add one or more periods per day (for example lunch and dinner). A day with no periods is shown as closed. Times use 24-hour format in the restaurant's time zone ({zone}).",
        { zone: "Asia/Kolkata" },
      )}
    >
      <div className="flex flex-col gap-3">
        {week.map((slots, day) => (
          <div key={day} role="group" aria-label={DAYS[day]} className="flex flex-col gap-2 border-b border-border pb-3 sm:flex-row sm:items-start">
            <div className="w-32 pt-2 font-medium">{DAYS[day]}</div>
            <div className="flex flex-1 flex-col gap-2">
              {slots.map((slot, i) => {
                const time = (at: 0 | 1, label: string) => (
                  <input
                    type="time"
                    aria-label={label}
                    className="control w-32!"
                    value={slot[at]}
                    onChange={(event) =>
                      change(
                        day,
                        slots.map((old, j) => (j !== i ? old : at ? [old[0], event.target.value] : [event.target.value, old[1]])),
                      )
                    }
                  />
                );
                return (
                  <div key={i} className="flex items-center gap-2">
                    {time(0, t("Opens at"))}
                    <span className="text-muted-foreground">–</span>
                    {time(1, t("Closes at"))}
                    <Bin
                      label={t("Remove period")}
                      onClick={() =>
                        change(
                          day,
                          slots.filter((_, j) => j !== i),
                        )
                      }
                    />
                  </div>
                );
              })}
              {!slots.length && <span className="pt-2 text-muted-foreground">{t("Closed")}</span>}
            </div>
            <Button size="small" className="self-start" disabled={slots.length >= 3} onClick={() => change(day, [...slots, ["12:00", "22:00"]])}>
              <Plus aria-hidden /> {t("Add period")}
            </Button>
          </div>
        ))}
      </div>
      <Button kind="main" className="self-start" disabled={save.isPending} onClick={() => save.mutate(undefined, { onError: sayWhy })}>
        {t("Save opening hours")}
      </Button>
    </Part>
  );
}

const Bin = ({ label, ...props }: { label: string; disabled?: boolean; onClick: () => void }) => (
  <Button kind="ghost" size="icon" aria-label={label} {...props}>
    <Trash2 aria-hidden />
  </Button>
);

/** Dates with something about each, and a bin. */
function Dates({
  rows,
  none,
  bin,
  onRemove,
}: {
  rows: { id: number; day: string; about: string }[];
  none: string;
  bin: string;
  onRemove: (id: number) => void;
}) {
  if (!rows.length) return <p className="text-muted-foreground">{none}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map(({ id, day, about }) => (
        <li key={id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
          <span>
            <span className="font-medium">{day}</span> {about}
          </span>
          <Bin label={bin} onClick={() => onRemove(id)} />
        </li>
      ))}
    </ul>
  );
}

function SpecialDays({ days }: { days: Opening["special_days"] }) {
  const [closed, setClosed] = useState(true);
  const [turn, setTurn] = useState(0);
  const add = useAct(
    ({ day, note, opens, closes }: Record<string, string>) => post("opening/days", { day, note, hours: closed ? [] : [[opens, closes]] }),
    () => (saved(), setTurn(turn + 1)),
  );
  const remove = useAct((id: number) => call("DELETE", `opening/days/${id}`));
  return (
    <Part title={t("Holidays and special hours")} hint={t("Closures and changed hours for a single date. They replace the weekly hours on that day.")}>
      <Dates
        none={t("No special dates.")}
        bin={t("Remove date")}
        onRemove={(id) => remove.mutate(id, { onError: sayWhy })}
        rows={days.map(({ id, day, hours, note }) => ({
          id,
          day,
          about: [hours.map((slot) => slot.join("–")).join(", ") || t("Closed"), note].filter(Boolean).join(" · "),
        }))}
      />
      <Form
        key={turn}
        className="flex flex-col gap-4"
        onSubmit={(values) => (values.day ? add.mutate(values, { onError: sayWhy }) : say(t("Choose a date."), true))}
      >
        <div className="grid gap-3 sm:grid-cols-5 sm:items-end">
          <Field label={t("Date")} name="day" type="date" />
          <div className="flex items-center gap-2 pb-2">
            <Switch label={t("Closed all day")} on={closed} onChange={setClosed} />
            <span className="leading-none font-medium">{t("Closed all day")}</span>
          </div>
          {!closed && (
            <>
              <Field label={t("Opens at")} name="opens" type="time" defaultValue="12:00" />
              <Field label={t("Closes at")} name="closes" type="time" defaultValue="18:00" />
            </>
          )}
          <Field label={t("Note for guests")} name="note" maxLength={160} autoComplete="off" />
        </div>
        <Button type="submit" className="self-start" disabled={add.isPending}>
          <Plus aria-hidden /> {t("Add date")}
        </Button>
      </Form>
    </Part>
  );
}

function Closures({ closures }: { closures: Opening["closures"] }) {
  const [first, setFirst] = useState("");
  const [turn, setTurn] = useState(0);
  const add = useAct(
    (values: Record<string, string>) => post("opening/closures", values),
    () => (saved(), setFirst(""), setTurn(turn + 1)),
  );
  const remove = useAct((id: number) => call("DELETE", `opening/closures/${id}`));
  const send = (values: Record<string, string>) => {
    if (!values.first || !values.last) return say(t("Choose the first and last day."), true);
    if (values.last < values.first) return say(t("The last day must be on or after the first day."), true);
    add.mutate(values, { onError: sayWhy });
  };
  return (
    <Part
      title={t("Temporary closures")}
      hint={t("Close for several days in a row, for example for renovation or a staff holiday. The website shows the restaurant as closed on those days.")}
    >
      <Dates
        none={t("No temporary closures.")}
        bin={t("Remove closure")}
        onRemove={(id) => remove.mutate(id, { onError: sayWhy })}
        rows={closures.map(({ id, first, last, note }) => ({ id, day: first === last ? first : `${first} – ${last}`, about: note && `· ${note}` }))}
      />
      <Form key={turn} noValidate className="flex flex-col gap-4" onSubmit={send}>
        <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <Field label={t("First day")} name="first" type="date" value={first} onChange={(event) => setFirst(event.target.value)} />
          <Field label={t("Last day")} name="last" type="date" min={first} />
          <Field label={t("Note for guests")} name="note" maxLength={160} autoComplete="off" />
        </div>
        <Button type="submit" className="self-start" disabled={add.isPending}>
          <Plus aria-hidden /> {t("Add closure")}
        </Button>
      </Form>
    </Part>
  );
}

// ---------------------------------------------------------------- photos

type Place = "logo" | "opening" | "food" | "place";
type Photo = { id: number; place: Place; url: string; caption: string; description: string; is_shown: boolean };

function Photos({ place, title, photos }: { place: Place; title: string; photos: Photo[] }) {
  const mine = photos.filter((photo) => photo.place === place);
  const change = useAct(({ id, caption, description, is_shown }: Photo) => call("PUT", `site-photos/${id}`, { caption, description, is_shown }));
  const sort = useAct((ids: number[]) => post("site-photos/sort", { ids }));
  const remove = useAct((id: number) => call("DELETE", `site-photos/${id}`));
  const swap = (at: number, by: -1 | 1) => {
    const ids = mine.map((photo) => photo.id);
    [ids[at], ids[at + by]] = [ids[at + by]!, ids[at]!];
    sort.mutate(ids, { onError: sayWhy });
  };
  return (
    <Part
      title={title}
      hint={t(
        "JPEG, PNG, WebP or GIF, up to 12 MB and at least 200 × 200 pixels. Photos are resized and camera details such as location are removed. Hidden photos stay here but are not shown on the website.",
      )}
    >
      {mine.length === 0 ? (
        <p className="text-muted-foreground">{t("No photos yet.")}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {mine.map((photo, i) => (
            <li key={photo.id} className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <img src={photo.url} alt={photo.description || photo.caption} loading="lazy" className="h-40 w-full rounded-md object-cover" />
              <input
                className="control"
                aria-label={t("Caption")}
                placeholder={t("Caption")}
                maxLength={120}
                defaultValue={photo.caption}
                onBlur={({ target }) => target.value !== photo.caption && change.mutate({ ...photo, caption: target.value }, { onError: sayWhy })}
              />
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Switch
                    label={t("Shown on website")}
                    on={photo.is_shown}
                    onChange={(is_shown) => change.mutate({ ...photo, is_shown }, { onError: sayWhy })}
                  />
                  {t("Shown on website")}
                </span>
                <span className="flex gap-1">
                  <Button kind="ghost" size="icon" aria-label={t("Move earlier")} disabled={i === 0 || sort.isPending} onClick={() => swap(i, -1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button kind="ghost" size="icon" aria-label={t("Move later")} disabled={i === mine.length - 1 || sort.isPending} onClick={() => swap(i, 1)}>
                    <ArrowDown aria-hidden />
                  </Button>
                  <Bin label={t("Delete photo")} disabled={remove.isPending} onClick={() => remove.mutate(photo.id, { onError: sayWhy })} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Upload place={place} label={t("Add photo")} done={() => say(t("Photo added"))} />
      </div>
    </Part>
  );
}
