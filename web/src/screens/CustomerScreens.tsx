import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Section, when } from "../ui";
import { Saved } from "./Rules";
import { t } from "../words";

type Screen = { id: number; name: string; is_on: boolean; seen_at: string | null; link: string; qr: string };
type Advert = { id: number; kind: "picture" | "video"; url: string; text: string; seconds: number; fills: boolean; screen_id: number | null; first_day: string | null; last_day: string | null; is_on: boolean };
type Setup = { screens: Screen[]; adverts: Advert[]; rules: { screen_idle_seconds: number; screen_thanks_seconds: number } };

/** The screens that face the guests at the tills, and what they show while nobody orders. */
export function CustomerScreensScreen() {
  const { data, error } = useLive<Setup>("customer-screens/setup");
  const [open, setOpen] = useState<{ screen: Screen | null } | { advert: Advert } | null>(null);
  const add = useAct(async (files: File[]) => {
    for (const file of files) await post(`adverts/${file.type.startsWith("video/") ? "video" : "picture"}`, file);
  });
  const sort = useAct((ids: number[]) => post("adverts/sort", { ids }));
  const save = useAct((values: Record<string, string>) => call("PUT", "customer-screens/rules", values));
  if (!data) return <Loading error={error} />;
  const forward = (i: number) => {
    const ids = data.adverts.map((advert) => advert.id);
    [ids[i - 1], ids[i]] = [ids[i]!, ids[i - 1]!];
    sort.mutate(ids);
  };
  const names = new Map(data.screens.map((screen) => [screen.id, screen.name]));
  return (
    <>
      <PageHead title={t("Customer screens")}>
        <Button kind="main" onClick={() => setOpen({ screen: null })}>
          {t("Add a screen")}
        </Button>
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">
        {t("A tablet or monitor beside the till that faces the guests. It shows the order while it is typed, the total with the UPI code, and a thank-you. The cashier says under My account which screen stands beside their till.")}
      </p>
      <Section title={t("Screens")}>
        <p className="mb-3 max-w-2xl text-quiet">{t("Touch the screen once after you open it. Then it rings when a payment has arrived.")}</p>
        {data.screens.length === 0 ? (
          <p className="text-quiet">{t("No screen yet.")}</p>
        ) : (
          <ul className="max-w-2xl divide-y divide-line rounded-lg border border-line bg-panel">
            {data.screens.map((screen) => (
              <li key={screen.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span>
                  <span className="font-semibold">{screen.name}</span> {!screen.is_on && <Mark tone="quiet">{t("Off")}</Mark>}
                  <span className="block text-base text-quiet">{screen.seen_at ? t("Last used {seen_at}", { seen_at: when(screen.seen_at) }) : t("Not opened yet")}</span>
                </span>
                <Button onClick={() => setOpen({ screen })} aria-label={t("Address and name of {name}", { name: screen.name })}>
                  {t("Address and name")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("Pictures and videos")}>
        <p className="mb-3 max-w-2xl text-quiet">{t("They play one after the other while nobody orders. Videos up to 60 MB, MP4 or WebM, always without sound.")}</p>
        <label className="mb-4 inline-flex min-h-11 cursor-pointer items-center rounded-md border border-line px-4 font-medium hover:bg-raised has-focus-visible:outline-2">
          {add.isPending ? t("Adding…") : t("Add pictures or videos")}
          <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" multiple disabled={add.isPending} onChange={(event) => { add.mutate([...(event.target.files ?? [])]); event.target.value = ""; }} />
        </label>
        <Problem error={add.error ?? sort.error} />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.adverts.map((advert, i) => (
            <li key={advert.id} className={advert.is_on ? "" : "opacity-60"}>
              {advert.kind === "picture" ? (
                <img src={advert.url} alt={advert.text} className="aspect-video w-full rounded-md bg-black object-contain" />
              ) : (
                <video src={advert.url} controls muted preload="metadata" className="aspect-video w-full rounded-md bg-black" aria-label={advert.text || t("Video")} />
              )}
              <p className="my-2 text-base text-quiet">
                {[advert.is_on ? "" : t("Off"), advert.text, advert.screen_id ? names.get(advert.screen_id) : t("Every screen"), advert.first_day && t("from {first_day}", { first_day: advert.first_day }), advert.last_day && t("until {last_day}", { last_day: advert.last_day })].filter(Boolean).join(" · ")}
              </p>
              <div className="flex gap-2">
                <Button className="!px-3" disabled={i === 0 || sort.isPending} aria-label={t("Play this one earlier")} onClick={() => forward(i)}>
                  ←
                </Button>
                <Button className="flex-1" onClick={() => setOpen({ advert })}>
                  {t("Change")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </Section>
      <Section title={t("Times")}>
        <Form className="grid max-w-md gap-5" onSubmit={(values) => save.mutate(values)}>
          <Field label={t("Seconds without an order until the pictures begin")} name="screen_idle_seconds" type="number" min={10} max={3600} defaultValue={data.rules.screen_idle_seconds} error={save.error} />
          <Field label={t("Seconds the thank-you stays")} name="screen_thanks_seconds" type="number" min={3} max={60} defaultValue={data.rules.screen_thanks_seconds} error={save.error} />
          <Problem error={save.error} />
          <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
        </Form>
      </Section>
      {open && "screen" in open && <ScreenForm screen={data.screens.find((one) => one.id === open.screen?.id) ?? null} onClose={() => setOpen(null)} />}
      {open && "advert" in open && <AdvertForm advert={open.advert} screens={data.screens} onClose={() => setOpen(null)} />}
    </>
  );
}

function ScreenForm({ screen, onClose }: { screen: Screen | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { name: values.name, is_on: !screen || "is_on" in values };
    return screen ? call("PUT", `customer-screens/${screen.id}`, body) : post("customer-screens", body);
  }, onClose);
  const renew = useAct(() => post(`customer-screens/${screen!.id}/new-address`));
  const remove = useAct(() => call("DELETE", `customer-screens/${screen!.id}`), onClose);
  return (
    <Dialog title={screen ? screen.name : t("Add a screen")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {screen && (
          <div className="grid justify-items-center gap-3 text-center">
            <img src={screen.qr} alt={t("Code with the address of this screen")} className="w-48 rounded-lg bg-white p-2" />
            <p>
              {t("Open this address on the screen, once:")}
              <a href={screen.link} target="_blank" rel="noreferrer" className="block break-all text-accent underline">
                {screen.link}
              </a>
            </p>
            <Button disabled={renew.isPending} onClick={() => renew.mutate()}>
              {t("Give it a new address")}
            </Button>
            <p className="text-base text-quiet">{t("Whoever has the address sees what the screen shows. A new one stops the old one.")}</p>
          </div>
        )}
        <Field label={t("Name")} name="name" defaultValue={screen?.name} maxLength={60} autoComplete="off" error={save.error} hint={t("For example: Counter 1.")} />
        {screen && <Check name="is_on" label={t("Switched on")} defaultChecked={screen.is_on} />}
        <Problem error={save.error ?? renew.error ?? remove.error} />
        <Actions onClose={onClose} busy={save.isPending} label={screen ? t("Save") : t("Add")} />
        {screen && (
          <Button kind="danger" className="justify-self-start" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this screen")}
          </Button>
        )}
      </Form>
    </Dialog>
  );
}

function AdvertForm({ advert, screens, onClose }: { advert: Advert; screens: Screen[]; onClose: () => void }) {
  const save = useAct(
    ({ text, screen_id, first_day, last_day, seconds, ...values }: Record<string, string>) =>
      call("PUT", `adverts/${advert.id}`, { text, screen_id: Number(screen_id) || null, first_day: first_day || null, last_day: last_day || null, seconds: seconds ?? advert.seconds, fills: "fills" in values, is_on: "is_on" in values }),
    onClose,
  );
  const remove = useAct(() => call("DELETE", `adverts/${advert.id}`), onClose);
  return (
    <Dialog title={advert.kind === "picture" ? t("This picture") : t("This video")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Text over it (optional)")} name="text" maxLength={120} defaultValue={advert.text} autoComplete="off" error={save.error} />
        <Choice label={t("Where")} name="screen_id" defaultValue={advert.screen_id ?? ""}>
          <option value="">{t("Every screen")}</option>
          {screens.map((screen) => (
            <option key={screen.id} value={screen.id}>
              {t("Only {name}", { name: screen.name })}
            </option>
          ))}
        </Choice>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("First day (optional)")} name="first_day" type="date" defaultValue={advert.first_day ?? ""} error={save.error} />
          <Field label={t("Last day (optional)")} name="last_day" type="date" defaultValue={advert.last_day ?? ""} error={save.error} />
        </div>
        {advert.kind === "picture" && <Field label={t("Seconds")} name="seconds" type="number" min={3} max={120} defaultValue={advert.seconds} error={save.error} />}
        <Check name="fills" label={t("Fill the whole screen")} hint={t("Edges that do not fit are cut off. Without this all of it shows, with black beside it.")} defaultChecked={advert.fills} />
        <Check name="is_on" label={t("Play it")} defaultChecked={advert.is_on} />
        <Problem error={save.error ?? remove.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        <Button kind="danger" className="justify-self-start" disabled={remove.isPending} onClick={() => remove.mutate()}>
          {t("Remove it")}
        </Button>
      </Form>
    </Dialog>
  );
}

