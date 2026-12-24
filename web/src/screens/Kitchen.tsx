import { useEffect, useState } from "react";
import { call, type FoodType, type Kitchen, type KitchenTicket, type LineStatus } from "../api";
import { useAct, useLive, useTick } from "../live";
import { PrintTicket } from "../printing";
import { keepSignedIn } from "../session";
import { NOT_THIS_ORDER, Reason } from "../ready";
import { Actions, Button, Check, clock, Dialog, Field, FoodMark, Form, Loading, Mark, PageHead, post, Problem, Segments } from "../ui";
import { useMe } from "../session";
import { isSoundOn, ring } from "../sound";
import { Reach } from "../customers";
import { SayDialog, Talks } from "./Orders";
import { forHowLong } from "./Tables";
import { said, t } from "../words";

type Step = "new" | "accepted" | "cooking" | "ready";
const STEPS: { value: Step; name: string }[] = [
  { value: "new", name: t("New") },
  { value: "accepted", name: t("Accepted") },
  { value: "cooking", name: t("Cooking") },
  { value: "ready", name: t("Ready") },
];
const active = (ticket: KitchenTicket) => ticket.lines.filter((line) => !["served", "cancelled"].includes(line.status));

/** A ticket stands where its slowest dish stands. */
function stepOf(ticket: KitchenTicket): Step {
  const lines = active(ticket);
  if (lines.some((line) => line.status === "new")) return "new";
  if (lines.every((line) => line.status === "ready")) return "ready";
  return lines.every((line) => ["accepted", "ready"].includes(line.status)) ? "accepted" : "cooking";
}

export function KitchenScreen() {
  useTick(5000);
  useStayAwake();
  const { data, error, dataUpdatedAt } = useLive<Kitchen>("kitchen");
  const [step, setStep] = useState<Step>("new");
  const [station, setStation] = useState(localStorage.getItem("station") ?? "");
  const move = useAct(({ what, id, to }: { what: "tickets" | "lines"; id: number; to: LineStatus }) => post(`kitchen/${what}/${id}/move`, { to }));
  if (!data) return <Loading error={error} />;

  const now = Date.parse(data.now) + Date.now() - dataUpdatedAt; // the kitchen tablet's own clock may be wrong
  const minutes = (ticket: KitchenTicket) => Math.max(0, Math.floor((now - Date.parse(ticket.sent_at)) / 60_000));
  const target = (ticket: KitchenTicket) => data.stations.find((one) => one.id === ticket.station_id)?.target_minutes ?? data.target_minutes;
  const isLate = (ticket: KitchenTicket) => !ticket.on_hold && stepOf(ticket) !== "ready" && minutes(ticket) >= target(ticket);
  const here = data.stations.find((one) => String(one.id) === station);
  // Dishes without a station are everybody's work.
  const seen = here ? data.tickets.filter((ticket) => !ticket.station_id || ticket.station_id === here.id) : data.tickets;
  const took = here ? data.performance.stations.find((one) => one.name === here.name) : data.performance.all;
  const tickets = seen.toSorted((a, b) => Number(b.is_priority) - Number(a.is_priority) || a.id - b.id);
  const inStep = (value: Step) => tickets.filter((ticket) => !ticket.on_hold && stepOf(ticket) === value);
  const aside = tickets.filter((ticket) => ticket.on_hold);
  // Many kitchens start at once and never accept first: then the column is not needed.
  const steps = STEPS.filter(({ value }) => value !== "accepted" || inStep(value).length > 0);
  const shown = steps.some(({ value }) => value === step) ? step : "cooking";
  const plates = tickets.flatMap(active).reduce((sum, line) => sum + (line.status === "ready" ? 0 : line.quantity), 0);
  const late = tickets.filter(isLate).length;
  return (
    <>
      <PageHead title={t("Kitchen")}>
        <p className="text-lg">
          <span className="font-semibold tabular-nums">{plates}</span> {t("{plates} to make", { plates: plates === 1 ? t("plate") : t("plates") })}
          <SoundSwitch />
          {late > 0 && (
            <span className="ml-3 font-semibold text-bad">
              {t("{late} late{here}", { late, here: (here || !data.stations.some((one) => one.target_minutes)) && t(" (over {target_minutes} min)", { target_minutes: here?.target_minutes ?? data.target_minutes }) })}
            </span>
          )}
        </p>
      </PageHead>
      <SoundHint />
      {data.to_answer.length > 0 && (
        <section aria-label={t("New from guests")} className="mb-6">
          <h2 className="mb-3">{t("New from guests")}</h2>
          <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {data.to_answer.map((order) => (
              <FromGuests key={order.id} order={order} />
            ))}
          </ul>
        </section>
      )}
      {data.stations.length > 0 && (
        <div className="mb-4">
          <Segments
            label={t("Station")}
            value={here ? station : ""}
            onChange={(value) => {
              localStorage.setItem("station", value);
              setStation(value);
            }}
            options={[{ value: "", name: t("All stations") }, ...data.stations.map((one) => ({ value: String(one.id), name: one.name }))]}
          />
        </div>
      )}
      {took && (
        <p className="mb-4 text-quiet">
          {t("Today {tickets} {tickets2} ready, {minutes} minutes each on average, {late} late.", { tickets: took.tickets, tickets2: took.tickets === 1 ? t("ticket") : t("tickets"), minutes: took.minutes, late: took.late || t("none") })}
        </p>
      )}
      {data.booked.count > 0 && (
        <p className="mb-4 text-quiet">
          {t("Still to come today: {guests} guests in {count} {bookings}, the next at {next}.", { guests: data.booked.guests, count: data.booked.count, bookings: data.booked.count === 1 ? t("booking") : t("bookings"), next: clock(data.booked.next!) })}
        </p>
      )}
      <Problem error={move.error} />
      <div className="mb-4 lg:hidden">
        <Segments label={t("Which tickets")} value={shown} onChange={setStep} options={steps.map((s) => ({ ...s, count: inStep(s.value).length }))} />
      </div>
      <div className={`grid items-start gap-6 ${steps.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {steps.map(({ value, name }) => (
          <section key={value} aria-label={name} className={value === shown ? "" : "max-lg:hidden"}>
            <h2 className="mb-3 max-lg:sr-only">
              {name} <span className="text-quiet tabular-nums">{inStep(value).length}</span>
            </h2>
            <ul className="grid gap-4 sm:max-lg:grid-cols-2">
              {inStep(value).map((ticket) => (
                <li key={ticket.id}>
                  <Slip ticket={ticket} step={value} buzzer={data.buzzers.find((one) => one.table_id === ticket.table_id)} minutes={minutes(ticket)} late={isLate(ticket)} busy={move.isPending} onMove={move.mutate} />
                </li>
              ))}
            </ul>
            {inStep(value).length === 0 && <p className="text-quiet">{{ new: t("No new tickets."), accepted: "", cooking: t("Nothing is cooking."), ready: t("Nothing is waiting to be served.") }[value]}</p>}
          </section>
        ))}
      </div>
      {aside.length > 0 && (
        <section aria-label={t("Set aside")} className="mt-8">
          <h2 className="mb-3">
            {t("Set aside")} <span className="text-quiet tabular-nums">{aside.length}</span>
          </h2>
          <ul className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {aside.map((ticket) => (
              <li key={ticket.id}>
                <Slip ticket={ticket} step={stepOf(ticket)} minutes={minutes(ticket)} late={false} busy={move.isPending} onMove={move.mutate} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** What guests ordered alone. The kitchen may take it, or say why not. */
function FromGuests({ order }: { order: Kitchen["to_answer"][number] }) {
  const [refusing, setRefusing] = useState(false);
  const answer = useAct((body: { accept: boolean; reason?: string }) => post(`kitchen/tickets/${order.id}/answer`, body), () => setRefusing(false));
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-accent bg-panel p-4">
      <p className="flex justify-between gap-3">
        <strong className="text-xl">{said(order.place)}</strong> <span className="text-quiet">{forHowLong(order.opened_at)}</span>
      </p>
      <ul>
        {order.dishes.map((dish, i) => (
          <li key={i}>
            <strong className="tabular-nums">{dish.quantity} ×</strong> {dish.name}
            {dish.options.length > 0 && <span className="text-quiet"> {dish.options.join(", ")}</span>}
            {dish.note && <span className="block text-base">“{dish.note}”</span>}
          </li>
        ))}
      </ul>
      {order.note && <p className="font-medium">“{order.note}”</p>}
      {!refusing && <Problem error={answer.error} />}
      <div className="mt-auto flex gap-2">
        <Button kind="main" disabled={answer.isPending} onClick={() => answer.mutate({ accept: true })}>
          {t("Accept")}
        </Button>
        <Button onClick={() => setRefusing(true)}>{t("Decline")}</Button>
      </div>
      {refusing && (
        <Dialog title={t("Decline this order?")} onClose={() => setRefusing(false)}>
          <Form className="grid gap-4" onSubmit={({ reason }) => answer.mutate({ accept: false, reason })}>
            <Reason forGuests={NOT_THIS_ORDER} error={answer.error} hint={t("It is for the guest. For example: we are out of paneer today.")} />
            <Problem error={answer.error} />
            <Actions onClose={() => setRefusing(false)} busy={answer.isPending} label={t("Decline")} kind="danger" />
          </Form>
        </Dialog>
      )}
    </li>
  );
}

/** Who the ticket is for, only when somebody asks. */
function Guest({ ticket, onClose }: { ticket: KitchenTicket; onClose: () => void }) {
  const { data, error } = useLive<{ name: string; guest_phone: string; whatsapp: string }>(`kitchen/tickets/${ticket.id}/guest`);
  return (
    <Dialog title={t("KOT {number}, {place}", { number: ticket.number, place: said(ticket.place) })} onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : (
        <p className="mb-5 text-xl">
          {data.name || t("Guest")}
          <span className="mt-2 block text-accent">
            <Reach phone={data.guest_phone} whatsapp={data.whatsapp} />
          </span>
        </p>
      )}
      <div className="grid">
        <Button onClick={onClose}>{t("Close")}</Button>
      </div>
    </Dialog>
  );
}

type Buzzer = Kitchen["buzzers"][number];
type Move = { what: "tickets" | "lines"; id: number; to: LineStatus };

function Slip({ ticket, step, buzzer, minutes, late, busy, onMove }: { ticket: KitchenTicket; step: Step; buzzer?: Buzzer; minutes: number; late: boolean; busy: boolean; onMove: (move: Move) => void }) {
  const lines = active(ticket);
  const all = (to: LineStatus) => onMove({ what: "tickets", id: ticket.id, to });
  const mark = useAct((body: { is_priority?: boolean; on_hold?: boolean }) => post(`kitchen/tickets/${ticket.id}/mark`, body));
  const served = useAct(() => post(`kitchen/tickets/${ticket.id}/served`));
  const me = useMe();
  const [doing, setDoing] = useState<"question" | "delay" | "refuse" | "guest" | null>(null);
  const close = () => setDoing(null);
  const cooking = lines.some((line) => ["cooking", "ready"].includes(line.status));
  const manages = me.permissions.includes("manage_orders");
  const button = "min-h-12 flex-1 rounded-md px-2 whitespace-nowrap font-semibold disabled:opacity-60";
  return (
    <article aria-label={t("KOT {number}, {place}", { number: ticket.number, place: said(ticket.place) })} className="ticket !px-4 !pt-0">
      <header className={`-mx-4 mb-2 flex items-center justify-between gap-2 px-4 py-2 ${late ? "bg-late text-white" : ""}`}>
        <span className="min-w-0">
          <span className="block truncate text-2xl font-semibold">{said(ticket.place)}</span>
          <span className="block text-base">
            {t("KOT {number}{station}", { number: ticket.number, station: ticket.station && `, ${ticket.station}` })}
            <PrintTicket id={ticket.id} number={ticket.number} />
          </span>
        </span>
        <span className="text-right">
          <span className="block text-2xl font-semibold tabular-nums">{minutes < 100 ? t("{minutes} min", { minutes }) : forHowLong(new Date(Date.now() - minutes * 60_000).toISOString())}</span>
          {late && <span className="block text-base font-semibold">{t("Late")}</span>}
        </span>
      </header>
      {ticket.is_priority && <p className="mb-2 rounded bg-ground px-2 py-1 font-semibold text-ink">{t("Priority")}</p>}
      {ticket.note && <p className="mb-2 rounded border border-current px-2 py-1 font-semibold">{ticket.note}</p>}
      {ticket.allergy && <p className={`mb-2 ${ALLERGY}`}>{t("Allergy at this table: {allergy}", { allergy: ticket.allergy })}</p>}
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
                  {(line.meal || line.seat) && <span className="block text-base">{[line.meal && t("for {meal}", { meal: line.meal }), line.seat && t("seat {seat}", { seat: line.seat })].filter(Boolean).join(", ")}</span>}
                  {line.options.length > 0 && <span className="block text-base">{line.options.join(", ")}</span>}
                  {line.allergy && line.allergy !== ticket.allergy && <span className={`mt-1 block ${ALLERGY}`}>{t("Allergy: {allergy}", { allergy: line.allergy })}</span>}
                  {line.note && <span className="mt-1 block rounded border border-current px-2 text-base font-semibold">{line.note}</span>}
                </span>
                {step !== "new" && !over && <span className="mt-0.5 rounded border border-current px-1.5 text-base font-medium">{ready ? t("Ready") : t("Mark ready")}</span>}
                {over && <span className="text-base">{line.status === "served" ? t("Served") : t("Cancelled")}</span>}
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
              {t("Accept")}
            </button>
            <button type="button" disabled={busy} onClick={() => all("cooking")} className={`${button} bg-ground text-ink`}>
              {t("Start cooking")}
            </button>
          </>
        )}
        {(step === "accepted" || step === "cooking") && (
          <button type="button" disabled={busy} onClick={() => all(step === "accepted" ? "cooking" : "ready")} className={`${button} bg-ground text-ink`}>
            {step === "accepted" ? t("Start cooking") : t("All ready")}
          </button>
        )}
        {step === "ready" && (
          <button type="button" disabled={busy} onClick={() => all("cooking")} className={`${button} border border-current`}>
            {t("Back to cooking")}
          </button>
        )}
        {step === "ready" && (
          <button type="button" disabled={served.isPending} onClick={() => served.mutate()} className={`${button} ${buzzer ? "border border-current" : "bg-ground text-ink"}`}>
            {t("Served")}
          </button>
        )}
        {step === "ready" && buzzer && <CallTable ticket={ticket} buzzer={buzzer} look={button} />}
      </div>
      {step === "ready" && buzzer?.state === "lost" && <p className="mt-2 text-base font-semibold">{t("The buzzer of this table does not answer. Call the guests yourself.")}</p>}
      <div className="[&_li]:border-current [&_.text-quiet]:text-inherit">
        <Talks talks={ticket.talks} mine kitchen />
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 text-base">
        {step !== "ready" && (
          <button type="button" className="min-h-11 underline" onClick={() => setDoing("delay")}>
            {t("Takes longer")}
          </button>
        )}
        <button type="button" className="min-h-11 underline" onClick={() => setDoing("question")}>
          {t("Ask the waiter")}
        </button>
        {(!cooking || manages) && (
          <button type="button" className="min-h-11 underline" onClick={() => setDoing("refuse")}>
            {t("Cannot make it")}
          </button>
        )}
        {step !== "ready" && (
          <>
            <button type="button" disabled={mark.isPending} className="min-h-11 underline" onClick={() => mark.mutate({ is_priority: !ticket.is_priority })}>
              {ticket.is_priority ? t("No hurry") : t("Hurry")}
            </button>
            <button type="button" disabled={mark.isPending} className="min-h-11 underline" onClick={() => mark.mutate({ on_hold: !ticket.on_hold })}>
              {ticket.on_hold ? t("Take it up again") : t("Set aside")}
            </button>
          </>
        )}
        {ticket.has_phone && (
          <button type="button" className="min-h-11 underline" onClick={() => setDoing("guest")}>
            {t("Call the guest")}
          </button>
        )}
      </div>
      <Problem error={mark.error ?? served.error} />
      {doing === "guest" && <Guest ticket={ticket} onClose={close} />}
      {doing === "question" && <SayDialog ticketId={ticket.id} kind="question" title={t("KOT {number}, {place}", { number: ticket.number, place: said(ticket.place) })} label={t("Your question")} hint={t("For example: is medium spicy fine?")} onClose={close} />}
      {doing === "delay" && <SayDialog ticketId={ticket.id} kind="delay" title={t("KOT {number}, {place}", { number: ticket.number, place: said(ticket.place) })} label={t("What should the waiter know?")} hint={t("For example: 10 minutes more, the tandoor is full.")} onClose={close} />}
      {doing === "refuse" && <Refuse ticket={ticket} cooking={cooking} onClose={close} />}
    </article>
  );
}

/** Rings the buzzer on the table, until it is pressed there or stopped here. */
function CallTable({ ticket, buzzer, look }: { ticket: KitchenTicket; buzzer: Buzzer; look: string }) {
  const rings = buzzer.state === "ringing" && buzzer.ticket_id === ticket.id;
  const change = useAct(() => post(rings ? `buzzers/${buzzer.id}/stop` : `kitchen/tickets/${ticket.id}/call`));
  if (buzzer.state === "lost") return null;
  return (
    <>
      <button type="button" disabled={change.isPending} onClick={() => change.mutate()} className={`${look} bg-ground text-ink`}>
        {rings ? t("Ringing. Stop") : t("Call the table")}
      </button>
      {change.error && (
        <Dialog title={said(ticket.place)} onClose={change.reset}>
          <p className="mb-5">{change.error.message}</p>
          <div className="grid">
            <Button onClick={change.reset}>{t("Close")}</Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

const ALLERGY = "rounded bg-late px-2 py-1 font-semibold text-white";

function Refuse({ ticket, cooking, onClose }: { ticket: KitchenTicket; cooking: boolean; onClose: () => void }) {
  const [sure, setSure] = useState(false);
  const refuse = useAct(({ reason }: Record<string, string>) => post(`kitchen/tickets/${ticket.id}/refuse`, { reason, sure }), onClose);
  return (
    <Dialog title={t("Cannot make KOT {number}?", { number: ticket.number })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => refuse.mutate(values)}>
        <p className="text-quiet">{t("All its dishes come off the bill, and the waiter is told.")}</p>
        <Reason usual={[t("An ingredient has run out"), t("The kitchen is closing"), t("Something is broken")]} error={refuse.error} hint={t("For example: the gas has run out.")} />
        {cooking && <Check label={t("Cooking has begun. This food is wasted.")} checked={sure} onChange={(event) => setSure(event.target.checked)} />}
        <Problem error={refuse.error} />
        <Actions onClose={onClose} busy={refuse.isPending || (cooking && !sure)} label={t("Cannot make it")} kind="danger" />
      </Form>
    </Dialog>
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

/** The bell of this screen. */
function SoundSwitch() {
  const [on, setOn] = useState(isSoundOn);
  return (
    <button
      type="button"
      className="ml-4 text-base text-quiet underline"
      onClick={() => {
        localStorage.setItem("sound", on ? "off" : "on");
        setOn(!on);
        ring();
      }}
    >
      {on ? t("Sound off") : t("Sound on")}
    </button>
  );
}

/** After a reload the browser stays silent until someone touches the screen. */
function SoundHint() {
  const [touched, setTouched] = useState(() => navigator.userActivation?.hasBeenActive ?? true);
  useEffect(() => {
    const touch = () => setTouched(true);
    addEventListener("pointerdown", touch, { once: true });
    return () => removeEventListener("pointerdown", touch);
  }, []);
  if (touched || !isSoundOn()) return null;
  return (
    <p className="mb-4">
      <Mark tone="accent">{t("Touch the screen once to hear new tickets")}</Mark>
    </p>
  );
}

type Shelf = { categories: { id: number; name: string; dishes: { id: number; name: string; food_type: FoodType; is_available: boolean; returns_at: string | null; paused_by?: string }[] }[] };

/** Sold out until someone changes it, or for a while. Also used in the menu editor. */
export function SoldOutButton({ dish }: { dish: { id: number; name: string; is_available: boolean; returns_at: string | null } }) {
  const [asking, setAsking] = useState(false);
  const close = () => setAsking(false);
  const set = useAct((body: { is_available: boolean; minutes?: number; until?: string }) => call("PUT", `dishes/${dish.id}/availability`, body), close);
  return (
    <>
      <Button
        disabled={set.isPending}
        aria-label={`${dish.name}: ${dish.is_available ? t("mark sold out") : t("available again")}`}
        className={dish.is_available ? "" : "border-bad text-bad"}
        onClick={() => (dish.is_available ? setAsking(true) : set.mutate({ is_available: true }))}
      >
        {dish.is_available ? t("Mark sold out") : dish.returns_at ? t("Sold out until {returns_at}", { returns_at: clock(dish.returns_at) }) : t("Sold out")}
      </Button>
      {asking && (
        <Dialog title={t("{name} is sold out", { name: dish.name })} onClose={close}>
          <div className="grid gap-2">
            <Button kind="main" disabled={set.isPending} onClick={() => set.mutate({ is_available: false })}>
              {t("Until someone changes it")}
            </Button>
            {[30, 60, 120, 240].map((minutes) => (
              <Button key={minutes} disabled={set.isPending} onClick={() => set.mutate({ is_available: false, minutes })}>
                {t("For {minutes}", { minutes: minutes < 60 ? t("{minutes} minutes", { minutes }) : minutes === 60 ? t("1 hour") : t("{minutes} hours", { minutes: minutes / 60 }) })}
              </Button>
            ))}
            <Form className="mt-2 flex items-end gap-2" onSubmit={({ until }) => set.mutate({ is_available: false, until })}>
              <div className="flex-1">
                <Field label={t("Until a time")} name="until" type="time" step={900} required error={set.error} />
              </div>
              <Button type="submit" disabled={set.isPending}>
                {t("Until then")}
              </Button>
            </Form>
            <Problem error={set.error} />
            <Button className="mt-3" onClick={close}>
              {t("Close")}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** What has run out. Changes reach every waiter's phone and the guests' menu at once. */
export function SoldOutScreen() {
  const { data } = useLive<Shelf>("dishes");
  const out = data?.categories.flatMap((category) => category.dishes).filter((dish) => !dish.is_available).length;
  return (
    <>
      <PageHead title={t("Sold out")}>
        {data && <p className="text-quiet">{out ? t("{out} {dishes} sold out", { out, dishes: out === 1 ? t("dish is") : t("dishes are") }) : t("Everything is available")}</p>}
      </PageHead>
      <SoldOutList />
    </>
  );
}

/** `few` shows only what is off sale until somebody searches. */
export function SoldOutList({ few = false }: { few?: boolean }) {
  const { data, error } = useLive<Shelf>("dishes");
  const [text, setText] = useState("");
  if (!data) return <Loading error={error} />;
  const wanted = text.trim().toLowerCase();
  const shown = (dish: Shelf["categories"][number]["dishes"][number]) => dish.name.toLowerCase().includes(wanted) && (!few || wanted || !dish.is_available);
  return (
    <>
      <input type="search" className="control mb-6" aria-label={t("Search dishes")} placeholder={t("Search dishes")} value={text} onChange={(event) => setText(event.target.value)} />
      {data.categories.map((category) => {
        const dishes = category.dishes.filter(shown);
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
                      {!dish.is_available && dish.paused_by && <span className="text-base text-quiet">{t("by {paused_by}", { paused_by: dish.paused_by })}</span>}
                    </span>
                    <SoldOutButton dish={dish} />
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

