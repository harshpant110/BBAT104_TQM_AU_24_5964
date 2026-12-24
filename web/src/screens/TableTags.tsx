import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { Saved } from "./Rules";
import { said, t } from "../words";

type Tag = { id: number; table_id: number; table: string; name: string; is_on: boolean; off_reason: string; number: string; count: number; tapped_at: string | null };
type Setup = { tag_ordering: boolean; tags_open_tables: boolean; table_ordering: boolean; tags: Tag[]; touches: { id: number; at: string; table: string; tag: string; problem: string }[]; tables: { id: number; name: string }[] };
type Keys = { address: string; keys: string[] };

/** Tags on the tables that guests touch with their phone instead of scanning a code. */
export function TableTagsScreen() {
  const { data, error } = useLive<Setup>("table-tags");
  const [open, setOpen] = useState<Tag | "new" | null>(null);
  const [changing, setChanging] = useState<Tag | null>(null);
  const save = useAct((values: Record<string, string>) => call("PUT", "table-tags/rules", { tag_ordering: "tag_ordering" in values, tags_open_tables: "tags_open_tables" in values }));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Table tags")}>
        <Button kind="main" onClick={() => setOpen("new")}>
          {t("Add a tag")}
        </Button>
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">
        {t("A guest holds their phone to the tag on the table and orders, without a code. This needs secure tags of the kind NTAG 424 DNA: they prove with every tap that the phone is really there. A simple tag works too, but then it is no more than the printed code: write the link from the QR codes on it.")}
      </p>
      {!data.table_ordering && <p className="mb-5 max-w-2xl rounded-md border border-bad px-3 py-2">{t("Ordering at the table is switched off, so tags do nothing yet. The Owner switches it on under Online ordering.")}</p>}
      <Form className="mb-8 grid max-w-2xl gap-2" onSubmit={(values) => save.mutate(values)}>
        <Check name="tag_ordering" label={t("Guests can order after a tap")} hint={t("A tap counts for 30 minutes and for one visit. Copied or repeated ones are refused.")} defaultChecked={data.tag_ordering} />
        <Check name="tags_open_tables" label={t("The first order after a tap opens the table")} hint={t("Only a table that is free and not kept, blocked or booked. It closes when the bill is paid.")} defaultChecked={data.tags_open_tables} />
        <Problem error={save.error} />
        <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
      </Form>
      {data.tags.length === 0 ? (
        <p className="text-quiet">{t("No tag yet.")}</p>
      ) : (
        <ul className="max-w-3xl divide-y divide-line rounded-lg border border-line bg-panel">
          {data.tags.map((tag) => (
            <li key={tag.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span>
                <span className="font-semibold">{t("Table {table}", { table: tag.table })}</span> {tag.name} {!tag.is_on ? <Mark tone="bad">{t("Off")}</Mark> : tag.tapped_at ? <Mark tone="good">{t("Works")}</Mark> : <Mark tone="quiet">{t("Not tapped yet")}</Mark>}
                {!tag.is_on && <span className="block text-base">{tag.off_reason}</span>}
                {tag.tapped_at && (
                  <span className="block text-base text-quiet">
                    {t("Tag {number}, last tap {tapped_at}", { number: tag.number, tapped_at: when(tag.tapped_at) })}
                  </span>
                )}
              </span>
              <span className="flex flex-wrap gap-2">
                <Button aria-label={t("Change the tag of table {table}", { table: tag.table })} onClick={() => setChanging(tag)}>
                  {t("Change")}
                </Button>
                <Button aria-label={t("What to write on the tag of table {table}", { table: tag.table })} onClick={() => setOpen(tag)}>
                  {t("What to write on it")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.tags.length > 0 && <TryAddress />}
      {data.tags.length > 0 && (
        <Section title={t("Last taps")}>
          <Rows
            head={[t("When"), t("Table"), t("Tag"), t("What came of it")]}
            rows={data.touches.map((one) => [when(one.at), one.table, one.tag, one.problem ? <span className="text-bad">{said(one.problem)}</span> : t("Good")])}
            empty={t("Nobody has tapped yet.")}
          />
        </Section>
      )}
      {changing && <ChangeTag tag={changing} onClose={() => setChanging(null)} />}
      {open === "new" && <AddTag tables={data.tables} onClose={() => setOpen(null)} />}
      {open && open !== "new" && <WriteTag tag={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function AddTag({ tables, onClose }: { tables: Setup["tables"]; onClose: () => void }) {
  const add = useAct((values: Record<string, string>) => post("table-tags", { table_id: Number(values.table_id), name: values.name }), onClose);
  return (
    <Dialog title={t("Add a tag")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => add.mutate(values)}>
        <Choice label={t("Table")} name="table_id" error={add.error}>
          {tables.map((table) => (
            <option key={table.id} value={table.id}>
              {t("Table {name}", { name: table.name })}
            </option>
          ))}
        </Choice>
        <Field label={t("Name (optional)")} name="name" maxLength={40} autoComplete="off" error={add.error} hint={t("Such as Window side, when a table has two.")} />
        <Problem error={add.error} />
        <Actions onClose={onClose} busy={add.isPending} label={t("Add")} />
      </Form>
    </Dialog>
  );
}

function ChangeTag({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const [isOn, setIsOn] = useState(tag.is_on);
  const save = useAct((values: Record<string, string>) => call("PUT", `table-tags/${tag.id}`, { name: values.name, is_on: isOn, off_reason: values.off_reason ?? "" }), onClose);
  const renew = useAct(() => post(`table-tags/${tag.id}/new-keys`), onClose);
  return (
    <Dialog title={t("The tag of table {table}", { table: tag.table })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name (optional)")} name="name" defaultValue={tag.name} maxLength={40} autoComplete="off" error={save.error} hint={t("Such as Window side, when a table has two.")} />
        <Check label={t("Switched on")} checked={isOn} onChange={(event) => setIsOn(event.target.checked)} />
        {!isOn && <Field label={t("Why it is off")} name="off_reason" defaultValue={tag.off_reason} maxLength={300} autoComplete="off" error={save.error} hint={t("Such as lost, broken or taken away.")} />}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
      <div className="mt-6 grid gap-2 border-t border-line pt-4">
        <p className="text-quiet">{t("A new tag in place of this one, or somebody saw its keys? With new keys the old tag stops at once, and the new ones have to be written on a tag.")}</p>
        <Problem error={renew.error} />
        <Button className="justify-self-start" disabled={renew.isPending} onClick={() => renew.mutate()}>
          {t("Give it new keys")}
        </Button>
      </div>
    </Dialog>
  );
}

/** Whoever writes tags pastes what the phone opened, and sees whether the tag is written right. */
function TryAddress() {
  const check = useAct((values: Record<string, string>) => post<{ table: string; problem: string; number: string; count: number }>("table-tags/check", values));
  return (
    <Section title={t("Check an address")}>
      <Form className="grid max-w-2xl gap-3" onSubmit={(values) => check.mutate(values)}>
        <Field label={t("The address that a tag opened")} name="address" inputMode="url" autoComplete="off" error={check.error} hint={t("Copy it from the browser of the phone. Checking does not use it up.")} />
        <Button type="submit" className="justify-self-start" disabled={check.isPending}>
          {t("Check it")}
        </Button>
        <Problem error={check.error} />
        {check.data && (
          <p role="status" className={check.data.problem ? "text-bad" : "text-good"}>
            {check.data.problem ? said(check.data.problem) : t("Written right.")}
            {check.data.table && ` ${t("Table {table}", { table: check.data.table })}`}
            {check.data.number && `, ${t("tag {number}, read {count} times", { number: check.data.number, count: check.data.count })}`}
          </p>
        )}
      </Form>
    </Section>
  );
}

function WriteTag({ tag, onClose }: { tag: Tag; onClose: () => void }) {
  const show = useAct(() => post<Keys>(`table-tags/${tag.id}/keys`));
  const remove = useAct(() => call("DELETE", `table-tags/${tag.id}`), onClose);
  const line = (name: string, value: string) => (
    <div key={name}>
      <dt className="font-semibold">{name}</dt>
      <dd>
        <code className="break-all">{value}</code>
      </dd>
    </div>
  );
  return (
    <Dialog title={t("The tag of table {table}", { table: tag.table })} onClose={onClose} wide>
      <div className="grid gap-5">
        <p>{t("An app for writing NTAG 424 DNA tags, such as NXP TagWriter, puts this on the tag once. Whoever knows the keys can copy the tag, so each look at them is in the audit log.")}</p>
        {show.data ? (
          <>
            <dl className="grid gap-3 text-base">
              {line(t("Address"), show.data.address)}
              {line(t("Key 0, to change the tag later"), show.data.keys[0]!)}
              {line(t("Key 1, for the locked number and count"), show.data.keys[1]!)}
              {line(t("Key 2, for the signature"), show.data.keys[2]!)}
            </dl>
            <ol className="ml-5 grid list-decimal gap-1 text-base">
              <li>{t("Write the address as a link.")}</li>
              <li>{t("Switch on the changing part of the link (it is called SDM or SUN), with number and read counter, locked.")}</li>
              <li>{t("The locked number and count go in place of the zeros after “e=”, the signature in place of those after “c=”. The signature covers nothing before it.")}</li>
              <li>{t("Set the three keys, with key 1 for the number and count and key 2 for the signature.")}</li>
              <li>{t("Hold a phone to it. This page then shows that it works.")}</li>
            </ol>
          </>
        ) : (
          <Button className="justify-self-start" kind="main" disabled={show.isPending} onClick={() => show.mutate()}>
            {t("Show the address and the keys")}
          </Button>
        )}
        <Problem error={show.error ?? remove.error} />
        <div className="flex flex-wrap justify-between gap-3">
          <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this tag")}
          </Button>
          <Button onClick={onClose}>{t("Close")}</Button>
        </div>
      </div>
    </Dialog>
  );
}

