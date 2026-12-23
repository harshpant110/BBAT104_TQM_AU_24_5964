import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { Link } from "react-router";
import { call, type Place, type Plan, type Table, type Tables } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Button, Check, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem } from "../ui";
import { t } from "../words";

/* A plan is a grid 100 wide. One step is one hundredth of its width, also downwards, so round tables stay round. */
type Places = Record<string, Place>;
const heightOf = (places: Places) => Math.max(40, ...Object.values(places).map((place) => place.y + place.height + 3));
const at = ({ x, y, width, height }: Place): CSSProperties => ({ left: `${x}cqw`, top: `${y}cqw`, width: `${width}cqw`, height: `${height}cqw` });

const SHAPES: Record<Place["shape"], [name: string, look: string]> = {
  square: [t("Square"), "rounded-md"],
  round: [t("Round"), "rounded-[50%]"],
  long: [t("Long"), "rounded-md"],
  oval: [t("Oval"), "rounded-[50%]"],
  booth: [t("Booth"), "rounded-t-3xl rounded-b-sm border-t-8"],
  counter: [t("Counter"), "rounded-sm border-b-8"],
};
function Shape({ place, look = "border-line bg-panel" }: { place: Place; look?: string }) {
  const colour = place.colour && { backgroundColor: `color-mix(in oklab, ${place.colour} 22%, transparent)` };
  return <span aria-hidden className={`absolute inset-0 border-2 ${SHAPES[place.shape][1]} ${look}`} style={{ rotate: `${place.turn}deg`, ...colour }} />;
}

/** The floor as it is drawn. On a phone it scrolls sideways inside its own box. */
function Floor({ places, className = "", onPointerDown, children }: { places: Places; className?: string; onPointerDown?: () => void; children: ReactNode }) {
  return (
    <div className={`overflow-x-auto rounded-lg border border-line ${className}`}>
      <div className="@container min-w-3xl">
        <div className="relative" style={{ height: `${heightOf(places)}cqw` }} onPointerDown={onPointerDown}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Tables where they stand. `tile` says what is written on one of them, and `look` how it is drawn. */
export function PlanView({ places, tile, look }: { places: Places; tile: (tableId: string) => ReactNode; look: (tableId: string) => string }) {
  return (
    <Floor places={places} className="mb-3">
      {Object.entries(places).map(([id, place]) => (
        <div key={id} className="absolute" style={at(place)}>
          <Shape place={place} look={look(id)} />
          <div className="relative h-full">{tile(id)}</div>
        </div>
      ))}
    </Floor>
  );
}

const NEW: Place = { x: 2, y: 2, width: 14, height: 12, turn: 0, shape: "square", colour: "" };
const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, Math.round(value)));

/** Drawing the floor: one plan is in use for each section, others wait for an event or another season. */
export function PlanEditor() {
  const me = useMe();
  const tables = useLive<Tables>("tables");
  const { data, error } = useLive<{ layouts: Plan[] }>("layouts");
  const [section, setSection] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  if (!me.permissions.includes("manage_tables")) return <p>{t("Your role does not include setting up tables.")}</p>;
  if (!data || !tables.data) return <Loading error={error ?? tables.error} />;
  const sections = [...new Set(tables.data.tables.map((table) => table.section))];
  const here = section ?? sections[0] ?? "";
  const plans = data.layouts.filter((plan) => plan.section === here);
  const plan = plans.find((one) => one.id === chosen) ?? plans.find((one) => one.is_current) ?? null;
  return (
    <>
      <PageHead title={t("Floor plan")}>
        <Link to="../setup" relative="path" className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised">
          {t("Set up tables")}
        </Link>
      </PageHead>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:max-w-2xl">
        {sections.length > 1 && (
          <Choice
            label={t("Section")}
            name="section"
            value={here}
            onChange={(event) => {
              setSection(event.target.value);
              setChosen(null);
            }}
          >
            {sections.map((name) => (
              <option key={name} value={name}>
                {name || t("Without a section")}
              </option>
            ))}
          </Choice>
        )}
        {plans.length > 0 && (
          <Choice label={t("Plan")} name="plan" value={plan!.id} onChange={(event) => setChosen(Number(event.target.value))}>
            {plans.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
                {one.is_current && t(", in use")}
              </option>
            ))}
          </Choice>
        )}
      </div>
      {/* A saved plan starts the drawing afresh; changes by someone else in between are met by the server. */}
      <Drawing key={`${here}-${plan?.id}`} section={here} plan={plan} alone={plans.length < 2} tables={tables.data.tables.filter((table) => table.section === here)} onSaved={setChosen} />
    </>
  );
}

function Drawing({ section, plan, alone, tables, onSaved }: { section: string; plan: Plan | null; alone: boolean; tables: Table[]; onSaved: (id: number | null) => void }) {
  const [places, setPlaces] = useState<Places>(plan?.places ?? {});
  const [picked, setPicked] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const drag = useRef<{ id: string; dx: number; dy: number; unit: number } | null>(null);
  const saved = (result: { layouts: Plan[] }, name: string) => {
    onSaved(result.layouts.find((one) => one.section === section && one.name === name)?.id ?? null);
    setNaming(false);
  };
  const save = useAct(() => call<{ layouts: Plan[] }>("PUT", `layouts/${plan!.id}`, { section, name: plan!.name, places }));
  const add = useAct(
    async (body: { name: string; use_now: boolean }) => ({ name: body.name, result: await post<{ layouts: Plan[] }>("layouts", { section, places, ...body }) }),
    ({ result, name }) => saved(result, name),
  );
  const use = useAct(() => post(`layouts/${plan!.id}/use`));
  const remove = useAct(() => post(`layouts/${plan!.id}/remove`), () => onSaved(null));

  const names = new Map(tables.map((table) => [String(table.id), table]));
  const drawn = Object.entries(places).filter(([id]) => names.has(id));
  const loose = tables.filter((table) => !places[table.id]);
  const change = (id: string, part: Partial<Place>) => {
    const next = { ...places[id]!, ...part };
    if (next.shape === "round") next.height = next.width;
    setPlaces({ ...places, [id]: { ...next, x: within(next.x, 0, 100 - next.width), y: within(next.y, 0, 100 - next.height) } });
  };
  const place = picked ? places[picked] : undefined;
  const changed = JSON.stringify(places) !== JSON.stringify(plan?.places ?? {});

  function grab(event: PointerEvent<HTMLButtonElement>, id: string) {
    const box = event.currentTarget.parentElement!.getBoundingClientRect();
    const unit = box.width / 100;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, unit, dx: event.clientX / unit - places[id]!.x, dy: event.clientY / unit - places[id]!.y };
    setPicked(id);
  }
  function pull(event: PointerEvent) {
    const held = drag.current;
    if (held) change(held.id, { x: event.clientX / held.unit - held.dx, y: event.clientY / held.unit - held.dy });
  }
  function push(event: KeyboardEvent, id: string) {
    const step = event.shiftKey ? 5 : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!by) return;
    event.preventDefault();
    setPicked(id);
    change(id, { x: places[id]!.x + by[0]!, y: places[id]!.y + by[1]! });
  }

  if (!tables.length) return <p className="text-quiet">{t("Add tables first. Then you can place them here.")}</p>;
  return (
    <>
      <p className="mb-3 text-quiet">{t("Drag a table to its place, or choose it and use the arrow keys.")}</p>
      <Floor places={places} className="mb-4 bg-raised/40" onPointerDown={() => setPicked(null)}>
        {drawn.map(([id, one]) => (
          <button
            key={id}
            type="button"
            aria-label={t("Table {name}", { name: names.get(id)!.name })}
            aria-pressed={picked === id}
            style={at(one)}
            className={`absolute cursor-grab touch-none ${picked === id ? "z-10 outline-2 outline-offset-4 outline-accent" : ""}`}
            onPointerDown={(event) => grab(event, id)}
            onPointerMove={pull}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onKeyDown={(event) => push(event, id)}
            onClick={() => setPicked(id)}
          >
            <Shape place={one} />
            <span className="relative block leading-tight">
              <span className="block truncate font-semibold">{names.get(id)!.name}</span>
              <span className="block text-base text-quiet">{names.get(id)!.seats}</span>
            </span>
          </button>
        ))}
        {drawn.length === 0 && <p className="absolute inset-0 grid place-items-center text-quiet">{t("No table is placed yet.")}</p>}
      </Floor>
      {loose.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 font-medium">{t("Not on the plan yet")}</p>
          <div className="flex flex-wrap gap-2">
            {loose.map((table) => (
              <Button
                key={table.id}
                onClick={() => {
                  setPlaces({ ...places, [table.id]: free(places) });
                  setPicked(String(table.id));
                }}
              >
                {t("Place {name}", { name: table.name })}
              </Button>
            ))}
          </div>
        </div>
      )}
      {place && (
        <fieldset className="mb-5 grid grid-cols-2 gap-4 rounded-lg border border-line bg-panel p-4 sm:grid-cols-5">
          <legend className="px-1 font-semibold">{t("Table {name}", { name: names.get(picked!)!.name })}</legend>
          <Choice label={t("Shape")} name="shape" value={place.shape} onChange={(event) => change(picked!, { shape: event.target.value as Place["shape"] })}>
            {Object.entries(SHAPES).map(([value, [name]]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Choice>
          <Field label={t("Width")} name="width" type="number" min={3} max={50} value={place.width} onChange={(event) => change(picked!, { width: within(Number(event.target.value), 3, 50) })} />
          <Field label={t("Depth")} name="height" type="number" min={3} max={50} disabled={place.shape === "round"} value={place.height} onChange={(event) => change(picked!, { height: within(Number(event.target.value), 3, 50) })} />
          <Field label={t("Turned by degrees")} name="turn" type="number" min={0} max={345} step={15} value={place.turn} onChange={(event) => change(picked!, { turn: within(Number(event.target.value), 0, 359) })} />
          <div>
            <Field label={t("Colour")} name="colour" type="color" value={place.colour || "#8a8a8a"} onChange={(event) => change(picked!, { colour: event.target.value })} />
            {place.colour && (
              <button type="button" className="min-h-11 text-quiet underline" onClick={() => change(picked!, { colour: "" })}>
                {t("No colour")}
              </button>
            )}
          </div>
          <div className="col-span-full">
            <Button
              onClick={() => {
                const { [picked!]: _, ...rest } = places;
                setPlaces(rest);
                setPicked(null);
              }}
            >
              {t("Take it off the plan")}
            </Button>
          </div>
        </fieldset>
      )}
      <Problem error={save.error ?? use.error ?? remove.error} />
      <div className="mt-2 flex flex-wrap gap-2">
        {plan ? (
          <>
            <Button kind="main" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
              {t("Save")}
            </Button>
            <Button onClick={() => setNaming(true)}>{t("Save as a new plan")}</Button>
            {!plan.is_current && (
              <Button disabled={use.isPending || changed} onClick={() => use.mutate()}>
                {t("Use this plan")}
              </Button>
            )}
            {(!plan.is_current || alone) && (
              <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
                {t("Delete this plan")}
              </Button>
            )}
          </>
        ) : (
          <Button kind="main" disabled={!drawn.length} onClick={() => setNaming(true)}>
            {t("Save this plan")}
          </Button>
        )}
        {changed && <span className="self-center text-quiet">{t("Not saved yet")}</span>}
      </div>
      {naming && (
        <Dialog title={t("Save this plan")} onClose={() => setNaming(false)}>
          <Form className="grid gap-4" onSubmit={({ name, use_now }) => add.mutate({ name: name!.trim(), use_now: Boolean(use_now) })}>
            <Field label={t("Name")} name="name" maxLength={60} autoComplete="off" error={add.error} hint={t("For example: Every day, or Wedding party.")} />
            {plan && <Check label={t("Use it from now on")} name="use_now" />}
            <Problem error={add.error} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setNaming(false)}>{t("Close")}</Button>
              <Button type="submit" kind="main" disabled={add.isPending}>
                {t("Save")}
              </Button>
            </div>
          </Form>
        </Dialog>
      )}
    </>
  );
}

/** The first spot in rows of six that no table stands on. */
function free(places: Places): Place {
  const taken = Object.values(places);
  for (let spot = 0; spot < 36; spot++) {
    const [x, y] = [2 + (spot % 6) * 16, 2 + Math.floor(spot / 6) * 15];
    if (!taken.some((one) => x < one.x + one.width && one.x < x + NEW.width && y < one.y + one.height && one.y < y + NEW.height)) return { ...NEW, x, y };
  }
  return NEW;
}

