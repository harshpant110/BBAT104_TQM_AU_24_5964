import { Check, CircleAlert, Clock, Flame, Gauge, Globe, Phone, Printer, Star, Timer, User, Volume2, VolumeX, WifiOff, X } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";
import { type Kitchen, type KitchenTicket, type LineStatus, newKey } from "../api";
import { BrandMark } from "../brand";
import { Connected, useAct, useLive, useTick } from "../live";
import { keepSignedIn, useMe } from "../session";
import { isSoundOn, ring, switchSound } from "../sound";
import { say, sayWhy } from "../toast";
import { asButton, Button, Card, Dialog, Loading, minutesShort, Note, post, Skeleton } from "../ui";
import { many, said, t } from "../words";
import { ReasonDialog } from "./OrderDialog";

type Step = "new" | "held" | "accepted" | "cooking" | "ready";
const COLUMNS: [Step, string][] = [
  ["new", t("New")],
  ["held", t("Held")],
  ["accepted", t("Accepted")],
  ["cooking", t("Preparing")],
  ["ready", t("Ready")],
];
const isOver = (line: KitchenTicket["lines"][number]) => line.status === "served" || line.status === "cancelled";
const FRESH = 2; // minutes a new ticket catches the eye

/** A ticket is as far as the dish on it that is least far. */
function stepOf(ticket: KitchenTicket): Step {
  if (ticket.waits || ticket.on_hold) return "held";
  const at = ticket.lines.filter((line) => !isOver(line)).map((line) => line.status);
  const steps = ["new", "accepted", "cooking", "ready"] as const;
  return steps.find((step) => at.includes(step)) ?? "ready";
}

export function KitchenScreen() {
  useTick(15_000);
  useStayAwake();
  const { data, error, dataUpdatedAt } = useLive<Kitchen>("kitchen");
  const [saved, setSaved] = useState(() => localStorage.getItem("station") ?? "");
  const here = data?.stations.find((one) => String(one.id) === saved);
  const choose = (id: string) => (localStorage.setItem("station", id), setSaved(id));
  // Dishes without a station are everybody's work.
  const tickets = (data?.tickets ?? [])
    .filter((one) => !here || !one.station_id || one.station_id === here.id)
    .sort((a, b) => +b.is_priority - +a.is_priority || a.id - b.id);
  const columns = COLUMNS.map(([step, name]) => ({ step, name, tickets: tickets.filter((one) => stepOf(one) === step) })).filter(
    ({ step, tickets }) => step !== "held" || tickets.length,
  );
  const now = data ? Date.parse(data.now) + Date.now() - dataUpdatedAt : 0; // the clock of a kitchen tablet may be wrong
  const limit = (one: KitchenTicket) => data!.stations.find(({ id }) => id === one.station_id)?.target_minutes ?? data!.target_minutes;
  const fresh = columns[0]!.tickets.length;
  return (
    <div className="flex min-h-[calc(100dvh-10rem)] flex-col gap-4 lg:h-[calc(100dvh-8rem)]">
      <p role="status" className="sr-only">
        {data && many(fresh, "{n} new ticket", "{n} new tickets")}
      </p>
      <div>
        <h1 className="text-2xl sm:text-[32px] sm:leading-normal">{t("Kitchen Display")}</h1>
        <p className="text-sm text-muted-foreground">{t("Live order tickets by station")}</p>
      </div>
      <Sound />
      {data && data.stations.length > 0 && (
        <div role="group" aria-label={t("Station")} className="flex flex-wrap gap-2">
          {[{ id: "", name: t("All stations") }, ...data.stations.toSorted((a, b) => a.name.localeCompare(b.name))].map(({ id, name }) => {
            const on = here ? here.id === id : id === "";
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                onClick={() => choose(String(id))}
                className={`min-h-11 rounded-full border px-4 text-sm font-medium transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-secondary"}`}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}
      {data && saved && !here && (
        <p role="status" className="text-xs text-warning">
          {t("The station saved on this screen no longer exists, so all stations are shown. Pick a station to pin it.")}
        </p>
      )}
      {data && data.to_answer.length > 0 && (
        <section aria-label={t("Incoming orders")} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">
            {t("Incoming - needs a decision")} <span className="ml-1 rounded-full bg-destructive px-2 py-0.5 text-xs text-white">{data.to_answer.length}</span>
          </h2>
          <div className="flex gap-3 overflow-x-auto p-0.5 pb-2">
            {data.to_answer.map((order) => (
              <Incoming key={order.id} order={order} now={now} />
            ))}
          </div>
        </section>
      )}
      {data && data.performance.stations.length > 0 && (
        <Card className="items-center gap-4 overflow-x-auto px-3!">
          <p className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Gauge aria-hidden className="size-3.5" /> {t("Avg. time to ready today")}
          </p>
          {data.performance.stations.map((one) => (
            <p key={one.name} className="flex shrink-0 items-baseline gap-1.5 text-sm">
              <span className="text-muted-foreground">{said(one.name)}</span>
              <span className="font-semibold tabular-nums">{t("{m}m", { m: one.minutes })}</span>
              <span className="text-xs text-muted-foreground">({one.tickets})</span>
            </p>
          ))}
        </Card>
      )}
      {error && !data ? (
        <Loading error={error} />
      ) : (
        <div
          className={`flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto sm:grid sm:snap-none sm:grid-cols-2 sm:gap-4 sm:overflow-hidden ${columns.length > 4 ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}
        >
          {columns.map((column) => (
            <section
              key={column.step}
              aria-label={column.name}
              className="flex w-[85%] shrink-0 snap-center flex-col gap-3 overflow-hidden rounded-2xl bg-secondary/40 p-3 sm:w-auto sm:shrink"
            >
              <h2 className="flex items-center justify-between px-1 text-sm font-semibold">
                {column.name} <span className="text-xs font-medium text-muted-foreground">{column.tickets.length}</span>
              </h2>
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto pb-2">
                {!data && [1, 2].map((n) => <Skeleton key={n} className="h-32 rounded-2xl!" />)}
                {data &&
                  column.tickets.map((one) => (
                    <Slip
                      key={one.id}
                      ticket={one}
                      step={column.step}
                      minutes={Math.max(0, Math.floor((now - Date.parse(one.sent_at)) / 60_000))}
                      limit={limit(one)}
                      fast={data.starts_at_once}
                      buzzer={data.buzzers.find(({ table_id }) => table_id === one.table_id)}
                    />
                  ))}
                {data && !column.tickets.length && <p className="py-6 text-center text-xs text-muted-foreground">{t("No tickets")}</p>}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const warning = "flex items-start gap-1 rounded-lg bg-warning/10 px-2 py-1.5 text-xs text-warning";
const pill = "flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium tabular-nums";
const Online = () => <Globe className="size-3.5 text-muted-foreground" aria-label={t("Online order")} />;

/** What a guest ordered alone. The kitchen takes it, or says why not. */
function Incoming({ order, now }: { order: Kitchen["to_answer"][number]; now: number }) {
  const [refusing, setRefusing] = useState(false);
  const answer = (body: { accept: boolean; reason?: string }) => post(`kitchen/tickets/${order.id}/answer`, body);
  const accept = useAct(() => answer({ accept: true }));
  return (
    <Card className="w-[22rem] max-w-full shrink-0 gap-3 border-primary ring-2 ring-primary/30">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            #{order.order} <Online />
          </p>
          <p className="text-xs text-muted-foreground">{[said(order.where), order.guest].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`${pill} bg-secondary text-muted-foreground`}>
          <Clock aria-hidden className="size-3" /> {t("{m}m", { m: Math.max(0, Math.floor((now - Date.parse(order.opened_at)) / 60_000)) })}
        </span>
      </div>
      {order.note && <p className={warning}>{order.note}</p>}
      <ul className="flex flex-col gap-1.5 border-t border-border pt-3 text-sm">
        {order.dishes.map((dish, i) => (
          <li key={i}>
            <span className="font-medium">
              {dish.quantity}× {dish.name}
            </span>
            {dish.options.length > 0 && <span className="block text-xs text-muted-foreground">{dish.options.join(", ")}</span>}
            {dish.note && <span className="block text-xs text-warning">{dish.note}</span>}
          </li>
        ))}
      </ul>
      <div className="mt-auto flex gap-2">
        <Button
          kind="main"
          className="h-12! flex-1 text-base!"
          disabled={accept.isPending}
          aria-label={t("Accept order #{number}", { number: order.order })}
          onClick={() => accept.mutate(undefined, { onError: sayWhy })}
        >
          <Check aria-hidden className="size-5" /> {accept.isPending ? t("Accepting…") : t("Accept")}
        </Button>
        <Button kind="danger" className="h-12! px-4!" aria-label={t("Decline order #{number}", { number: order.order })} onClick={() => setRefusing(true)}>
          <X aria-hidden className="size-5" /> {t("Decline")}
        </Button>
      </div>
      {refusing && (
        <ReasonDialog
          title={t("Decline order #{orderNumber}?", { orderNumber: order.order })}
          about={t("The guest's order is not made and nothing is charged. It stays in History with your reason and name.")}
          usual={[t("Closing soon"), t("Out of stock"), t("Too busy")]}
          label={t("Decline order")}
          onSend={({ reason }) => answer({ accept: false, reason })}
          onClose={() => setRefusing(false)}
        />
      )}
    </Card>
  );
}

/** Who the ticket is for, and how to reach them. */
function Guest({ ticket, onClose }: { ticket: KitchenTicket; onClose: () => void }) {
  const { data, error } = useLive<{ name: string; guest_phone: string; whatsapp: string }>(`kitchen/tickets/${ticket.id}/guest`);
  return (
    <Dialog title={t("Order #{orderNumber}", { orderNumber: ticket.order })} size="small" onClose={onClose}>
      {!data ? (
        <Loading error={error} />
      ) : (
        <div className="flex flex-col gap-3 text-sm [&_p_svg]:size-4">
          <p className="flex items-center gap-2 font-medium">
            <User aria-hidden className="text-muted-foreground" /> {data.name || t("Guest")}
          </p>
          <p className="text-muted-foreground">{said(ticket.where)}</p>
          {data.guest_phone ? (
            <>
              <p className="flex items-center gap-2 text-muted-foreground">
                <Phone aria-hidden /> {data.guest_phone}
              </p>
              <div className="mt-1 flex gap-2 *:flex-1">
                <a href={`tel:${data.guest_phone.replace(/[^+\d]/g, "")}`} className={asButton("main", "small")}>
                  <Phone aria-hidden className="mr-1.5 size-4" /> {t("Call")}
                </a>
                <a href={data.whatsapp} target="_blank" rel="noreferrer" className={asButton("plain", "small")}>
                  <BrandMark of="whatsapp" className="size-4" /> {t("WhatsApp")}
                </a>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t("No phone number on file.")}</p>
          )}
        </div>
      )}
    </Dialog>
  );
}

const NEXT: Record<Step, [label: string, to: LineStatus]> = {
  new: [t("Accept"), "accepted"],
  held: [t("Fire"), "accepted"],
  accepted: [t("Start preparing"), "cooking"],
  cooking: [t("Mark ready"), "ready"],
  ready: [t("Mark served"), "served"],
};
let justMoved = 0; // the ticket whose button had the focus: it stands in another column now

function Slip({
  ticket,
  step,
  minutes,
  limit,
  fast,
  buzzer,
}: {
  ticket: KitchenTicket;
  step: Step;
  minutes: number;
  limit: number;
  fast: boolean;
  buzzer?: Kitchen["buzzers"][number];
}) {
  const manages = useMe().permissions.includes("manage_orders");
  const [open, setOpen] = useState<"guest" | "refuse" | "">("");
  const path = `kitchen/tickets/${ticket.id}`;
  const act = useAct((run: () => Promise<unknown>) => run());
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (justMoved !== ticket.id) return;
    justMoved = 0;
    next.current?.focus({ preventScroll: true });
  }, [ticket.id, step]);
  const go = (run: () => Promise<unknown>, done?: string) =>
    act.mutate(run, { onSuccess: () => done && say(done), onError: (error) => ((justMoved = 0), sayWhy(error)) });
  const atOnce = fast && (step === "new" || step === "held");
  const [label, to] = atOnce ? [t("Start cooking"), "cooking" as const] : NEXT[step];
  const move = () => {
    justMoved = ticket.id;
    go(() => post(to === "served" ? `${path}/served` : `${path}/move`, to === "served" ? undefined : { to }));
  };
  const print = () =>
    go(() => post(`${path}/print`, { key: newKey() }), ticket.is_printed ? t("Reprint sent to the kitchen printer") : t("Ticket sent to the kitchen printer"));
  const rings = buzzer?.state === "ringing" && buzzer.ticket_id === ticket.id;
  const started = step === "cooking";
  const late = minutes >= limit;
  const look =
    step === "new" && minutes < FRESH
      ? "border-primary ring-2 ring-primary/40 motion-safe:animate-pulse"
      : late || ticket.is_priority
        ? "border-warning/50 ring-1 ring-warning/30"
        : "";
  const icon = "size-12! [&_svg]:size-5!";
  return (
    <Card role="article" aria-label={t("Order #{orderNumber}", { orderNumber: ticket.order })} className={`shrink-0 gap-3 ${look}`}>
      <button
        type="button"
        title={t("View customer details")}
        onClick={() => setOpen("guest")}
        className="flex items-center justify-between rounded-md text-left transition hover:opacity-80"
      >
        <span>
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            {ticket.is_priority && <Star aria-label={t("Priority")} className="size-3.5 fill-warning text-warning" />} #{ticket.order}{" "}
            {ticket.is_online && <Online />}
          </span>
          <span className="block text-xs text-muted-foreground">
            {[said(ticket.where), ticket.station, ticket.course, ticket.guest].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className={`${pill} ${late ? "bg-warning/15 text-warning" : "bg-secondary text-muted-foreground"}`}>
          <Timer aria-hidden className="size-3 shrink-0" /> <span className="whitespace-nowrap">{minutesShort(minutes)}</span>
        </span>
      </button>
      {ticket.note && (
        <p className={warning}>
          <Flame aria-hidden className="mt-0.5 size-3 shrink-0" /> {ticket.note}
        </p>
      )}
      {ticket.allergy && <Allergy note={ticket.allergy} />}
      <ul className="flex flex-col gap-2 border-t border-border pt-3 text-sm">
        {ticket.lines
          .filter((line) => !isOver(line))
          .map((line) => (
            <li key={line.id}>
              <p className="font-medium">
                {line.quantity}× {line.name}
              </p>
              {line.allergy && line.allergy !== ticket.allergy ? (
                <Allergy seat={line.seat} note={line.allergy} />
              ) : (
                line.seat && <p className="text-xs text-muted-foreground">{t("Seat {number}", { number: line.seat })}</p>
              )}
              {line.options.length > 0 && <p className="text-xs text-muted-foreground">{line.options.join(", ")}</p>}
              {line.meal && <p className="text-xs text-muted-foreground">{t("for {meal}", { meal: line.meal })}</p>}
              {line.note && (
                <p className="flex items-center gap-1 text-xs text-warning">
                  <Flame aria-hidden className="size-3" /> {line.note}
                </p>
              )}
            </li>
          ))}
      </ul>
      <div className="flex flex-col gap-2">
        {step === "ready" && ticket.table_id && (
          <Button
            size="small"
            disabled={act.isPending}
            onClick={() =>
              go(() => post(rings ? `buzzers/${buzzer!.id}/stop` : `${path}/call`), rings ? undefined : t("Paging {table}", { table: said(ticket.where) }))
            }
          >
            {rings ? t("Ringing. Stop") : t("Call buzzer")}
          </Button>
        )}
        <button ref={next} type="button" disabled={act.isPending} onClick={move} className={`${asButton("main")} h-12! w-full text-base!`}>
          {act.isPending ? t("Updating…") : label}
        </button>
        {step === "new" && (
          <Button className="h-11! w-full" disabled={act.isPending} onClick={() => go(() => post(`${path}/mark`, { on_hold: true }))}>
            {t("Hold ticket")}
          </Button>
        )}
        <div className="flex items-center gap-2">
          {step !== "ready" && (!started || manages) && (
            <Button
              kind="danger"
              className="h-12! min-w-0 flex-1 px-4!"
              aria-label={t("Reject ticket for order {orderNumber}", { orderNumber: ticket.order })}
              onClick={() => setOpen("refuse")}
            >
              <X aria-hidden className="size-5" /> {t("Reject")}
            </Button>
          )}
          <Button
            className={icon}
            title={ticket.is_priority ? t("Unmark priority") : t("Mark priority")}
            aria-label={ticket.is_priority ? t("Unmark priority") : t("Mark priority")}
            disabled={act.isPending}
            onClick={() => go(() => post(`${path}/mark`, { is_priority: !ticket.is_priority }))}
          >
            <Star aria-hidden className={ticket.is_priority ? "fill-warning text-warning" : ""} />
          </Button>
          {!ticket.waits && (
            <Button
              className={icon}
              title={ticket.is_printed ? t("Reprint ticket (marked REPRINT)") : t("Print ticket")}
              aria-label={ticket.is_printed ? t("Reprint ticket") : t("Print ticket")}
              disabled={act.isPending}
              onClick={print}
            >
              <Printer aria-hidden />
            </Button>
          )}
        </div>
      </div>
      {open === "guest" && <Guest ticket={ticket} onClose={() => setOpen("")} />}
      {open === "refuse" && (
        <ReasonDialog
          title={t("Reject ticket for order #{orderNumber}?", { orderNumber: ticket.order })}
          about={
            ticket.table_id
              ? t("{table} will be told the kitchen cannot make this. The ticket stays on record with your name and reason.", { table: said(ticket.where) })
              : t("The guest will be told the kitchen cannot make this. The ticket stays on record with your name and reason.")
          }
          warning={started ? t("This ticket is already being prepared. Rejecting it means the food in progress is wasted.") : undefined}
          usual={[t("Out of stock"), t("Item unavailable"), t("Kitchen too busy"), t("Equipment problem")]}
          label={t("Reject ticket")}
          keep={t("Keep ticket")}
          onSend={({ reason }) => post(`${path}/refuse`, { reason, sure: started })}
          onClose={() => setOpen("")}
        />
      )}
    </Card>
  );
}

const Allergy = ({ note, seat }: { note: string; seat?: number | null }) => (
  <p className="flex items-center gap-1 text-xs font-semibold text-destructive">
    <CircleAlert aria-hidden className="size-3 shrink-0" />
    {seat ? t("ALLERGY — Seat {seat}: {note} — please confirm with server", { seat, note }) : t("ALLERGY: {note} — please confirm with server", { note })}
  </p>
);

/** Nobody touches this screen for long stretches, but it must not go dark or sign out during service. */
function useStayAwake() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | undefined;
    const hold = () => {
      if (!document.hidden)
        navigator.wakeLock?.request("screen").then(
          (got) => (lock = got),
          () => {},
        );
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

/** The bell of this screen. After a reload the browser stays silent until somebody touches the page. */
function Sound() {
  const live = use(Connected);
  const [on, setOn] = useState(isSoundOn);
  const [touched, setTouched] = useState(() => navigator.userActivation?.hasBeenActive ?? true);
  useEffect(() => {
    const touch = () => setTouched(true);
    addEventListener("pointerdown", touch, { once: true });
    return () => removeEventListener("pointerdown", touch);
  }, []);
  const flip = () => {
    switchSound(!on);
    setOn(!on);
    ring();
  };
  const Icon = on ? Volume2 : VolumeX;
  return (
    <div className="flex flex-col gap-2">
      {!live && (
        <Note kind="warning">
          <WifiOff aria-hidden className="mr-2 inline size-4" />
          {t("Live updates are paused - reconnecting. Tickets may be out of date.")}
        </Note>
      )}
      <div className="flex flex-wrap items-center gap-2 [&_button]:h-11">
        {on && !touched && (
          <Button kind="main" onClick={() => ring()}>
            <Volume2 aria-hidden /> {t("Tap to turn on new-ticket sound")}
          </Button>
        )}
        <Button title={t("Per-device setting")} onClick={flip}>
          <Icon aria-hidden /> {on ? t("Sound on") : t("Sound off")}
        </Button>
      </div>
    </div>
  );
}
