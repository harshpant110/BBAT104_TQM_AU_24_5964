import { type ReactNode, useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, clock, dayName, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Section, when } from "../ui";
import { said, t } from "../words";

type Word = { value: string; name: string };
type Key = { id: number; name: string; rights: string[]; ending: string; ends_on: string; is_on: boolean; used_at: string | null; has_ended: boolean; made_by: string };
type Message = { id: number; event: string; subject: number | null; at: string; tries: number; answer: string; arrived_at: string | null; next_at: string | null };
type Address = { id: number; name: string; url: string; events: string[]; is_on: boolean; messages: Message[] };
type Platform = { id: number; name: string; pays_gst: boolean; is_on: boolean; link: string };
type Setup = { address: string; rights: Word[]; events: Word[]; keys: Key[]; addresses: Address[]; platforms: Platform[]; secret?: string };
type Kind = "keys" | "addresses" | "platforms";
type Open = { kind: Kind; id: number | null };

const picked = (words: Word[], values: Record<string, string>) => words.filter((word) => word.value in values).map((word) => word.value);
const names = (words: Word[], chosen: string[]) => words.filter((word) => chosen.includes(word.value)).map((word, i) => (i ? said(word.name).toLowerCase() : said(word.name))).join(", ");
const inAYear = () => new Date(Date.now() + 364 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Other software: what may come in, who is told what, and orders from delivery apps. */
export function ConnectionsScreen() {
  const { data, error } = useLive<Setup>("connections");
  const [open, setOpen] = useState<Open | null>(null);
  const [history, setHistory] = useState<number | null>(null);
  const [secret, setSecret] = useState("");
  if (!data) return <Loading error={error} />;
  const close = (found?: unknown) => {
    setOpen(null);
    setSecret((found as Setup | undefined)?.secret ?? "");
  };
  const row = (kind: Kind, id: number, name: string, mark: ReactNode, about: ReactNode, more?: ReactNode) => (
    <li key={id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <span className="min-w-0 flex-1 basis-64">
        <span className="font-semibold">{name}</span> {mark}
        <span className="block text-base break-words text-quiet">{about}</span>
      </span>
      <span className="flex flex-wrap gap-2">
        {more}
        <Button aria-label={t("Change {name}", { name })} onClick={() => setOpen({ kind, id })}>
          {t("Change")}
        </Button>
      </span>
    </li>
  );
  const list = "divide-y divide-line rounded-lg border border-line bg-panel";
  const part = (kind: Kind, title: string, add: string, about: string, none: string, rows: ReactNode[]) => (
    <Section title={title}>
      <p className="mb-3 text-quiet">{about}</p>
      {rows.length ? <ul className={list}>{rows}</ul> : <p>{none}</p>}
      <Button className="mt-3" onClick={() => setOpen({ kind, id: null })}>
        {add}
      </Button>
    </Section>
  );
  const watched = data.addresses.find((one) => one.id === history);
  return (
    <>
      <PageHead title={t("Connections")} />
      <div className="grid max-w-3xl gap-8">
        {part(
          "keys",
          t("Keys for other software"),
          t("Make a key"),
          t("With a key, another program can do here what you allow, such as reading the menu or making orders. Prices always come from your own menu."),
          t("No key yet."),
          data.keys.map((key) =>
            row(
              "keys",
              key.id,
              key.name,
              key.has_ended ? <Mark tone="bad">{t("Ended")}</Mark> : key.is_on ? null : <Mark tone="quiet">{t("Off")}</Mark>,
              <>
                {t("{rights}. Ends with “{ending}”, good until {ends_on}. {never}", { rights: names(data.rights, key.rights), ending: key.ending, ends_on: dayName(key.ends_on), never: key.used_at ? t("Last used {used_at}.", { used_at: when(key.used_at) }) : t("Never used.") })}
              </>,
            ),
          ),
        )}
        {part(
          "addresses",
          t("Messages to other systems"),
          t("Add an address"),
          t("Within a minute, another system learns that something happened here. Messages are signed, hold no names or phone numbers, and are tried six times over about 15 hours."),
          t("No address yet."),
          data.addresses.map((one) =>
            row(
              "addresses",
              one.id,
              one.name,
              !one.is_on ? <Mark tone="quiet">{t("Off")}</Mark> : one.messages.some((message) => message.tries >= 3 && !message.arrived_at) ? <Mark tone="bad">{t("Messages missed")}</Mark> : null,
              <>
                {one.url}
                <span className="block">{names(data.events, one.events)}</span>
              </>,
              <Button aria-label={t("Messages to {name}", { name: one.name })} onClick={() => setHistory(one.id)}>
                {t("Messages")}
              </Button>,
            ),
          ),
        )}
        {part(
          "platforms",
          t("Orders from delivery apps"),
          t("Add a delivery app"),
          t("Zomato, Swiggy or a program in between can send orders here. They wait under Guest orders until somebody accepts them. An order with a dish that is not on your menu is not taken, and you see why."),
          t("No delivery app yet."),
          data.platforms.map((one) =>
            row(
              "platforms",
              one.id,
              one.name,
              one.is_on ? null : <Mark tone="quiet">{t("Off")}</Mark>,
              <>
                {t("Sends to")} <code className="break-all">{one.link}</code>. {one.pays_gst ? t("It pays the GST on your food.") : t("You pay the GST.")}
              </>,
            ),
          ),
        )}
      </div>
      {open?.kind === "keys" && <KeyForm key={open.id} setup={data} row={data.keys.find((one) => one.id === open.id)} onDone={close} />}
      {open?.kind === "addresses" && <AddressForm key={open.id} setup={data} row={data.addresses.find((one) => one.id === open.id)} onDone={close} />}
      {open?.kind === "platforms" && <PlatformForm key={open.id} row={data.platforms.find((one) => one.id === open.id)} onDone={close} />}
      {watched && <History address={watched} onClose={() => setHistory(null)} />}
      {secret && (
        <Dialog title={t("Copy this now")} onClose={() => setSecret("")}>
          <div className="grid gap-4">
            <p>{t("It is shown only this once. Whoever has it can use it, so send it to nobody by email or chat.")}</p>
            <code className="rounded-md border border-line p-3 break-all select-all">{secret}</code>
            <div className="flex flex-wrap justify-end gap-3">
              {navigator.clipboard && <Button onClick={() => void navigator.clipboard.writeText(secret)}>{t("Copy")}</Button>}
              <Button kind="main" onClick={() => setSecret("")}>
                {t("I have it")}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

type Done = (found?: unknown) => void;

/** What every connection can do: be saved, get a new secret, and go. */
function Connection({ kind, row, title, newSecret, body, children, onDone }: { kind: Kind; row?: { id: number; name: string; is_on: boolean }; title: string; newSecret: string; body: (values: Record<string, string>) => object; children: (error: unknown) => ReactNode; onDone: Done }) {
  const path = `connections/${kind}`;
  const save = useAct((values: Record<string, string>) => {
    const all = { name: values.name, is_on: !row || "is_on" in values, ...body(values) };
    return row ? call<Setup>("PUT", `${path}/${row.id}`, all) : post<Setup>(path, all);
  }, onDone);
  const renew = useAct(() => post<Setup>(`${path}/${row!.id}/new`), onDone);
  const remove = useAct(() => call<Setup>("DELETE", `${path}/${row!.id}`), () => onDone());
  return (
    <Dialog title={row ? row.name : title} onClose={() => onDone()}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={row?.name} maxLength={40} autoComplete="off" error={save.error} />
        {children(save.error)}
        {row && <Check name="is_on" label={t("Switched on")} defaultChecked={row.is_on} />}
        <Problem error={save.error ?? renew.error ?? remove.error} />
        <Actions onClose={() => onDone()} busy={save.isPending} label={row ? t("Save") : t("Add")} />
        {row && (
          <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
            <Button disabled={renew.isPending} onClick={() => renew.mutate()}>
              {newSecret}
            </Button>
            <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t("Remove")}
            </Button>
          </div>
        )}
      </Form>
    </Dialog>
  );
}

function KeyForm({ setup, row, onDone }: { setup: Setup; row?: Key; onDone: Done }) {
  return (
    <Connection kind="keys" row={row} title={t("Make a key")} newSecret={t("New key, the old one stops")} body={(values) => ({ rights: picked(setup.rights, values), ends_on: values.ends_on })} onDone={onDone}>
      {(error) => (
        <>
          <fieldset>
            <legend className="font-medium">{t("What it may do")}</legend>
            {setup.rights.map((right) => (
              <Check key={right.value} name={right.value} label={said(right.name)} defaultChecked={row?.rights.includes(right.value)} />
            ))}
          </fieldset>
          <Field label={t("Good until")} name="ends_on" type="date" defaultValue={row?.ends_on ?? inAYear()} error={error as never} hint={t("Two years at most.")} />
          <p className="text-base text-quiet">
            {t("The program sends it to")} <code className="break-all">{t("{address}/api/connect/…", { address: setup.address })}</code> {t("in the header")} <code>{t("Authorization: Bearer")}</code>{t(". The file docs/connections.md lists every call.")}
          </p>
        </>
      )}
    </Connection>
  );
}

function AddressForm({ setup, row, onDone }: { setup: Setup; row?: Address; onDone: Done }) {
  return (
    <Connection kind="addresses" row={row} title={t("Add an address")} newSecret={t("New secret, the old one stops")} body={(values) => ({ url: values.url, events: picked(setup.events, values) })} onDone={onDone}>
      {(error) => (
        <>
          <Field label={t("Address")} name="url" type="url" defaultValue={row?.url ?? "https://"} maxLength={300} autoComplete="off" error={error as never} hint={t("On the internet, with https. Never inside your own network.")} />
          <fieldset>
            <legend className="font-medium">{t("Tell it when")}</legend>
            {setup.events.map((event) => (
              <Check key={event.value} name={event.value} label={said(event.name)} defaultChecked={row?.events.includes(event.value) ?? true} />
            ))}
          </fieldset>
        </>
      )}
    </Connection>
  );
}

function PlatformForm({ row, onDone }: { row?: Platform; onDone: Done }) {
  return (
    <Connection kind="platforms" row={row} title={t("Add a delivery app")} newSecret={t("New secret, the old one stops")} body={(values) => ({ pays_gst: "pays_gst" in values })} onDone={onDone}>
      {() => (
        <Check
          name="pays_gst"
          label={t("The app pays the GST on your food")}
          hint={t("So the law says for restaurant service sold through an app, section 9(5). Your bill then holds no GST for it, and the app writes the guest's invoice. Packaged goods with their own HSN code keep their GST.")}
          defaultChecked={row?.pays_gst ?? true}
        />
      )}
    </Connection>
  );
}

function History({ address, onClose }: { address: Address; onClose: () => void }) {
  const test = useAct(() => post(`connections/addresses/${address.id}/test`));
  const again = useAct((id: number) => post(`connections/messages/${id}/again`));
  return (
    <Dialog title={t("Messages to {name}", { name: address.name })} onClose={onClose} wide>
      <div className="grid gap-4">
        <Button className="justify-self-start" disabled={test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? t("Sending…") : t("Send a test")}
        </Button>
        <Problem error={test.error ?? again.error} />
        {address.messages.length === 0 ? (
          <p className="text-quiet">{t("Nothing was sent yet.")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {address.messages.map((message) => (
              <li key={message.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  {message.event}
                  {message.subject && ` (${message.subject})`} {message.arrived_at ? <Mark tone="good">{t("Arrived")}</Mark> : message.tries ? <Mark tone="bad">{t("Failed")}</Mark> : <Mark tone="quiet">{t("Waiting")}</Mark>}
                  <span className="block text-base text-quiet">
                    {when(message.at)}
                    {message.answer && `. ${message.answer}`}
                    {message.tries > 1 && t(" after {tries} tries", { tries: message.tries })}
                    {message.next_at && message.tries > 0 && t(". Next try at {next_at}", { next_at: clock(message.next_at) })}
                  </span>
                </span>
                {!message.arrived_at && message.tries > 0 && (
                  <Button disabled={again.isPending} onClick={() => again.mutate(message.id)}>
                    {t("Send again")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <Button className="justify-self-end" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </Dialog>
  );
}

