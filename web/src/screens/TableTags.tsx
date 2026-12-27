import { type ReactNode, useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Button, Card, Choice, Dialog, Field, Foot, Form, Loading, Mark, Problem, post, Switch, TextArea, when } from "../ui";
import { said, t } from "../words";

type Tag = {
  id: number;
  table_id: number;
  table: string;
  name: string;
  is_on: boolean;
  off_reason: string;
  number: string;
  count: number;
  tapped_at: string | null;
  is_secure: boolean;
  key_version: number;
  replaces: boolean;
};
type Setup = {
  tag_ordering: boolean;
  tags_open_tables: boolean;
  table_ordering: boolean;
  tags: Tag[];
  tables: { id: number; name: string; section: string }[];
};
type Doing = "write" | "test" | "log" | "keys" | "replace" | "off";

/** How guests start to order at a table: with the code on the staff screen, or by holding their phone to a tag. */
export function TableTagsScreen() {
  const { data, error } = useLive<Setup>("table-tags");
  const [open, setOpen] = useState<{ tag: Tag; doing: Doing } | null>(null);
  const save = useAct((rules: Partial<Setup>) =>
    call("PUT", "table-tags/rules", { tag_ordering: data!.tag_ordering, tags_open_tables: data!.tags_open_tables, ...rules }),
  );
  const add = useAct(
    (values: Record<string, string>) =>
      post<Setup & { id: number }>("table-tags", { table_id: Number(values.table_id), name: values.name, is_secure: values.kind === "secure" }),
    (made) => setOpen({ tag: made.tags.find((tag) => tag.id === made.id)!, doing: "write" }),
  );
  if (!data) return <Loading error={error} />;
  const rule = (title: string, about: string, on: boolean, locked: boolean, change: (on: boolean) => Partial<Setup>) => (
    <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{about}</p>
      </div>
      <Switch label={title} on={on} disabled={locked || save.isPending} onChange={(next) => save.mutate(change(next), { onError: sayWhy })} />
    </div>
  );
  const close = () => setOpen(null);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] leading-normal">{t("Table ordering mode")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Choose how guests start ordering at a table. The simple way needs nothing extra; NFC tags are optional.")}
        </p>
      </div>
      {!data.table_ordering && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          {t("Ordering at the table is switched off, so tags do nothing yet. The Owner switches it on under Settings, Customer experience.")}
        </p>
      )}
      <Card className="gap-4">
        <div className="flex items-center gap-2">
          <Mark tone="accent">{data.tags_open_tables && data.tag_ordering ? t("Advanced") : t("Basic")}</Mark>
          <span className="text-muted-foreground">
            {data.tags_open_tables && data.tag_ordering
              ? t("Guests can tap a secure tag; the first order opens the table.")
              : t("Guests scan the table QR and enter the table code staff give them.")}
          </span>
        </div>
        {rule(
          t("Secure NFC tags"),
          t(
            "Guests tap the card on the table with their own phone. Needs NTAG 424 DNA tags; ordinary cards stay as low-security QR links. Works over the guest’s mobile data, no restaurant Wi-Fi.",
          ),
          data.tag_ordering,
          data.tag_ordering && data.tags_open_tables,
          (tag_ordering) => ({ tag_ordering }),
        )}
        {rule(
          t("Open and close tables automatically"),
          t(
            "The first valid guest order opens the table; settling the last order closes it. Staff no longer open tables by hand. An unpaid table is never closed by a timer. Needs secure NFC tags.",
          ),
          data.tags_open_tables,
          !data.tag_ordering,
          (tags_open_tables) => ({ tags_open_tables }),
        )}
        <p className="text-xs text-muted-foreground">{t("Turning these off never deletes anything: tags, taps and past sessions are kept.")}</p>
      </Card>
      {data.tag_ordering && (
        <>
          <Card className="block">
            <Form key={data.tags.length} className="grid gap-3 sm:grid-cols-[1fr_1fr_9rem_auto] sm:items-end" onSubmit={(values) => add.mutate(values)}>
              <Choice label={t("Table")} name="table_id" defaultValue="" error={add.error}>
                <option value="">{t("Choose…")}</option>
                {data.tables.map((table) => (
                  <option key={table.id} value={table.id}>
                    {table.section ? t("{floor} · Table {name}", { floor: table.section, name: table.name }) : t("Table {name}", { name: table.name })}
                  </option>
                ))}
              </Choice>
              <Field label={t("Label (optional)")} name="name" maxLength={40} autoComplete="off" placeholder={t("Window side")} error={add.error} />
              <Choice label={t("Type")} name="kind">
                <option value="secure">{t("Secure (NTAG 424)")}</option>
                <option value="basic">{t("Ordinary card")}</option>
              </Choice>
              <Button kind="main" type="submit" disabled={add.isPending}>
                {add.isPending ? t("Adding…") : t("Add tag")}
              </Button>
            </Form>
            <Problem error={add.error} />
          </Card>
          {!data.tags.length ? (
            <Card className="py-10 text-center text-muted-foreground">
              {t("No tags yet. Add one above, write it with an NTAG 424 DNA tool, then press Test tap.")}
            </Card>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.tags.map((tag) => (
                <li key={tag.id}>
                  <OneTag tag={tag} onDo={(doing) => setOpen({ tag, doing })} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {open?.doing === "write" && <WriteTag tag={open.tag} onClose={close} />}
      {open?.doing === "test" && <TestTap onClose={close} />}
      {open?.doing === "log" && <TapLog tag={open.tag} onClose={close} />}
      {open && ["keys", "replace", "off"].includes(open.doing) && (
        <ChangeTag tag={open.tag} doing={open.doing as "keys"} onClose={close} onWrite={(tag) => setOpen({ tag, doing: "write" })} />
      )}
    </div>
  );
}

function OneTag({ tag, onDo }: { tag: Tag; onDo: (doing: Doing) => void }) {
  const on = useAct(() => call("PUT", `table-tags/${tag.id}`, { name: tag.name, is_on: true }));
  const facts: [string, ReactNode][] = [
    [t("Chip"), tag.number ? <span className="font-mono break-all">{tag.number}</span> : t("not bound yet")],
    [t("Keys"), tag.is_secure ? t("version {n}", { n: tag.key_version }) : t("none")],
    [t("Last good tap"), tag.tapped_at ? when(tag.tapped_at) : t("never")],
    [t("Counter"), tag.count || "–"],
  ];
  const button = (doing: Doing, name: string, look = "") => (
    <Button key={doing} size="tall" className={look} onClick={() => onDo(doing)}>
      {name}
    </Button>
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t("Table {name}", { name: tag.table })}</span>
        {tag.name && <span className="text-muted-foreground">{tag.name}</span>}
        {!tag.is_on ? (
          <Mark tone="plain">{t("Disabled")}</Mark>
        ) : tag.tapped_at || !tag.is_secure ? (
          <Mark tone="accent">{t("Active")}</Mark>
        ) : (
          <Mark tone="quiet">{t("Not proven yet")}</Mark>
        )}
        <Mark tone="plain">{tag.is_secure ? t("Secure") : t("Ordinary card")}</Mark>
        {tag.replaces && <span className="text-xs text-muted-foreground">{t("replaces an older tag")}</span>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-4">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd className="text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {!tag.is_on && <p className="text-xs text-muted-foreground">{t("Disabled: {reason}", { reason: said(tag.off_reason) })}</p>}
      <div className="flex flex-wrap gap-2">
        {tag.is_on && button("write", t("What to write on it"))}
        {tag.is_secure && tag.is_on && button("test", t("Test tap"))}
        {tag.is_secure && button("log", t("Tap log"))}
        {tag.is_secure && button("keys", t("Rotate keys"))}
        {button("replace", t("Replace tag"))}
        {tag.is_on ? (
          button("off", t("Disable"), "text-destructive")
        ) : (
          <Button size="tall" disabled={on.isPending} onClick={() => on.mutate(undefined, { onError: sayWhy })}>
            {t("Switch on again")}
          </Button>
        )}
      </div>
    </Card>
  );
}

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium">{label}</span>
      <div className="flex gap-2">
        <input
          readOnly
          aria-label={label}
          value={value}
          onFocus={(event) => event.currentTarget.select()}
          className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 font-mono text-xs"
        />
        <Button size="tall" onClick={() => void navigator.clipboard?.writeText(value).then(() => say(t("Copied")))}>
          {t("Copy")}
        </Button>
      </div>
    </div>
  );
}

/** What goes on the chip. The keys show only after a press, because whoever knows them can copy the tag. */
function WriteTag({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const show = useAct(() => post<{ address: string; keys: string[] }>(`table-tags/${tag.id}/keys`));
  return (
    <Dialog size="large" title={t("Write this tag")} about={`${t("Table {name}", { name: tag.table })}${tag.name && ` · ${tag.name}`}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {tag.is_secure && (
          <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
            {t("Whoever knows these keys can copy the tag, so each look at them is in the audit log. If somebody else saw them, rotate the keys.")}
          </p>
        )}
        {!show.data ? (
          <Button kind="main" className="self-start" disabled={show.isPending} onClick={() => show.mutate()}>
            {tag.is_secure ? t("Show the link and the keys") : t("Show the link")}
          </Button>
        ) : (
          <>
            <Copy label={tag.is_secure ? t("Link to write (with the two placeholders)") : t("Link to write")} value={show.data.address} />
            {[t("Key 1: decrypts the chip number and counter"), t("Key 2: checks the signature"), t("Key 0: to configure the tag again later")].map(
              (label, i) => show.data!.keys.length > 0 && <Copy key={label} label={label} value={show.data!.keys[[1, 2, 0][i]!]!} />,
            )}
            <p className="text-xs text-muted-foreground">
              {tag.is_secure
                ? t(
                    "Use an NTAG 424 DNA tool. Switch on SDM with chip number and read counter, encrypted with key 1, in place of the zeros after “e=”, and the signature with key 2 in place of those after “c=”. The signature covers nothing before it. Then press Test tap.",
                  )
                : t("An ordinary card is no more than the printed QR code: guests still need the code or the screen of the waiter.")}
            </p>
          </>
        )}
        <Problem error={show.error} />
        <Foot>
          <Button kind="main" size="tall" onClick={onClose}>
            {show.data?.keys.length ? t("I have written the keys") : t("Done")}
          </Button>
        </Foot>
      </div>
    </Dialog>
  );
}

type Checked = { table: string; problem: string; number: string; count: number };
function TestTap({ onClose }: { onClose: () => void }) {
  const check = useAct(
    (values: Record<string, string>) => post<Checked>("table-tags/check", values),
    ({ problem }) => {
      if (problem) return;
      say(t("Tag verified"));
      onClose();
    },
  );
  return (
    <Dialog
      title={t("Test tap")}
      about={t("Tap the tag with a phone, copy the address it opens, and paste it here. The first good test proves the tag and ties it to its chip.")}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => check.mutate(values)}>
        {check.data?.problem && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
            {said(check.data.problem)}
          </p>
        )}
        <TextArea label={t("Link the tag opened")} name="address" rows={3} placeholder="https://…/tag/abc123?e=…&c=…" error={check.error} />
        <Problem error={check.error} />
        <Foot>
          <Button size="tall" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button size="tall" kind="main" type="submit" disabled={check.isPending}>
            {check.isPending ? t("Checking…") : t("Verify")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

function TapLog({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const { data, error } = useLive<{ touches: { id: number; at: string; problem: string }[] }>(`table-tags/${tag.id}/touches`);
  return (
    <Dialog title={t("Tap log")} about={t("Table {name}. The latest 100 taps, good and bad.", { name: tag.table })} onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : !data.touches.length ? (
        <p className="text-muted-foreground">{t("No taps yet.")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.touches.map((one) => (
            <li key={one.id} className="flex justify-between gap-3 py-1.5">
              <span className={one.problem && "font-medium text-destructive"}>{one.problem ? said(one.problem) : t("Good")}</span>
              <span className="text-muted-foreground">{when(one.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

const CHANGES = {
  keys: [
    t("Rotate keys?"),
    t("The old keys stop working immediately and the tag must be written with the new keys and tested again before guests can use it."),
    t("Rotate keys"),
  ],
  replace: [t("Replace this tag?"), t("The old tag is disabled for good and a new tag record is made for the same table."), t("Replace")],
  off: [t("Disable this tag?"), t("Taps on this tag stop working immediately. Use this for a lost, copied or photographed tag."), t("Disable tag")],
} as const;

function ChangeTag({ tag, doing, onClose, onWrite }: { tag: Tag; doing: keyof typeof CHANGES; onClose: () => void; onWrite: (tag: Tag) => void }) {
  const [title, about, label] = CHANGES[doing];
  const run = useAct(
    async (reason: string) => {
      if (doing === "off") return void (await call("PUT", `table-tags/${tag.id}`, { name: tag.name, is_on: false, off_reason: reason }));
      const after = await post<Setup & { id?: number }>(`table-tags/${tag.id}/${doing === "keys" ? "new-keys" : "replace"}`);
      return after.tags.find((one) => one.id === (after.id ?? tag.id));
    },
    (changed) => (changed ? onWrite(changed) : onClose()),
  );
  return (
    <Dialog title={title} about={about} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={({ off_reason }) => run.mutate(off_reason ?? "")}>
        {doing === "off" && (
          <Field
            label={t("Why (kept in the record)")}
            name="off_reason"
            maxLength={300}
            autoComplete="off"
            placeholder={t("Lost, copied, damaged…")}
            error={run.error}
          />
        )}
        <Problem error={run.error} />
        <Foot>
          <Button size="tall" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button size="tall" type="submit" kind={doing === "off" ? "danger" : "main"} disabled={run.isPending}>
            {label}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
