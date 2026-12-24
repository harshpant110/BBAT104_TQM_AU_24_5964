import { useState } from "react";
import { call, newKey } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, dayName, Dialog, Field, Form, Loading, PageHead, post, Problem, Section, Segments } from "../ui";
import { Saved } from "./Rules";
import { t } from "../words";

type Part = "words" | "hours" | "photos" | "devices";

/** Everything the website says about the restaurant. */
export function WebsiteScreen() {
  const [part, setPart] = useState<Part>("words");
  return (
    <>
      <PageHead title={t("Website")}>
        <a href="/" target="_blank" className="text-accent underline" rel="noreferrer">
          {t("Look at the website")}
        </a>
      </PageHead>
      <div className="mb-8 max-w-md">
        <Segments
          label={t("What to change")}
          value={part}
          onChange={setPart}
          options={[
            { value: "words", name: t("Words") },
            { value: "hours", name: t("Opening hours") },
            { value: "photos", name: t("Photos") },
            { value: "devices", name: t("On devices") },
          ]}
        />
      </div>
      {{ words: <Words />, hours: <Hours />, photos: <Photos />, devices: <Devices /> }[part]}
    </>
  );
}

const SIZES = [
  { name: t("Phone"), width: 390, height: 844 },
  { name: t("Tablet"), width: 820, height: 1100 },
  { name: t("Computer"), width: 1440, height: 900 },
];

/** Opens a page in a window as large as the screen of another device. */
function Devices() {
  const [page, setPage] = useState("/");
  return (
    <div className="grid max-w-md gap-4">
      <Choice label={t("Page")} name="page" value={page} onChange={(event) => setPage(event.target.value)}>
        <option value="/">{t("First page of the website")}</option>
        <option value="/menu">{t("Menu")}</option>
        <option value="/book">{t("Book a table")}</option>
        <option value="/staff/">{t("Staff screens")}</option>
      </Choice>
      <div className="flex flex-wrap gap-2">
        {SIZES.map(({ name, width, height }) => (
          <Button key={name} onClick={() => window.open(page, "_blank", `popup,noreferrer,width=${width},height=${height}`)}>
            {name}
          </Button>
        ))}
      </div>
      <p className="text-quiet">{t("It opens in a window of that size, so do this on a computer. A real phone also shows its own bars above and below.")}</p>
    </div>
  );
}

type Text = { tagline: string; story: string; directions: string; map_link: string; links: { name: string; url: string }[]; booking_note: string; takeaway_note: string };

function Words() {
  const { data, error } = useLive<Text>("website");
  return data ? <WordsForm data={data} /> : <Loading error={error} />;
}

function Area({ label, name, rows, value, max, hint }: { label: string; name: string; rows: number; value: string; max: number; hint?: string }) {
  return (
    <div className="sm:col-span-2">
      <label htmlFor={name} className="mb-1 block font-medium">
        {label}
      </label>
      <textarea id={name} name={name} rows={rows} maxLength={max} defaultValue={value} className="control py-2" />
      {hint && <p className="mt-1 text-base text-quiet">{hint}</p>}
    </div>
  );
}

function WordsForm({ data }: { data: Text }) {
  const [links, setLinks] = useState(() => data.links.map((link) => ({ ...link, key: newKey() })));
  const save = useAct((values: Record<string, string>) => call("PUT", "website", { ...values, links: links.filter((link) => link.name || link.url).map(({ name, url }) => ({ name, url })) }));
  return (
    <Form className="grid max-w-2xl gap-5 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
      <div className="sm:col-span-2">
        <Field label={t("One line about you (optional)")} name="tagline" maxLength={160} defaultValue={data.tagline} error={save.error} hint={t("It stands under the name on the first page.")} />
      </div>
      <Area label={t("Your story (optional)")} name="story" rows={7} max={4000} value={data.story} hint={t("Leave an empty line to start a new paragraph.")} />
      <Area label={t("How to find you (optional)")} name="directions" rows={3} max={500} value={data.directions} hint={t("For example: second floor, parking behind the building.")} />
      <div className="sm:col-span-2">
        <Field label={t("Map link (optional)")} name="map_link" type="url" defaultValue={data.map_link} error={save.error} hint={t("In your map app, open your restaurant, choose Share, and copy the link.")} />
      </div>
      <Area label={t("A line on the booking page (optional)")} name="booking_note" rows={2} max={300} value={data.booking_note} />
      <Area label={t("A line on the takeaway page (optional)")} name="takeaway_note" rows={2} max={300} value={data.takeaway_note} hint={t("For example: ready in about 30 minutes.")} />
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 font-medium">{t("Links at the bottom, such as your Instagram page")}</legend>
        {links.map((link, i) => {
          const set = (part: Partial<typeof link>) => setLinks(links.map((one) => (one === link ? { ...one, ...part } : one)));
          return (
            <div key={link.key} className="mb-2 grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[10rem_1fr_auto]">
              <input className="control max-sm:col-span-2" aria-label={t("Name of link {i}", { i: i + 1 })} placeholder={t("Name")} maxLength={40} value={link.name} onChange={(event) => set({ name: event.target.value })} />
              <input className="control" aria-label={t("Address of link {i}", { i: i + 1 })} placeholder="https://" value={link.url} onChange={(event) => set({ url: event.target.value })} />
              <Button aria-label={t("Remove link {i}", { i: i + 1 })} onClick={() => setLinks(links.filter((one) => one !== link))}>
                ×
              </Button>
            </div>
          );
        })}
        {save.error?.fields.links && <p className="mb-2 text-bad">{save.error.fields.links}</p>}
        {links.length < 10 && <Button onClick={() => setLinks([...links, { name: "", url: "", key: newKey() }])}>{t("Add a link")}</Button>}
      </fieldset>
      <div className="grid gap-4 sm:col-span-2">
        <Problem error={save.error} />
        <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
      </div>
    </Form>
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
const inWords = (hours: Slots) => hours.map(([opens, closes]) => t("{opens} to {closes}", { opens, closes })).join(", ") || t("Closed");

function Hours() {
  const { data, error } = useLive<Opening>("opening");
  const [adding, setAdding] = useState<"day" | "closure" | null>(null);
  const remove = useAct((path: string) => call("DELETE", `opening/${path}`));
  if (!data) return <Loading error={error} />;
  const close = () => setAdding(null);
  return (
    <div className="max-w-3xl">
      <Section title={t("Every week")}>
        <Week hours={data.opening_hours} />
      </Section>
      <Section title={t("Special days")} side={<Button onClick={() => setAdding("day")}>{t("Add a day")}</Button>}>
        <p className="mb-3 text-quiet">{t("Other hours on one date, such as Diwali. They count instead of the weekly hours.")}</p>
        <ul className="divide-y divide-line">
          {data.special_days.map((day) => (
            <li key={day.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="font-medium">{dayName(day.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>
              <span className="tabular-nums">{inWords(day.hours)}</span>
              <span className="text-quiet">{day.note}</span>
              <Button className="ml-auto" aria-label={t("Remove {day}", { day: dayName(day.day) })} disabled={remove.isPending} onClick={() => remove.mutate(`days/${day.id}`)}>
                {t("Remove")}
              </Button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t("Holidays and closures")} side={<Button onClick={() => setAdding("closure")}>{t("Add closed days")}</Button>}>
        <p className="mb-3 text-quiet">{t("Closed for these days. Nobody can book or order online on them.")}</p>
        <ul className="divide-y divide-line">
          {data.closures.map((closure) => (
            <li key={closure.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="font-medium">
                {dayName(closure.first)}
                {closure.last !== closure.first && t(" to {last}", { last: dayName(closure.last) })}
              </span>
              <span className="text-quiet">{closure.note}</span>
              <Button className="ml-auto" aria-label={t("Remove the closure from {first}", { first: dayName(closure.first) })} disabled={remove.isPending} onClick={() => remove.mutate(`closures/${closure.id}`)}>
                {t("Remove")}
              </Button>
            </li>
          ))}
        </ul>
      </Section>
      <Problem error={remove.error} />
      {adding === "day" && <SpecialDay onClose={close} />}
      {adding === "closure" && <Closure onClose={close} />}
    </div>
  );
}

function SlotsEditor({ day, slots, onChange }: { day: string; slots: Slots; onChange: (slots: Slots) => void }) {
  return (
    <>
      {slots.length === 0 && <span className="text-quiet">{t("Closed")}</span>}
      {slots.map(([opens, closes], i) => {
        const set = (part: [string, string]) => onChange(slots.map((old, j) => (j === i ? part : old)));
        return (
          <span key={i} className="flex items-center gap-1">
            <input type="time" className="control !w-32" aria-label={t("{day} opens", { day })} value={opens} onChange={(event) => set([event.target.value, closes])} />
            {t("to")}
            <input type="time" className="control !w-32" aria-label={t("{day} closes", { day })} value={closes} onChange={(event) => set([opens, event.target.value])} />
            <Button className="!px-3" aria-label={t("Remove these hours on {day}", { day })} onClick={() => onChange(slots.filter((_, j) => j !== i))}>
              ×
            </Button>
          </span>
        );
      })}
      {slots.length < 3 && (
        <Button aria-label={t("Add hours on {day}", { day })} onClick={() => onChange([...slots, slots.length ? ["18:00", "23:00"] : ["11:00", "23:00"]])}>
          {slots.length ? t("Add more") : t("Open")}
        </Button>
      )}
    </>
  );
}

function Week({ hours: saved }: { hours: Slots[] }) {
  const [hours, setHours] = useState(saved);
  const save = useAct(() => call("PUT", "opening/week", { opening_hours: hours }));
  const setDay = (day: number, slots: Slots) => setHours(hours.map((old, i) => (i === day ? slots : old)));
  return (
    <Form onSubmit={() => save.mutate()}>
      <p className="mb-3 text-quiet">{t("Guests see them on the website, and can book until an hour before closing. A closing time after midnight is fine, such as 18:00 to 01:00.")}</p>
      <ul className="mb-4 divide-y divide-line">
        {hours.map((slots, day) => (
          <li key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
            <span className="w-28 font-medium">{DAYS[day]}</span>
            <SlotsEditor day={DAYS[day]!} slots={slots} onChange={(next) => setDay(day, next)} />
            {day > 0 && String(slots) !== String(hours[day - 1]) && (
              <Button className="ml-auto" aria-label={t("Same hours on {DAYS} as on {DAYS2}", { DAYS: DAYS[day], DAYS2: DAYS[day - 1] })} onClick={() => setDay(day, hours[day - 1]!)}>
                {t("Same as above")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="grid gap-4">
        <Problem error={save.error} />
        <Saved label={t("Save the week")} busy={save.isPending} done={save.isSuccess} />
      </div>
    </Form>
  );
}

function SpecialDay({ onClose }: { onClose: () => void }) {
  const [hours, setHours] = useState<Slots>([["11:00", "15:00"]]);
  const save = useAct((values: Record<string, string>) => post("opening/days", { day: values.day || null, note: values.note, hours }), onClose);
  return (
    <Dialog title={t("Special day")} onClose={onClose} wide>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Day")} name="day" type="date" error={save.error} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SlotsEditor day={t("this day")} slots={hours} onChange={setHours} />
        </div>
        <Field label={t("What guests read (optional)")} name="note" maxLength={160} autoComplete="off" error={save.error} hint={t("For example: Diwali lunch.")} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function Closure({ onClose }: { onClose: () => void }) {
  const [first, setFirst] = useState("");
  const save = useAct((values: Record<string, string>) => post("opening/closures", { first: values.first || null, last: values.last || null, note: values.note }), onClose);
  return (
    <Dialog title={t("Closed days")} onClose={onClose}>
      <Form className="grid gap-4 sm:grid-cols-2" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("First day")} name="first" type="date" value={first} onChange={(event) => setFirst(event.target.value)} error={save.error} />
        <Field key={first} label={t("Last day")} name="last" type="date" min={first} defaultValue={first} error={save.error} />
        <div className="grid gap-4 sm:col-span-2">
          <Field label={t("What guests read (optional)")} name="note" maxLength={160} autoComplete="off" error={save.error} />
          <Problem error={save.error} />
          <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        </div>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- photos

type Place = "logo" | "opening" | "food" | "place";
type Photo = { id: number; place: Place; url: string; caption: string; description: string; is_shown: boolean };

function Photos() {
  const me = useMe();
  const { data, error } = useLive<{ photos: Photo[] }>("site-photos");
  const [open, setOpen] = useState<Photo | null>(null);
  const add = useAct(async ({ place, files }: { place: Place; files: File[] }) => {
    for (const file of files) await post(`site-photos/add/${place}`, file);
  });
  const sort = useAct((ids: number[]) => post("site-photos/sort", { ids }));
  if (!data) return <Loading error={error} />;
  const parts: { place: Place; title: string; help: string; many?: boolean; on: boolean }[] = [
    { place: "logo", title: t("Logo"), help: t("At the top of every page, next to the name."), on: me.permissions.includes("edit_restaurant") },
    { place: "opening", title: t("First photo"), help: t("The big photo on the first page."), on: true },
    { place: "food", title: t("Food"), help: t("The first six show on the first page."), many: true, on: true },
    { place: "place", title: t("The restaurant"), help: t("The first four show on the first page."), many: true, on: true },
  ];
  return (
    <>
      <Problem error={add.error ?? sort.error} />
      {parts
        .filter((part) => part.on)
        .map(({ place, title, help, many }) => {
          const photos = data.photos.filter((photo) => photo.place === place);
          return (
            <Section
              key={place}
              title={title}
              side={
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent hover:bg-raised">
                  {many ? t("Add photos") : photos.length ? t("Choose another") : t("Choose a picture")}
                  <input
                    type="file"
                    multiple={many}
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    disabled={add.isPending}
                    onChange={(event) => {
                      const files = [...(event.target.files ?? [])];
                      event.target.value = "";
                      if (files.length) add.mutate({ place, files });
                    }}
                  />
                </label>
              }
            >
              <p className="mb-3 text-quiet">{add.isPending && add.variables.place === place ? t("Uploading…") : help}</p>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {photos.map((photo, i) => (
                  <li key={photo.id} className={photo.is_shown ? "" : "opacity-60"}>
                    <img src={photo.url} alt={photo.description} className={`aspect-[4/3] w-full rounded-md bg-raised ${place === "logo" ? "object-contain p-3" : "object-cover"}`} />
                    <p className="truncate text-base text-quiet">{photo.is_shown ? photo.caption : t("Hidden")}</p>
                    <div className="mt-1 flex gap-1">
                      {many && (
                        <Button className="!px-3" disabled={i === 0 || sort.isPending} aria-label={t("Move this photo forward")} onClick={() => sort.mutate(moved(photos, i))}>
                          ←
                        </Button>
                      )}
                      <Button className="flex-1" onClick={() => setOpen(photo)}>
                        {t("Edit")}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          );
        })}
      {open && <PhotoForm photo={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const moved = (photos: Photo[], from: number) => {
  const ids = photos.map((photo) => photo.id);
  ids.splice(from - 1, 0, ...ids.splice(from, 1));
  return ids;
};

function PhotoForm({ photo, onClose }: { photo: Photo; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => call("PUT", `site-photos/${photo.id}`, { caption: values.caption ?? "", description: values.description, is_shown: "is_shown" in values }), onClose);
  const remove = useAct(() => call("DELETE", `site-photos/${photo.id}`), onClose);
  return (
    <Dialog title={t("Photo")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {["food", "place"].includes(photo.place) && <Field label={t("Text under the photo (optional)")} name="caption" maxLength={120} defaultValue={photo.caption} autoComplete="off" error={save.error} />}
        <Field label={t("What it shows (optional)")} name="description" maxLength={200} defaultValue={photo.description} autoComplete="off" error={save.error} hint={t("Read out to people who cannot see it.")} />
        <Check name="is_shown" label={t("Show it on the website")} defaultChecked={photo.is_shown} />
        <Problem error={save.error ?? remove.error} />
        <button type="button" className="min-h-11 justify-self-start text-bad underline" disabled={remove.isPending} onClick={() => remove.mutate()}>
          {t("Remove this photo")}
        </button>
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

