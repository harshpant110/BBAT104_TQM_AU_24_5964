import { type ComponentProps, useState } from "react";
import { Link } from "react-router";
import { call, type Table, type Tables } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem } from "../ui";
import type { Waiters } from "./Tables";

/** Adding, changing and removing tables, and who looks after them. */
export function TableSetup() {
  const me = useMe();
  const { data, error } = useLive<Tables>("tables");
  const waiters = useLive<Waiters>("waiters");
  const [picked, setPicked] = useState<number[]>([]);
  const [open, setOpen] = useState<Table | "new" | "many" | "change" | "remove" | null>(null);
  const assign = useAct((waiter: string) => post("tables/assign", { table_ids: picked, waiter_id: waiter ? Number(waiter) : null }), () => setPicked([]));
  if (!me.permissions.includes("manage_tables")) return <p>Your role does not include setting up tables.</p>;
  if (!data) return <Loading error={error} />;
  const all = picked.length === data.tables.length && picked.length > 0;
  return (
    <>
      <PageHead title="Set up tables">
        <div className="flex flex-wrap gap-2">
          {data.tables.length > 0 && (
            <Link to="../plan" relative="path" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
              Floor plan
            </Link>
          )}
          <Button onClick={() => setOpen("many")}>Add many</Button>
          <Button kind="main" onClick={() => setOpen("new")}>
            Add a table
          </Button>
        </div>
      </PageHead>
      {data.tables.length > 0 && (
        <Form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(values) => assign.mutate(values.waiter ?? "")}>
          <div className="w-80 max-w-full">
            <Choice label="Who looks after the selected tables" name="waiter">
              <option value="">Nobody</option>
              {waiters.data?.waiters.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </Choice>
          </div>
          <Button type="submit" disabled={!picked.length || assign.isPending}>
            Assign {picked.length || ""} {picked.length === 1 ? "table" : "tables"}
          </Button>
          <Button disabled={!picked.length} onClick={() => setOpen("change")}>
            Change section or seats
          </Button>
          <Button kind="danger" disabled={!picked.length} onClick={() => setOpen("remove")}>
            Remove
          </Button>
          <Problem error={assign.error} />
        </Form>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {data.tables.length > 0 && (
          <li className="px-4">
            <Check label="Select all" checked={all} onChange={() => setPicked(all ? [] : data.tables.map((table) => table.id))} />
          </li>
        )}
        {data.tables.map((table) => (
          <li key={table.id} className="flex flex-wrap items-center gap-x-4 px-4 py-1">
            <div className="min-w-48 flex-1">
              <Check
                label={`Table ${table.name}`}
                hint={`${table.seats} seats${table.section && `, ${table.section}`}, ${table.waiter?.name ?? "no waiter"}${table.notes && `. ${table.notes}`}`}
                checked={picked.includes(table.id)}
                onChange={() => setPicked(picked.includes(table.id) ? picked.filter((id) => id !== table.id) : [...picked, table.id])}
              />
            </div>
            <Button onClick={() => setOpen(table)} aria-label={`Edit table ${table.name}`}>
              Edit
            </Button>
          </li>
        ))}
        {data.tables.length === 0 && <li className="px-4 py-6 text-quiet">No tables yet. Add the first one.</li>}
      </ul>
      <datalist id="sections">
        {[...new Set(data.tables.map((table) => table.section))].filter(Boolean).map((section) => (
          <option key={section} value={section} />
        ))}
      </datalist>
      {open === "many" ? (
        <ManyTables onClose={() => setOpen(null)} />
      ) : open === "change" ? (
        <ChangeTables ids={picked} onClose={() => setOpen(null)} />
      ) : open === "remove" ? (
        <RemoveTables ids={picked} onClose={() => setOpen(null)} onDone={() => setPicked([])} />
      ) : (
        open && <TableForm table={open === "new" ? null : open} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

const section = (value: string | undefined) => (value ?? "").trim();
const SectionField = (props: Partial<ComponentProps<typeof Field>>) => (
  <Field label="Section (optional)" name="section" list="sections" maxLength={40} hint="For example: Garden, or First floor." {...props} />
);

function ManyTables({ onClose }: { onClose: () => void }) {
  const add = useAct(
    (values: Record<string, string>) => post("tables/many", { prefix: values.prefix, first: Number(values.first), count: Number(values.count), seats: Number(values.seats), section: section(values.section) }),
    onClose,
  );
  return (
    <Dialog title="Add many tables" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => add.mutate(values)}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="How many" name="count" type="number" min={1} max={100} defaultValue={10} error={add.error} />
          <Field label="First number" name="first" type="number" min={0} max={9999} defaultValue={1} error={add.error} />
          <Field label="Letters before it" name="prefix" maxLength={14} placeholder="T" autoComplete="off" error={add.error} />
          <Field label="Seats at each" name="seats" type="number" min={1} max={100} defaultValue={4} error={add.error} />
        </div>
        <SectionField error={add.error} />
        <Problem error={add.error} />
        <Actions onClose={onClose} busy={add.isPending} label="Add tables" />
      </Form>
    </Dialog>
  );
}

const tablesOf = (n: number) => `${n} ${n === 1 ? "table" : "tables"}`;

function ChangeTables({ ids, onClose }: { ids: number[]; onClose: () => void }) {
  const [move, setMove] = useState(false);
  const save = useAct(
    (values: Record<string, string>) => call("PUT", "tables/many", { ids, ...(move && { section: section(values.section) }), ...(values.seats && { seats: Number(values.seats) }) }),
    onClose,
  );
  return (
    <Dialog title={`Change ${tablesOf(ids.length)}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Seats at each" name="seats" type="number" min={1} max={100} placeholder="As it is" error={save.error} />
        <Check label="Put them in another section" checked={move} onChange={(event) => setMove(event.target.checked)} />
        {move && <SectionField label="Section" error={save.error} />}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

function RemoveTables({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: () => void }) {
  const remove = useAct(
    () => post("tables/many/remove", { ids }),
    () => {
      onDone();
      onClose();
    },
  );
  return (
    <Dialog title={`Remove ${tablesOf(ids.length)}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => remove.mutate()}>
        <p className="text-quiet">Old orders keep the names of their tables. If one of them has guests or a booking, none is removed.</p>
        <Problem error={remove.error} />
        <Actions onClose={onClose} busy={remove.isPending} label="Remove" kind="danger" />
      </Form>
    </Dialog>
  );
}

function TableForm({ table, onClose }: { table: Table | null; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) => {
      const body = { name: values.name, section: section(values.section), seats: Number(values.seats), notes: values.notes };
      return table ? call("PUT", `tables/${table.id}`, body) : post("tables", body);
    },
    onClose,
  );
  const remove = useAct(() => post(`tables/${table!.id}/remove`), onClose);
  return (
    <Dialog title={table ? `Table ${table.name}` : "Add a table"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name or number" name="name" defaultValue={table?.name} autoComplete="off" maxLength={20} error={save.error} />
        <Field label="Seats" name="seats" type="number" inputMode="numeric" min={1} max={100} defaultValue={table?.seats ?? 4} error={save.error} />
        <SectionField defaultValue={table?.section} error={save.error} />
        <Field label="Notes for the staff (optional)" name="notes" defaultValue={table?.notes} maxLength={200} autoComplete="off" error={save.error} hint="For example: by the window, room for a pram." />
        <Problem error={save.error ?? remove.error} />
        <div className="flex flex-wrap justify-end gap-2">
          {table && (
            <Button kind="danger" className="mr-auto" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Remove
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {table ? "Save" : "Add"}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
