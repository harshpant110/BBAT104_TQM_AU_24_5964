import { useState } from "react";
import { call } from "../api";
import { besideThis, putBeside } from "../beside";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { asButton, Button, Card, Field, Form, Mark, Problem, post, Skeleton } from "../ui";
import { t } from "../words";

type Screen = {
  id: number;
  name: string;
  is_on: boolean;
  seen_at: string | null;
  idle_seconds: number;
  advert_seconds: number;
  fills: boolean;
  link: string;
  qr: string;
};
type Advert = {
  id: number;
  kind: "picture" | "video";
  url: string;
  text: string;
  screen_id: number | null;
  first_day: string | null;
  last_day: string | null;
  is_on: boolean;
};
type Setup = { screens: Screen[]; adverts: Advert[] };

const MOMENT = 40_000; // the server notes a screen every 20 seconds

/** The screens that face the guests at the tills, and what they show while nobody orders. */
export function CustomerScreensScreen() {
  const { data } = useLive<Setup>("customer-screens/setup", { every: 10 });
  const add = useAct(
    (name: string) => post("customer-screens", { name }),
    () => setName(""),
  );
  const [name, setName] = useState("");
  const [mine, setMine] = useState(() => Number(besideThis("customer-screen")));
  const drive = (id: number) => {
    putBeside("customer-screen", id ? String(id) : "");
    setMine(id);
    say(id ? t("This till will now drive that screen") : t("This till no longer drives a separate screen"));
  };
  return (
    <>
      <Card>
        <p className="font-medium">{t("How it behaves")}</p>
        <ul className="flex list-disc flex-col gap-1 ps-5 text-muted-foreground [&_b]:font-bold [&_b]:text-foreground">
          <li>
            <b>{t("Idle:")}</b> {t("adverts play full screen. If there are no adverts it shows a welcome message.")}
          </li>
          <li>
            <b>{t("Order started:")}</b>{" "}
            {t(
              "the moment staff add the first item, the adverts are removed and the live order shows, with quantities, prices and the total as it changes. Adverts never sit on top of an order and never delay it.",
            )}
          </li>
          <li>
            <b>{t("Payment:")}</b> {t("the QR stays up for at least 3 minutes.")} <b>{t("Paid:")}</b> {t("“Thank you” for a few seconds.")}
          </li>
          <li>
            <b>{t("Left alone:")}</b> {t("an order with no change for the idle time below goes back to adverts.")}
          </li>
          <li>
            <b>{t("Connection lost:")}</b> {t("the screen keeps its last picture and shows a small “Reconnecting” note. The till keeps working.")}
          </li>
        </ul>
      </Card>
      <section aria-label={t("Screens")} className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">{t("Screens")}</h2>
        <Form className="flex gap-2" onSubmit={() => add.mutate(name.trim(), { onError: sayWhy })}>
          <input
            className="control max-w-xs"
            aria-label={t("New screen name")}
            placeholder={t("Name, e.g. Counter 1")}
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" disabled={!name.trim() || add.isPending}>
            {t("Add screen")}
          </Button>
        </Form>
        {!data ? (
          <Skeleton className="h-28 rounded-xl!" />
        ) : data.screens.length ? (
          data.screens.map((screen) => <OneScreen key={screen.id} screen={screen} isMine={mine === screen.id} onDrive={drive} />)
        ) : (
          <Card className="py-10! text-center text-muted-foreground">
            {t("No customer screens yet. Add one, then open its link on the tablet or monitor facing the customer.")}
          </Card>
        )}
      </section>
      {data && <Adverts {...data} />}
    </>
  );
}

function OneScreen({ screen, isMine, onDrive }: { screen: Screen; isMine: boolean; onDrive: (id: number) => void }) {
  const path = `customer-screens/${screen.id}`;
  const { name, is_on, idle_seconds, advert_seconds, fills } = screen;
  const change = useAct((some: Partial<Screen>) => call("PUT", path, { name, is_on, idle_seconds, advert_seconds, fills, ...some }));
  const renew = useAct(
    () => post(`${path}/new-address`),
    () => say(t("New link made")),
  );
  const remove = useAct(() => call("DELETE", path));
  const isThere = screen.seen_at && Date.now() - Date.parse(screen.seen_at) < MOMENT;
  const small = "flex flex-col gap-1 text-xs text-muted-foreground";
  const seconds = (label: string, field: "idle_seconds" | "advert_seconds") => (
    <label className={small}>
      {label}
      <input
        key={screen[field]}
        className="control"
        inputMode="numeric"
        defaultValue={screen[field]}
        onBlur={(event) => {
          const box = event.currentTarget;
          if (Number(box.value) === screen[field]) return;
          change.mutate({ [field]: Number(box.value) || 0 }, { onError: (error) => (sayWhy(error), (box.value = String(screen[field]))) });
        }}
      />
    </label>
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{name}</span>
        <Mark tone={isThere ? "accent" : "quiet"}>{isThere ? t("Connected") : screen.seen_at ? t("Not seen for a while") : t("Never connected")}</Mark>
        {!is_on && <Mark tone="quiet">{t("Switched off")}</Mark>}
        {isMine && <Mark tone="accent">{t("This till drives it")}</Mark>}
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="flex flex-col gap-2">
          <label htmlFor={`link-${screen.id}`} className="leading-none font-medium">
            {t("Open this link on the customer screen")}
          </label>
          <div className="flex gap-2">
            <input id={`link-${screen.id}`} className="control" readOnly value={screen.link} onFocus={(event) => event.currentTarget.select()} />
            <Button onClick={() => void navigator.clipboard?.writeText(screen.link).then(() => say(t("Copied")))}>{t("Copy")}</Button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {seconds(t("Back to adverts after (s)"), "idle_seconds")}
            {seconds(t("Advert each (s)"), "advert_seconds")}
            <label className={small}>
              {t("Fit")}
              <select
                className="control h-9! px-2! text-base not-dark:bg-transparent md:text-sm"
                value={fills ? "all" : ""}
                disabled={change.isPending}
                onChange={(event) => change.mutate({ fills: Boolean(event.target.value) }, { onError: sayWhy })}
              >
                <option value="">{t("Show whole picture")}</option>
                <option value="all">{t("Fill screen (crops)")}</option>
              </select>
            </label>
          </div>
        </div>
        <img src={screen.qr} alt={t("Code with the address of this screen")} className="size-[118px] rounded-xl bg-white p-2" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="small" kind={isMine ? "plain" : "main"} onClick={() => onDrive(isMine ? 0 : screen.id)}>
          {isMine ? t("Stop driving it from this till") : t("Drive it from this till")}
        </Button>
        <a className={`${asButton("plain", "small")} font-normal!`} href={screen.link} target="_blank" rel="noreferrer">
          {t("Open")}
        </a>
        <Button size="small" disabled={change.isPending} onClick={() => change.mutate({ is_on: !is_on }, { onError: sayWhy })}>
          {is_on ? t("Switch off") : t("Switch on")}
        </Button>
        <Button
          size="small"
          disabled={renew.isPending}
          onClick={() => confirm(t("The old link stops working. Open the new link on the screen.")) && renew.mutate(undefined, { onError: sayWhy })}
        >
          {t("New link")}
        </Button>
        <Button
          size="small"
          kind="danger"
          disabled={remove.isPending}
          onClick={() => confirm(t("Delete {name}?", { name })) && remove.mutate(undefined, { onError: sayWhy })}
        >
          {t("Delete")}
        </Button>
      </div>
    </Card>
  );
}

function Adverts({ screens, adverts }: Setup) {
  const [file, setFile] = useState<File | null>(null);
  const [turn, setTurn] = useState(0); // a new, empty file box after each advert
  const add = useAct(
    ({ text = "", screen_id = "" }: Record<string, string>) => {
      const about = new URLSearchParams({ text: text.trim(), ...(screen_id && { screen_id }) });
      return post(`adverts/${file!.type.startsWith("video/") ? "video" : "picture"}?${about}`, file);
    },
    () => {
      setFile(null);
      setTurn(turn + 1);
      say(t("Advert added"));
    },
  );
  const label = "flex flex-col gap-1";
  return (
    <section aria-label={t("Adverts")} className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{t("Adverts")}</h2>
      <Card>
        <p className="text-muted-foreground">
          {t(
            "Supported: pictures (JPG, PNG, WebP, GIF, up to 12 MB) and videos (MP4 with H.264, or WebM, up to 60 MB; videos play muted). Best size: 1920×1080 for a landscape screen, 1080×1920 for a portrait one; other sizes are fitted to the screen (see Fit above). Keep video short (under a minute) and compressed.",
          )}
        </p>
        <Form key={turn} className="flex flex-col gap-3" onSubmit={(values) => add.mutate(values)}>
          <div className="grid gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
            <label className={label}>
              {t("File")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
            <label className={label}>
              {t("Shown on")}
              <select name="screen_id" className="control h-9! px-2! text-base not-dark:bg-transparent md:text-sm">
                <option value="">{t("Every screen")}</option>
                {screens.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" kind="main" disabled={!file || add.isPending}>
              {add.isPending ? t("Uploading…") : t("Add advert")}
            </Button>
          </div>
          <input
            name="text"
            className="control max-w-sm"
            aria-label={t("Advert title")}
            placeholder={t("Title (optional, for your own list)")}
            maxLength={80}
            autoComplete="off"
          />
          <Problem error={add.error} />
        </Form>
      </Card>
      {adverts.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {adverts.map((advert) => (
            <li key={advert.id}>
              <OneAdvert
                advert={advert}
                on={advert.screen_id ? (screens.find(({ id }) => id === advert.screen_id)?.name ?? t("One screen")) : t("All screens")}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No adverts yet. Until you add some, an idle screen shows a welcome message.")}</p>
      )}
    </section>
  );
}

function OneAdvert({ advert, on }: { advert: Advert; on: string }) {
  const { id, kind, url, text, screen_id, first_day, last_day, is_on } = advert;
  const change = useAct((some: Partial<Advert>) => call("PUT", `adverts/${id}`, { text, screen_id, first_day, last_day, is_on, ...some }));
  const remove = useAct(() => call("DELETE", `adverts/${id}`));
  const look = "aspect-video w-full rounded-lg bg-black object-contain";
  return (
    <Card className="gap-2!">
      {kind === "picture" ? (
        <img src={url} alt={text || t("Advert")} className={look} />
      ) : (
        <video src={url} className={look} muted controls preload="metadata" />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{text || (kind === "picture" ? t("Picture") : t("Video"))}</span>
        <Mark tone="quiet">{on}</Mark>
      </div>
      <div className="flex items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={is_on}
            disabled={change.isPending}
            onChange={(event) => change.mutate({ is_on: event.target.checked }, { onError: sayWhy })}
          />
          {t("Playing")}
        </label>
        <Button
          size="small"
          kind="ghost"
          className="ms-auto h-6! px-2! text-xs!"
          disabled={remove.isPending}
          onClick={() => confirm(t("Delete this advert?")) && remove.mutate(undefined, { onError: sayWhy })}
        >
          {t("Delete")}
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
        <Form
          className="mt-2 flex items-end gap-2"
          onSubmit={(days) =>
            change.mutate({ first_day: days.first_day || null, last_day: days.last_day || null }, { onSuccess: () => say(t("Saved")), onError: sayWhy })
          }
        >
          <Field label={t("First day")} name="first_day" type="date" defaultValue={first_day ?? ""} />
          <Field label={t("Last day")} name="last_day" type="date" defaultValue={last_day ?? ""} />
          <Button type="submit" disabled={change.isPending}>
            {t("Save")}
          </Button>
        </Form>
      </details>
    </Card>
  );
}
