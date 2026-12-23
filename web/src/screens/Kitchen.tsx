import { useEffect, useState } from "react";
import { call, type FoodType, type Kitchen, type KitchenTicket, type LineStatus } from "../api";
import { isSoundOn, useAct, useLive, useTick } from "../live";
import { keepSignedIn } from "../session";
import { Button, FoodMark, Loading, Mark, PageHead, post, Problem, Segments } from "../ui";

type Step = "new" | "cooking" | "ready";
const STEPS: { value: Step; name: string }[] = [
  { value: "new", name: "New" },
  { value: "cooking", name: "Cooking" },
  { value: "ready", name: "Ready" },
];
const active = (ticket: KitchenTicket) => ticket.lines.filter((line) => !["served", "cancelled"].includes(line.status));

/** A ticket stands where its slowest dish stands. */
function stepOf(ticket: KitchenTicket): Step {
  const lines = active(ticket);
  if (lines.some((line) => line.status === "new")) return "new";
  return lines.some((line) => line.status !== "ready") ? "cooking" : "ready";
}

export function KitchenScreen() {
  useTick(5000);
  useStayAwake();
  const { data, error, dataUpdatedAt } = useLive<Kitchen>("kitchen");
  const [step, setStep] = useState<Step>("new");
  const move = useAct(({ what, id, to }: { what: "tickets" | "lines"; id: number; to: LineStatus }) => post(`kitchen/${what}/${id}/move`, { to }));
  if (!data) return <Loading error={error} />;

  const now = Date.parse(data.now) + Date.now() - dataUpdatedAt; // the kitchen tablet's own clock may be wrong
  const minutes = (ticket: KitchenTicket) => Math.max(0, Math.floor((now - Date.parse(ticket.sent_at)) / 60_000));
  const isLate = (ticket: KitchenTicket) => stepOf(ticket) !== "ready" && minutes(ticket) >= data.target_minutes;
  const tickets = data.tickets.toSorted((a, b) => Number(b.is_priority) - Number(a.is_priority) || a.id - b.id);
  const inStep = (value: Step) => tickets.filter((ticket) => stepOf(ticket) === value);
  const plates = tickets.flatMap(active).reduce((sum, line) => sum + (line.status === "ready" ? 0 : line.quantity), 0);
  const late = tickets.filter(isLate).length;
  return (
    <>
      <PageHead title="Kitchen">
        <p className="text-lg">
          <span className="font-semibold tabular-nums">{plates}</span> {plates === 1 ? "plate" : "plates"} to make
          {late > 0 && (
            <span className="ml-3 font-semibold text-bad">
              {late} late (over {data.target_minutes} min)
            </span>
          )}
        </p>
      </PageHead>
      <SoundHint />
      <Problem error={move.error} />
      <div className="mb-4 lg:hidden">
        <Segments label="Which tickets" value={step} onChange={setStep} options={STEPS.map((s) => ({ ...s, count: inStep(s.value).length }))} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        {STEPS.map(({ value, name }) => (
          <section key={value} aria-label={name} className={value === step ? "" : "max-lg:hidden"}>
            <h2 className="mb-3 max-lg:sr-only">
              {name} <span className="text-quiet tabular-nums">{inStep(value).length}</span>
            </h2>
            <ul className="grid gap-4 sm:max-lg:grid-cols-2">
              {inStep(value).map((ticket) => (
                <li key={ticket.id}>
                  <Slip ticket={ticket} step={value} minutes={minutes(ticket)} late={isLate(ticket)} busy={move.isPending} onMove={move.mutate} />
                </li>
              ))}
            </ul>
            {inStep(value).length === 0 && <p className="text-quiet">{{ new: "No new tickets.", cooking: "Nothing is cooking.", ready: "Nothing is waiting to be served." }[value]}</p>}
          </section>
        ))}
      </div>
    </>
  );
}

type Move = { what: "tickets" | "lines"; id: number; to: LineStatus };

function Slip({ ticket, step, minutes, late, busy, onMove }: { ticket: KitchenTicket; step: Step; minutes: number; late: boolean; busy: boolean; onMove: (move: Move) => void }) {
  const lines = active(ticket);
  const all = (to: LineStatus) => onMove({ what: "tickets", id: ticket.id, to });
  const accepted = step === "cooking" && lines.every((line) => ["accepted", "ready"].includes(line.status));
  const button = "min-h-12 flex-1 rounded-md px-2 whitespace-nowrap font-semibold disabled:opacity-60";
  return (
    <article aria-label={`KOT ${ticket.number}, ${ticket.place}`} className="ticket !px-4 !pt-0">
      <header className={`-mx-4 mb-2 flex items-center justify-between gap-2 px-4 py-2 ${late ? "bg-late text-white" : ""}`}>
        <span className="min-w-0">
          <span className="block truncate text-2xl font-semibold">{ticket.place}</span>
          <span className="block text-base">
            KOT {ticket.number}
            <a href={`/api/kitchen/tickets/${ticket.id}/slip.pdf`} target="_blank" rel="noreferrer" aria-label={`Print KOT ${ticket.number}`} className="ml-3 inline-block underline">
              Print
            </a>
          </span>
        </span>
        <span className="text-right">
          <span className="block text-2xl font-semibold tabular-nums">{minutes} min</span>
          {late && <span className="block text-base font-semibold">Late</span>}
        </span>
      </header>
      {ticket.is_priority && <p className="mb-2 rounded bg-ground px-2 py-1 font-semibold text-ink">Priority</p>}
      <ul className="mb-3 divide-y divide-ground/20">
        {ticket.lines.map((line) => {
          const over = ["served", "cancelled"].includes(line.status);
          const ready = line.status === "ready";
          return (
            <li key={line.id}>
              <button
                type="button"
                disabled={over || step === "new" || busy}
                aria-pressed={ready}
                onClick={() => onMove({ what: "lines", id: line.id, to: ready ? "cooking" : "ready" })}
                className="flex w-full items-start gap-2 py-2 text-left text-lg leading-snug"
              >
                <span className={`min-w-0 flex-1 ${over ? "line-through opacity-60" : ready ? "opacity-60" : ""}`}>
                  <span className="font-semibold">
                    {line.quantity} × {line.name}
                  </span>
                  {line.options.length > 0 && <span className="block text-base">{line.options.join(", ")}</span>}
                  {line.note && <span className="mt-1 block rounded border border-current px-2 text-base font-semibold">{line.note}</span>}
                </span>
                {step !== "new" && !over && <span className="mt-0.5 rounded border border-current px-1.5 text-base font-medium">{ready ? "Ready" : "Mark ready"}</span>}
                {over && <span className="text-base">{line.status === "served" ? "Served" : "Cancelled"}</span>}
                {step === "new" && !over && (
                  <span className="mt-1">
                    <FoodMark type={line.food_type} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        {step === "new" && (
          <>
            <button type="button" disabled={busy} onClick={() => all("accepted")} className={`${button} border border-current`}>
              Accept
            </button>
            <button type="button" disabled={busy} onClick={() => all("cooking")} className={`${button} bg-ground text-ink`}>
              Start cooking
            </button>
          </>
        )}
        {step === "cooking" && (
          <button type="button" disabled={busy} onClick={() => all(accepted ? "cooking" : "ready")} className={`${button} bg-ground text-ink`}>
            {accepted ? "Start cooking" : "All ready"}
          </button>
        )}
        {step === "ready" && (
          <button type="button" disabled={busy} onClick={() => all("cooking")} className={`${button} border border-current`}>
            Back to cooking
          </button>
        )}
      </div>
    </article>
  );
}

/** Nobody touches this screen for long stretches, but it must not go dark or sign out during service. */
function useStayAwake() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | undefined;
    const hold = () => {
      if (!document.hidden) navigator.wakeLock?.request("screen").then((got) => (lock = got), () => {});
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    const timer = setInterval(keepSignedIn, 120_000);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      clearInterval(timer);
      lock?.release();
    };
  }, []);
}

/** After a reload the browser stays silent until someone touches the screen. */
function SoundHint() {
  const [touched, setTouched] = useState(() => navigator.userActivation?.hasBeenActive ?? true);
  useEffect(() => {
    const touch = () => setTouched(true);
    addEventListener("pointerdown", touch, { once: true });
    return () => removeEventListener("pointerdown", touch);
  }, []);
  if (!isSoundOn()) return <p className="mb-4 text-quiet">Sound is off on this device. Switch it on under your name.</p>;
  if (touched) return null;
  return (
    <p className="mb-4">
      <Mark tone="accent">Touch the screen once to hear new tickets</Mark>
    </p>
  );
}

type Shelf = { categories: { id: number; name: string; dishes: { id: number; name: string; food_type: FoodType; is_available: boolean }[] }[] };

/** What has run out. Changes reach every waiter's phone and the guests' menu at once. */
export function SoldOutScreen() {
  const { data, error } = useLive<Shelf>("dishes");
  const [text, setText] = useState("");
  const set = useAct(({ id, is_available }: { id: number; is_available: boolean }) => call("PUT", `dishes/${id}/availability`, { is_available }));
  if (!data) return <Loading error={error} />;
  const wanted = text.trim().toLowerCase();
  const out = data.categories.flatMap((category) => category.dishes).filter((dish) => !dish.is_available).length;
  return (
    <>
      <PageHead title="Sold out">
        <p className="text-quiet">{out ? `${out} ${out === 1 ? "dish is" : "dishes are"} sold out` : "Everything is available"}</p>
      </PageHead>
      <input type="search" className="control mb-6" aria-label="Search dishes" placeholder="Search dishes" value={text} onChange={(event) => setText(event.target.value)} />
      <Problem error={set.error} />
      {data.categories.map((category) => {
        const dishes = category.dishes.filter((dish) => dish.name.toLowerCase().includes(wanted));
        return (
          dishes.length > 0 && (
            <section key={category.id} aria-label={category.name} className="mb-7">
              <h2 className="mb-2">{category.name}</h2>
              <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
                {dishes.map((dish) => (
                  <li key={dish.id} className="flex items-center justify-between gap-3 px-4 py-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <FoodMark type={dish.food_type} />
                      <span className={dish.is_available ? "" : "text-quiet line-through"}>{dish.name}</span>
                    </span>
                    <Button
                      disabled={set.isPending}
                      aria-label={`${dish.name}: ${dish.is_available ? "mark sold out" : "available again"}`}
                      className={dish.is_available ? "" : "border-bad text-bad"}
                      onClick={() => set.mutate({ id: dish.id, is_available: !dish.is_available })}
                    >
                      {dish.is_available ? "Mark sold out" : "Available again"}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
    </>
  );
}
