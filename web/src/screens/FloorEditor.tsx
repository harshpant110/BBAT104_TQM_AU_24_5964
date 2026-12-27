import { Pencil, Plus, Trash2 } from "lucide-react";
import { type PointerEvent, useRef, useState } from "react";
import { Link } from "react-router";
import { call, type Floor, SHAPES, type Shape, type Table, type Tables } from "../api";
import { useAct } from "../live";
import { say, sayWhy } from "../toast";
import { asButton, Button, Choice, Dialog, Field, Foot, Form, Labelled, Problem, post, Switch } from "../ui";
import { t } from "../words";
import { byName, nameOf, TileFace, tileLook } from "./Tables";

export const SHAPE_NAMES: Record<Shape, string> = {
  square: t("Square"),
  round: t("Round"),
  long: t("Rectangle"),
  booth: t("Booth"),
  counter: t("Counter / bar seat"),
  other: t("Other"),
};
const shapes = SHAPES.map((shape) => (
  <option key={shape} value={shape}>
    {SHAPE_NAMES[shape]}
  </option>
));

/** Everything that changes the floor, above the plan. */
export function EditTools({ floor, tables, onFloor }: { floor: Floor; tables: Table[]; onFloor: (name: string) => void }) {
  const [open, setOpen] = useState<"rename" | "add" | "many" | "several" | "">("");
  const close = () => setOpen("");
  const here = tables.filter((table) => table.section === floor.name).toSorted(byName);
  const elsewhere = "inline-flex h-7 items-center rounded-lg border border-border px-2.5 text-[0.8rem] hover:bg-muted";
  return (
    <>
      <Button kind="ghost" size="small-icon" className="size-6! min-w-0!" aria-label={t("Rename floor")} onClick={() => setOpen("rename")}>
        <Pencil aria-hidden />
      </Button>
      <AddFloor onDone={onFloor} />
      <Button size="small" onClick={() => setOpen("add")}>
        <Plus aria-hidden /> {t("Add table")}
      </Button>
      <Link to="/tables/cards" className={elsewhere}>
        {t("Table cards (QR + NFC)")}
      </Link>
      <Link to="/tables/live" className={elsewhere}>
        {t("Live board")}
      </Link>
      <Link to="/tables/nfc" className={elsewhere}>
        {t("Ordering mode & NFC tags")}
      </Link>
      <Button size="small" onClick={() => setOpen("many")}>
        {t("Create several tables")}
      </Button>
      <Layouts floor={floor} />
      {here.length > 0 && (
        <Button size="small" onClick={() => setOpen("several")}>
          {t("Edit several tables")}
        </Button>
      )}
      {open === "rename" && <RenameFloor name={floor.name} onClose={close} onDone={onFloor} />}
      {open === "add" && <TableForm floor={floor.name} onClose={close} />}
      {open === "many" && <ManyTables floor={floor.name} taken={tables.map((table) => table.name.toLowerCase())} onClose={close} />}
      {open === "several" && <SeveralTables floor={floor.name} tables={here} onClose={close} />}
    </>
  );
}

// ---------------------------------------------------------------- floors and their layouts

export function AddFloor({ onDone }: { onDone: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const add = useAct(
    (name: string) => post("floors", { name }).then(() => name),
    (name) => {
      say(t("“{name}” floor added", { name }));
      setOpen(false);
      onDone(name);
    },
  );
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> {t("Add floor")}
      </Button>
      {open && (
        <Dialog title={t("New floor")} onClose={() => setOpen(false)}>
          <Form className="flex flex-col gap-4" onSubmit={({ name }) => add.mutate(name!.trim())}>
            <Field label={t("Name")} name="name" maxLength={40} autoFocus autoComplete="off" placeholder={t("e.g. Rooftop")} error={add.error} />
            <Problem error={add.error} />
            <Foot>
              <Button kind="main" type="submit" disabled={add.isPending}>
                {add.isPending ? t("Adding…") : t("Add floor")}
              </Button>
            </Foot>
          </Form>
        </Dialog>
      )}
    </>
  );
}

function RenameFloor({ name, onClose, onDone }: { name: string; onClose: () => void; onDone: (name: string) => void }) {
  const save = useAct(
    (to: string) => call("PUT", "floors", { name, to }).then(() => to),
    (to) => {
      say(t("Floor renamed"));
      onClose();
      onDone(to);
    },
  );
  return (
    <Dialog title={t("Rename floor")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={({ to }) => save.mutate(to!.trim())}>
        <Field label={t("Name")} name="to" maxLength={40} autoFocus autoComplete="off" defaultValue={name} error={save.error} />
        <Problem error={save.error} />
        <Foot>
          <Button kind="main" type="submit" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** Ways to arrange one floor, such as for lunch or for an event. */
function Layouts({ floor }: { floor: Floor }) {
  const [name, setName] = useState("");
  const keep = useAct(
    () => post("layouts", { section: floor.name, name: name.trim() }),
    () => {
      say(t("Layout saved"));
      setName("");
    },
  );
  const change = useAct(({ id, what }: { id: number; what: "use" | "save" | "remove"; done?: string }) => post(`layouts/${id}/${what}`));
  const act = (id: number, what: "use" | "save" | "remove", done?: string) =>
    change.mutate({ id, what }, { onSuccess: () => done && say(done), onError: sayWhy });
  const tiny = "h-6! rounded-md! px-2! text-xs!";
  return (
    <section aria-label={t("Layouts for {floor}", { floor: floor.name })} className="flex w-full flex-col gap-2 rounded-xl border border-border p-3 text-sm">
      <p className="font-medium">{t("Layouts")}</p>
      {!floor.layouts.length && (
        <p className="text-xs text-muted-foreground">{t("Arrange the tables, then save the arrangement under a name such as Lunch or Event.")}</p>
      )}
      <ul className="flex flex-wrap gap-2 empty:hidden">
        {floor.layouts.map((one) => (
          <li key={one.id} className="flex items-center gap-1 rounded-lg border border-border px-2 py-1">
            <span className={one.is_current ? "font-semibold" : ""}>{one.is_current ? t("{name} (in use)", { name: one.name }) : one.name}</span>
            {one.is_current ? (
              <Button className={tiny} disabled={change.isPending} onClick={() => act(one.id, "save", t("Layout updated"))}>
                {t("Save changes")}
              </Button>
            ) : (
              <>
                <Button
                  kind="main"
                  className={tiny}
                  disabled={change.isPending}
                  onClick={() => act(one.id, "use", t("{name} is now in use", { name: one.name }))}
                >
                  {t("Use")}
                </Button>
                <Button
                  kind="ghost"
                  className={tiny}
                  aria-label={t("Delete layout {name}", { name: one.name })}
                  disabled={change.isPending}
                  onClick={() => act(one.id, "remove")}
                >
                  ×
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <Form className="flex gap-2" onSubmit={() => name.trim() && keep.mutate(undefined, { onError: sayWhy })}>
        <input
          aria-label={t("New layout name")}
          placeholder={t("Save this as…")}
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="control max-w-48"
        />
        <Button size="small" type="submit" disabled={!name.trim() || keep.isPending}>
          {t("Save layout")}
        </Button>
      </Form>
    </section>
  );
}

// ---------------------------------------------------------------- one table

/** A tile to drag around. The place is saved where it is let go. */
export function EditTile({ table, onChange }: { table: Table; onChange: () => void }) {
  const { x, y, width, height } = table.place;
  const [by, setBy] = useState<{ x: number; y: number } | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const move = useAct((place: { x: number; y: number }) => call<Tables>("PUT", `tables/${table.id}/place`, place));
  const remove = useAct(() => post(`tables/${table.id}/remove`));
  const at = by ? { x: Math.max(0, Math.round(x + by.x)), y: Math.max(0, Math.round(y + by.y)) } : { x, y };
  const drop = () => {
    // The tile stays where it was let go until the page has loaded again.
    if (by) move.mutate(at, { onError: sayWhy, onSettled: () => setBy(null) });
    from.current = null;
  };
  const start = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    from.current = { x: event.clientX, y: event.clientY };
  };
  const corner = "size-6! min-w-0!";
  return (
    <div
      onPointerDown={start}
      onPointerMove={({ clientX, clientY }) => from.current && setBy({ x: clientX - from.current.x, y: clientY - from.current.y })}
      onPointerUp={drop}
      onPointerCancel={() => ((from.current = null), setBy(null))}
      className={`${tileLook} cursor-grab touch-none border-dashed border-primary/40 bg-primary/5 select-none active:cursor-grabbing ${table.is_hidden ? "opacity-50" : ""}`}
      style={{ left: at.x, top: at.y, width, height }}
    >
      <TileFace table={table} />
      <span className="absolute -top-3 right-1 flex gap-1">
        <Button kind="ghost" size="small-icon" className={corner} aria-label={t("Edit {table}", { table: nameOf(table) })} onClick={onChange}>
          <Pencil aria-hidden />
        </Button>
        <Button
          kind="ghost"
          size="small-icon"
          className={`${corner} text-destructive`}
          aria-label={t("Delete {table}", { table: nameOf(table) })}
          disabled={remove.isPending}
          onClick={() => confirm(t("Delete {table}?", { table: nameOf(table) })) && remove.mutate(undefined, { onError: sayWhy })}
        >
          <Trash2 aria-hidden />
        </Button>
      </span>
    </div>
  );
}

const SeatsField = ({ label, seats = 4, error }: { label: string; seats?: number; error: ReturnType<typeof useAct>["error"] }) => (
  <Field label={label} name="seats" type="number" min={1} max={100} defaultValue={seats} error={error} />
);

/** One new table, a row of numbered ones, or the details of one that is there. */
export function TableForm({ floor, table, onClose }: { floor: string; table?: Table; onClose: () => void }) {
  const [many, setMany] = useState(false);
  const [first, setFirst] = useState("1");
  const [count, setCount] = useState("5");
  const numbers = many && Number(first) > 0 && Number(count) > 0 ? { from: Number(first), to: Number(first) + Math.min(100, Number(count)) - 1 } : null;
  const save = useAct(
    async (values: Record<string, string>) => {
      const about = { section: floor, seats: Number(values.seats), shape: values.shape };
      if (many) {
        await post("tables/many", { ...about, first: Number(first), count: Number(count), per_row: 8 });
        return t("{count} tables added", { count });
      }
      const body = { ...about, name: values.name, label: values.label };
      if (table) {
        await call("PUT", `tables/${table.id}`, body);
        return t("Table updated");
      }
      await post("tables", body);
      return t("Table {name} added", { name: values.name! });
    },
    (done) => {
      say(done);
      onClose();
    },
  );
  return (
    <Dialog title={table ? t("Edit table") : many ? t("Add multiple tables") : t("New table")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        {!table && (
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            {t("Add multiple tables at once")}
            <Switch on={many} onChange={setMany} label={t("Add multiple tables at once")} />
          </div>
        )}
        {many ? (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field
                label={t("Starting number")}
                name="first"
                type="number"
                min={1}
                max={9999}
                autoFocus
                value={first}
                onChange={(event) => setFirst(event.target.value)}
                error={save.error}
              />
              <Field
                label={t("How many")}
                name="count"
                type="number"
                min={1}
                max={100}
                value={count}
                onChange={(event) => setCount(event.target.value)}
                error={save.error}
              />
              <p className="col-span-2 text-xs text-muted-foreground">
                {numbers
                  ? t("Will create tables numbered {from}–{to} ({count} tables).", { ...numbers, count: numbers.to - numbers.from + 1 })
                  : t("Enter a starting number and count.")}
              </p>
            </div>
            <SeatsField label={t("Capacity (each table)")} error={save.error} />
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field
                label={t("Number")}
                name="name"
                maxLength={20}
                autoFocus
                autoComplete="off"
                placeholder={t("e.g. 9")}
                defaultValue={table?.name}
                error={save.error}
              />
              <SeatsField label={t("Capacity")} seats={table?.seats} error={save.error} />
            </div>
            <Field
              label={t("Label (optional)")}
              name="label"
              maxLength={40}
              autoComplete="off"
              placeholder={t("e.g. Window booth")}
              defaultValue={table?.label}
              error={save.error}
            />
          </>
        )}
        <Choice label={t("Shape")} name="shape" defaultValue={table?.place.shape ?? "square"}>
          {shapes}
        </Choice>
        <Problem error={save.error} />
        <Foot>
          <Button kind="main" type="submit" disabled={save.isPending || (many && !numbers)}>
            {save.isPending
              ? t("Saving…")
              : table
                ? t("Save changes")
                : many
                  ? t("Add {count} tables", { count: numbers ? numbers.to - numbers.from + 1 : "" })
                  : t("Add table")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- many tables

function ManyTables({ floor, taken, onClose }: { floor: string; taken: string[]; onClose: () => void }) {
  const [plan, setPlan] = useState({ prefix: "T", first: "1", count: "6", digits: "0", seats: "4", per_row: "5" });
  const number = (value: string) => Math.max(0, Math.floor(Number(value)) || 0);
  const names = Array.from(
    { length: Math.min(100, number(plan.count)) },
    (_, i) => plan.prefix + String(number(plan.first) + i).padStart(number(plan.digits), "0"),
  );
  const clashes = names.filter((name) => taken.includes(name.toLowerCase()));
  const save = useAct(
    (shape: string) =>
      post("tables/many", {
        section: floor,
        shape,
        prefix: plan.prefix,
        first: number(plan.first),
        count: names.length,
        digits: number(plan.digits),
        seats: number(plan.seats) || 2,
        per_row: number(plan.per_row) || 5,
      }),
    () => {
      say(t("{count} tables added to {floor}", { count: names.length, floor }));
      onClose();
    },
  );
  const field = (name: keyof typeof plan, label: string) => (
    <Field
      label={label}
      name={name}
      autoComplete="off"
      inputMode={name === "prefix" ? undefined : "numeric"}
      maxLength={name === "prefix" ? 14 : 4}
      value={plan[name]}
      onChange={(event) => setPlan({ ...plan, [name]: event.target.value })}
      error={save.error}
    />
  );
  return (
    <Dialog size="large" title={t("Create several tables")} about={t("Added to {floor}. Check the preview, then save.", { floor })} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={({ shape }) => save.mutate(shape!)}>
        <div className="grid grid-cols-2 gap-3">
          {field("prefix", t("Name starts with"))}
          {field("first", t("First number"))}
          {field("count", t("How many"))}
          {field("digits", t("Digits (01 = 2)"))}
          {field("seats", t("Seats each"))}
          {field("per_row", t("Tables per row"))}
          <div className="col-span-2">
            <Choice label={t("Shape")} name="shape">
              {shapes}
            </Choice>
          </div>
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t("Preview ({count})", { count: names.length })}</p>
          <ul aria-label={t("Preview")} className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto text-xs">
            {names.map((name) => (
              <li key={name} className={`rounded-md border px-2 py-1 ${clashes.includes(name) ? "border-destructive text-destructive" : "border-border"}`}>
                {clashes.includes(name) ? t("{name} (exists)", { name }) : name}
              </li>
            ))}
          </ul>
          {clashes.length > 0 && (
            <p role="alert" className="mt-2 text-destructive">
              {t("{names} already exist. Change the first number or the name.", { names: clashes.join(", ") })}
            </p>
          )}
        </div>
        <Problem error={save.error} />
        <Foot>
          <Button kind="main" type="submit" disabled={!names.length || clashes.length > 0 || save.isPending}>
            {save.isPending ? t("Creating…") : t("Create {count} tables", { count: names.length })}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** A plain list to tick: easier on a small screen than the plan. */
function SeveralTables({ floor, tables, onClose }: { floor: string; tables: Table[]; onClose: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [seats, setSeats] = useState("");
  const [shape, setShape] = useState("");
  const [sure, setSure] = useState(false);
  const all = picked.length === tables.length;
  const save = useAct(
    () => call("PUT", "tables/many", { ids: picked, seats: seats ? Number(seats) : null, shape: shape || null }),
    () => {
      say(t("Tables updated"));
      setSeats("");
      setShape("");
    },
  );
  const remove = useAct(
    () => post("tables/many/remove", { ids: picked }),
    () => {
      say(t("Tables deleted"));
      setPicked([]);
      setSure(false);
    },
  );
  return (
    <Dialog size="large" title={t("Edit several tables")} about={t("{floor}. Tick the tables to change.", { floor })} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={() => save.mutate()}>
        <div className="flex items-center justify-between">
          <button type="button" className="underline" onClick={() => setPicked(all ? [] : tables.map((table) => table.id))}>
            {all ? t("Clear selection") : t("Select all")}
          </button>
          <span className="text-muted-foreground">{t("{count} selected", { count: picked.length })}</span>
        </div>
        <ul className="grid max-h-60 grid-cols-2 gap-2 overflow-y-auto">
          {tables.map((table) => (
            <li key={table.id}>
              <label className="flex min-h-11 items-center gap-2 rounded-lg border border-border px-3">
                <input
                  type="checkbox"
                  checked={picked.includes(table.id)}
                  onChange={(event) => setPicked(event.target.checked ? [...picked, table.id] : picked.filter((id) => id !== table.id))}
                />
                <span className="font-medium">{table.name}</span>
                <span className="text-muted-foreground">{t("{seats} seats · {shape}", { seats: table.seats, shape: SHAPE_NAMES[table.place.shape] })}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={t("Seats")}
            name="seats"
            inputMode="numeric"
            maxLength={3}
            placeholder={t("Leave as is")}
            value={seats}
            onChange={(event) => setSeats(event.target.value)}
            error={save.error}
          />
          <Labelled label={t("Shape")} name="shape">
            {(ids) => (
              <select className="control" {...ids} value={shape} onChange={(event) => setShape(event.target.value)}>
                <option value="">{t("Leave as is")}</option>
                {shapes}
              </select>
            )}
          </Labelled>
        </div>
        <Problem error={save.error ?? remove.error} />
        <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t border-border bg-muted/50 p-4 sm:flex-row sm:justify-between">
          {sure ? (
            <div className="flex items-center gap-2">
              {t("Delete {count} tables?", { count: picked.length })}
              <Button kind="danger" size="small" disabled={remove.isPending} onClick={() => remove.mutate()}>
                {t("Yes, delete")}
              </Button>
              <Button size="small" onClick={() => setSure(false)}>
                {t("No")}
              </Button>
            </div>
          ) : (
            <Button kind="danger" disabled={!picked.length} onClick={() => setSure(true)}>
              {t("Delete selected")}
            </Button>
          )}
          <button type="submit" className={asButton("main")} disabled={!picked.length || (!seats && !shape) || save.isPending}>
            {t("Apply changes")}
          </button>
        </div>
      </Form>
    </Dialog>
  );
}
