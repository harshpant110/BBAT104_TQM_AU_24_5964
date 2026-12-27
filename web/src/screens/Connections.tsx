import { CircleCheck, CircleDashed, CirclePause, Copy, KeyRound, Link2, Check as Tick, Webhook } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, Check, Dialog, dayName, exactly, Field, Foot, Form, Mark, Problem, post, Rows, Skeleton, Switch } from "../ui";
import { many, said, t } from "../words";
import { Box } from "./Settings";

type Word = { value: string; name: string; about?: string };
type Personal = { id: number; name: string; ending: string; used_at: string | null; revoked_at: string | null };
type Key = {
  id: number;
  name: string;
  rights: string[];
  ending: string;
  ends_on: string;
  is_on: boolean;
  used_at: string | null;
  has_ended: boolean;
  made_by: string;
};
type Message = {
  id: number;
  event: string;
  subject: number | null;
  at: string;
  tries: number;
  answer: string;
  arrived_at: string | null;
  next_at: string | null;
};
type Address = { id: number; name: string; url: string; events: string[]; is_on: boolean; messages: Message[] };
type Platform = {
  id: number;
  name: string;
  pays_gst: boolean;
  is_on: boolean;
  link: string;
  came_at: string | null;
  not_taken: { id: number; number: string; why: string; at: string }[];
};
type Way = "POST" | "PUT" | "DELETE";
type Setup = {
  address: string;
  rights: Word[];
  events: Word[];
  personal: Personal[];
  keys: Key[];
  addresses: Address[];
  platforms: Platform[];
  secret?: string;
};

const inAYear = () => new Date(Date.now() + 364 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const copy = (text: string, then: () => void = () => say(t("Copied"))) => void navigator.clipboard?.writeText(text).then(then);
const useSetup = () => useLive<Setup>("connections").data;

// ---------------------------------------------------------------- API keys

export function ApiKeysScreen() {
  const data = useSetup();
  const [adding, setAdding] = useState<"personal" | "keys" | null>(null);
  const [secret, setSecret] = useState("");
  const act = useAct(
    ({ path, body, method = "POST" }: { path: string; body?: object; method?: Way; done?: string }) => call<Setup>(method, `connections/${path}`, body),
    (found) => found.secret && setSecret(found.secret),
  );
  const ask = (question: string, step: Parameters<typeof act.mutate>[0]) =>
    confirm(question) && act.mutate(step, { onSuccess: () => step.done && say(step.done), onError: sayWhy });
  const box = (kind: "personal" | "keys", title: string, about: string, children: ReactNode) => (
    <Box
      title={title}
      about={about}
      side={
        <Button kind="main" size="small" onClick={() => setAdding(kind)}>
          {t("New key")}
        </Button>
      }
    >
      {children}
    </Box>
  );
  const name = (key: { name: string }) => <span className="font-medium">{key.name}</span>;
  const last = (key: { ending: string }) => <span className="font-mono text-xs text-muted-foreground">…{key.ending}</span>;
  const none = (text: string) => <p className="py-6 text-center text-muted-foreground">{text}</p>;
  return (
    <>
      {box(
        "personal",
        t("Personal API keys & MCP"),
        t("Personal access tokens that act as you, with your exact permissions. Use one to connect an MCP client (Claude Desktop, etc.) or any script."),
        <>
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-muted-foreground">
            <p className="font-medium text-foreground">{t("MCP server URL")}</p>
            <code className="mt-1 block overflow-x-auto rounded bg-background/60 p-2 text-xs">{location.origin}/api/mcp</code>
            <p className="mt-2">
              {t("Point your MCP client at that URL with header")} <code>{"Authorization: Bearer <key>"}</code>. {t("See")}{" "}
              <Link to="/docs/api" className="underline">
                {t("API docs")}
              </Link>{" "}
              {t("for the full tool list.")}
            </p>
          </div>
          {!data ? (
            <Skeleton className="h-24" />
          ) : data.personal.length ? (
            <Rows
              bare
              head={[t("Name"), t("Key"), t("Last used"), t("Actions")]}
              right={[3]}
              rows={data.personal.map((key) => [
                name(key),
                last(key),
                <span key="used" className="text-muted-foreground">
                  {key.used_at ? exactly(key.used_at) : t("Never")}
                </span>,
                key.revoked_at ? (
                  <Mark tone="quiet">{t("Revoked")}</Mark>
                ) : (
                  <Button
                    size="small"
                    kind="danger"
                    onClick={() =>
                      ask(t("Revoke “{name}”? Anything using this key stops working immediately.", { name: key.name }), {
                        path: `personal/${key.id}/revoke`,
                        done: t("Key revoked"),
                      })
                    }
                  >
                    {t("Revoke")}
                  </Button>
                ),
              ])}
            />
          ) : (
            none(t("No personal API keys yet."))
          )}
        </>,
      )}
      {box(
        "keys",
        t("Integration API keys"),
        t(
          "Credentials for an external website or system to use RestroFlow as a backend: browse the menu, place orders, and book tables. Not tied to any staff account.",
        ),
        !data ? (
          <Skeleton className="h-24" />
        ) : data.keys.length ? (
          <Rows
            bare
            head={[t("Name"), t("Key"), t("Good until"), t("Permissions"), t("Actions")]}
            right={[4]}
            rows={data.keys.map((key) => [
              name(key),
              last(key),
              <span key="until" className="text-muted-foreground">
                {dayName(key.ends_on)}
              </span>,
              <span key="rights" className="flex flex-wrap gap-1">
                {data.rights
                  .filter((right) => key.rights.includes(right.value))
                  .map((right) => (
                    <Mark key={right.value} tone="quiet">
                      {said(right.name)}
                    </Mark>
                  ))}
              </span>,
              !key.is_on ? (
                <Mark tone="quiet">{t("Revoked")}</Mark>
              ) : key.has_ended ? (
                <Mark tone="quiet">{t("Ended")}</Mark>
              ) : (
                <span className="inline-flex gap-2">
                  <Button
                    size="small"
                    onClick={() =>
                      ask(
                        t("Rotate “{name}”? A new key replaces it; update your website with it, as the old one stops working immediately.", { name: key.name }),
                        { path: `keys/${key.id}/new` },
                      )
                    }
                  >
                    {t("Rotate")}
                  </Button>
                  <Button
                    size="small"
                    kind="danger"
                    onClick={() =>
                      ask(t("Revoke “{name}”? Any external website using this key stops working immediately.", { name: key.name }), {
                        method: "PUT",
                        path: `keys/${key.id}`,
                        body: { name: key.name, rights: key.rights, ends_on: key.ends_on, is_on: false },
                        done: t("Key revoked"),
                      })
                    }
                  >
                    {t("Revoke")}
                  </Button>
                </span>
              ),
            ])}
          />
        ) : (
          none(t("No integration API keys yet."))
        ),
      )}
      {adding && data && (
        <KeyForm
          kind={adding}
          rights={data.rights}
          onDone={(made) => {
            setAdding(null);
            setSecret(made ?? "");
          }}
        />
      )}
      {secret && <NewSecret secret={secret} onClose={() => setSecret("")} />}
    </>
  );
}

function KeyForm({ kind, rights, onDone }: { kind: "personal" | "keys"; rights: Word[]; onDone: (secret?: string) => void }) {
  const make = useAct(
    ({ name, ends_on, ...ticked }: Record<string, string>) =>
      post<Setup>(
        `connections/${kind}`,
        kind === "personal" ? { name } : { name, ends_on, rights: rights.map((right) => right.value).filter((right) => right in ticked) },
      ),
    (found) => onDone(found.secret),
  );
  const { error } = make;
  return (
    <Dialog title={kind === "personal" ? t("New personal API key") : t("New integration API key")} onClose={() => onDone()}>
      <Form
        className="flex flex-col gap-4"
        onSubmit={(values) =>
          kind === "keys" && !rights.some((right) => right.value in values)
            ? say(t("Select at least one permission this key should have"), true)
            : make.mutate(values)
        }
      >
        <Field
          label={t("Name")}
          name="name"
          placeholder={kind === "personal" ? t("e.g. Claude Desktop") : t("e.g. Our website ordering widget")}
          maxLength={40}
          autoComplete="off"
          error={error}
          hint={
            kind === "personal" &&
            t(
              "This key lets an AI client (like Claude Desktop) or any script act as you, with your exact permissions. See the MCP connection details on this page once created.",
            )
          }
        />
        {kind === "keys" && (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 leading-none font-medium">{t("Permissions")}</legend>
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                {rights.map((right) => (
                  <Check key={right.value} name={right.value} label={said(right.name)} hint={said(right.about!)} />
                ))}
              </div>
            </fieldset>
            <details>
              <summary className="cursor-pointer text-muted-foreground">{t("More details")}</summary>
              <div className="mt-3">
                <Field label={t("Good until")} name="ends_on" type="date" defaultValue={inAYear()} error={error} hint={t("Two years at most.")} />
              </div>
            </details>
          </>
        )}
        <Problem error={error} />
        <Actions onClose={() => onDone()} busy={make.isPending} label={make.isPending ? t("Creating…") : t("Create key")} />
      </Form>
    </Dialog>
  );
}

function NewSecret({ secret, onClose }: { secret: string; onClose: () => void }) {
  const [done, setDone] = useState(false);
  return (
    <Dialog
      title={t("API key created")}
      about={t("Copy this key now. For security, it will not be shown again. If you lose it, revoke it and create a new one.")}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
          <code className="flex-1 overflow-x-auto whitespace-nowrap select-all">{secret}</code>
          <Button size="small-icon" aria-label={t("Copy")} onClick={() => copy(secret, () => setDone(true))}>
            {done ? <Tick className="text-primary" aria-hidden /> : <Copy aria-hidden />}
          </Button>
        </div>
        <Foot>
          <Button kind="main" onClick={onClose}>
            {t("Done")}
          </Button>
        </Foot>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- webhooks

export function WebhooksScreen() {
  const data = useSetup();
  const [url, setUrl] = useState("");
  const [about, setAbout] = useState("");
  const [events, setEvents] = useState(["order.paid"]);
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const add = useAct(
    () => post<Setup>("connections/addresses", { url: url.trim(), name: about.trim(), events }),
    (found) => {
      setSecret(found.secret ?? "");
      setUrl("");
      setAbout("");
    },
  );
  const act = useAct(({ method, path, body }: { method: Way; path: string; body?: object }) => call<Setup>(method, `connections/addresses/${path}`, body));
  const test = (id: number) =>
    act.mutate(
      { method: "POST", path: `${id}/test` },
      {
        onSuccess: (found) => {
          const sent = found.addresses.find((one) => one.id === id)?.messages[0];
          say(
            sent?.arrived_at
              ? t("Receiver answered {answer}", { answer: sent.answer })
              : sent?.answer || t("Receiver did not accept the test (it will be retried)"),
            !sent?.arrived_at,
          );
        },
        onError: sayWhy,
      },
    );
  return (
    <>
      <Card className="max-w-3xl gap-4! px-6!">
        <div>
          <h2 className="text-lg font-semibold">{t("Webhooks")}</h2>
          <p className="text-muted-foreground">
            {t(
              "Send signed events to a URL when something happens. Connect accounting, WhatsApp/SMS, payment or delivery tools through an automation service (n8n, Zapier, Make) or your own server.",
            )}
          </p>
        </div>
        {secret && (
          <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
            <p className="font-medium">{t("Signing secret: copy it now, it won’t be shown again")}</p>
            <p className="mt-1 font-mono text-xs break-all select-all">{secret}</p>
            <div className="mt-2 flex gap-2">
              <Button size="small" onClick={() => copy(secret)}>
                {t("Copy")}
              </Button>
              <Button size="small" kind="main" onClick={() => setSecret("")}>
                {t("Done")}
              </Button>
            </div>
          </div>
        )}
        <Form className="flex flex-col gap-3" onSubmit={() => add.mutate(undefined, { onError: sayWhy })}>
          <input
            className="control"
            aria-label={t("Address")}
            type="url"
            placeholder="https://example.com/restroflow-hook"
            maxLength={300}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          {add.error?.fields.url && <p className="text-destructive">{said(add.error.fields.url)}</p>}
          <input
            className="control"
            aria-label={t("Description")}
            placeholder={t("Description (optional)")}
            maxLength={40}
            value={about}
            onChange={(event) => setAbout(event.target.value)}
          />
          <div className="flex flex-wrap gap-1.5">
            {data?.events.map((event) => (
              <button
                key={event.value}
                type="button"
                title={said(event.name)}
                aria-pressed={events.includes(event.value)}
                className="rounded-full border border-border px-3 py-1 font-mono text-xs text-muted-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                onClick={() => setEvents(events.includes(event.value) ? events.filter((one) => one !== event.value) : [...events, event.value])}
              >
                {event.value}
              </button>
            ))}
          </div>
          <div>
            <Button kind="main" type="submit" disabled={!url.trim() || !events.length || add.isPending}>
              {t("Add webhook")}
            </Button>
          </div>
        </Form>
      </Card>

      <Card className="max-w-3xl gap-0! divide-y divide-border px-2!">
        {!data ? (
          <Skeleton className="m-4 h-12" />
        ) : data.addresses.length ? (
          data.addresses.map((one) => (
            <div key={one.id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className={`truncate font-mono ${one.is_on ? "" : "text-muted-foreground line-through"}`}>{one.url}</p>
                  <p className="text-xs text-muted-foreground">{[one.events.join(", "), one.name].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex gap-2">
                  <Button size="small" disabled={act.isPending} onClick={() => test(one.id)}>
                    {t("Send test")}
                  </Button>
                  <Button size="small" aria-expanded={open === one.id} onClick={() => setOpen(open === one.id ? null : one.id)}>
                    {t("Log")}
                  </Button>
                  <Button
                    size="small"
                    onClick={() =>
                      act.mutate(
                        { method: "PUT", path: `${one.id}`, body: { name: one.name, url: one.url, events: one.events, is_on: !one.is_on } },
                        { onError: sayWhy },
                      )
                    }
                  >
                    {one.is_on ? t("Pause") : t("Resume")}
                  </Button>
                  <Button
                    size="small"
                    onClick={() => confirm(t("Delete this webhook?")) && act.mutate({ method: "DELETE", path: `${one.id}` }, { onError: sayWhy })}
                  >
                    {t("Delete")}
                  </Button>
                </div>
              </div>
              {open === one.id && <Sent messages={one.messages} />}
            </div>
          ))
        ) : (
          <p className="p-6 text-center text-muted-foreground">{t("No webhooks yet.")}</p>
        )}
      </Card>

      <Card className="max-w-3xl gap-1! px-6! text-muted-foreground">
        <p className="font-medium text-foreground">{t("Verifying a request")}</p>
        <p>
          {t("Each request follows the Standard Webhooks rules, for which most languages have a library. The header")} <code>webhook-signature</code>{" "}
          {t("holds")} <code>v1,</code> {t("and the HMAC-SHA256 of")} <code>{"{webhook-id}.{webhook-timestamp}.{raw body}"}</code>{" "}
          {t(
            "with your signing secret, written in base64. Reject anything older than five minutes. Failed deliveries are retried up to 6 times (1 min, 5 min, 30 min, 2 h, 12 h). Respond with any 2xx to accept.",
          )}
        </p>
      </Card>
    </>
  );
}

function Sent({ messages }: { messages: Message[] }) {
  const again = useAct((id: number) => post(`connections/messages/${id}/again`));
  if (!messages.length) return <p className="text-xs text-muted-foreground">{t("Nothing sent yet.")}</p>;
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {messages.map((message) => {
        const [state, tone] = message.arrived_at
          ? [t("Arrived"), "text-success"]
          : message.tries && !message.next_at
            ? [t("Failed"), "text-destructive"]
            : [t("Waiting"), "text-muted-foreground"];
        return (
          <li key={message.id} className="flex flex-wrap justify-between gap-2">
            <span className="font-mono">{message.event}</span>
            <span className={tone} title={exactly(message.at)}>
              {[state, many(message.tries, "{n} attempt", "{n} attempts"), !message.arrived_at && message.answer].filter(Boolean).join(" · ")}
              {!message.arrived_at && message.tries > 0 && (
                <button type="button" className="ms-2 underline" disabled={again.isPending} onClick={() => again.mutate(message.id, { onError: sayWhy })}>
                  {t("Send again")}
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- integrations

export function IntegrationsScreen() {
  const data = useSetup();
  const links = [
    {
      to: "/settings/webhooks",
      icon: Webhook,
      title: t("Outgoing webhooks"),
      about: t("Send signed order and reservation events to your own systems, with delivery history and retries."),
    },
    {
      to: "/settings/api-keys",
      icon: KeyRound,
      title: t("API access"),
      about: t("Create scoped, expiring API keys so your website or other software can place and read orders."),
    },
  ];
  return (
    <>
      {!!data?.platforms.length && (
        <section className="flex flex-col gap-3">
          <h2 className="text-[20px] font-medium">{t("Food delivery platforms")}</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {data.platforms.map((one) => (
              <PlatformCard key={one.id} platform={one} />
            ))}
          </div>
        </section>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-[20px] font-medium">{t("Automation, webhooks and custom API")}</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {links.map(({ to, icon: Icon, title, about }) => (
            <Link
              key={to}
              to={to}
              className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-5 text-sm transition outline-none hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <h3 className="text-[18px] font-medium">{title}</h3>
                <p className="text-muted-foreground">{about}</p>
                <span className="mt-2 inline-block font-medium text-primary group-hover:underline">{t("Open")}</span>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Link2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t(
          "Food delivery platforms are outside RestroFlow's current scope, and accounting, marketing and messaging connectors are not built yet, so they are not listed here.",
        )}
      </p>
    </>
  );
}

/** Only for a delivery app that was connected before. */
function PlatformCard({ platform }: { platform: Platform }) {
  const [shown, setShown] = useState<"" | "form" | "log">("");
  const [secret, setSecret] = useState("");
  const act = useAct(
    ({ method, path = "", body }: { method: Way; path?: string; body?: object }) => call<Setup>(method, `connections/platforms/${platform.id}${path}`, body),
    (found) => {
      if (found.secret) setSecret(found.secret);
      else setShown((now) => (now === "form" ? "" : now));
    },
  );
  const { name, pays_gst, is_on, link, came_at, not_taken } = platform;
  const [state, Icon, tone] = !is_on
    ? [t("Disabled"), CirclePause, "text-muted-foreground"]
    : came_at
      ? [t("Connected"), CircleCheck, "text-success"]
      : [t("Not connected"), CircleDashed, "text-muted-foreground"];
  return (
    <Card className="px-5!">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[18px] font-medium">{name}</h3>
          <p className="text-muted-foreground">{pays_gst ? t("It pays the GST on your food.") : t("You pay the GST.")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {is_on ? t("Enabled") : t("Disabled")}
          <Switch
            label={name}
            on={is_on}
            disabled={act.isPending}
            onChange={(on) => act.mutate({ method: "PUT", body: { name, pays_gst, is_on: on } }, { onError: sayWhy })}
          />
        </div>
      </div>
      <span className={`inline-flex items-center gap-1.5 font-medium ${tone}`}>
        <Icon className="size-4" aria-hidden />
        {state}
      </span>
      <details className="rounded-lg border border-border bg-secondary/40 p-3 text-xs">
        <summary className="cursor-pointer font-medium">{t("Webhook setup")}</summary>
        <div className="mt-2 flex items-center gap-2">
          <code className="min-w-0 flex-1 rounded bg-background px-2 py-1 break-all">{link}</code>
          <Button size="small" onClick={() => copy(link)}>
            <Copy aria-hidden />
            {t("Copy")}
          </Button>
        </div>
      </details>
      <p className="text-xs text-muted-foreground">
        {t("Last success:")} <span className="text-foreground">{came_at ? exactly(came_at) : t("Never")}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="small" kind="main" onClick={() => setShown("form")}>
          {t("Configure")}
        </Button>
        <Button size="small" kind="ghost" aria-expanded={shown === "log"} onClick={() => setShown(shown === "log" ? "" : "log")}>
          {t("Activity")}
        </Button>
        <Button
          size="small"
          kind="ghost"
          className="text-destructive"
          disabled={act.isPending}
          onClick={() =>
            confirm(t("Disconnect {name}? The saved credentials and activity log are deleted.", { name })) &&
            act.mutate({ method: "DELETE" }, { onError: sayWhy })
          }
        >
          {t("Disconnect")}
        </Button>
      </div>
      {shown === "log" && (
        <ul className="flex max-h-48 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
          {!not_taken.length && <li className="p-2 text-muted-foreground">{t("No activity yet.")}</li>}
          {not_taken.map((one) => (
            <li key={one.id} className="flex gap-2 p-2">
              <span className="shrink-0 text-muted-foreground">{exactly(one.at)}</span>
              <span className="min-w-0 break-words">
                {one.number}: {said(one.why)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {shown === "form" && (
        <Dialog title={t("Configure {name}", { name })} onClose={() => setShown("")}>
          <Form
            className="flex flex-col gap-4"
            onSubmit={(values) => act.mutate({ method: "PUT", body: { name: values.name, pays_gst: "pays_gst" in values, is_on } })}
          >
            <Field label={t("Name")} name="name" defaultValue={name} maxLength={40} autoComplete="off" error={act.error} />
            <Check
              name="pays_gst"
              label={t("The app pays the GST on your food")}
              hint={t(
                "So the law says for restaurant service sold through an app, section 9(5). Your bill then holds no GST for it, and the app writes the guest's invoice. Packaged goods with their own HSN code keep their GST.",
              )}
              defaultChecked={pays_gst}
            />
            <div>
              <Button size="small" disabled={act.isPending} onClick={() => act.mutate({ method: "POST", path: "/new" })}>
                {t("Generate secret")}
              </Button>
            </div>
            <Problem error={act.error} />
            <Actions onClose={() => setShown("")} busy={act.isPending} label={t("Save")} />
          </Form>
        </Dialog>
      )}
      {secret && <NewSecret secret={secret} onClose={() => setSecret("")} />}
    </Card>
  );
}
