/* A touch screen in the restaurant. Nobody is signed in, so between two guests it forgets everything. */
import { ArrowLeft, Check, CircleCheck, Globe, Printer, RefreshCw, ShoppingBag, UtensilsCrossed, WifiOff, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import type { ApiError } from "../api";
import { rupees, when } from "../ui";
import { t } from "../words";
import { asSent, type GuestMenu, post, type Site, type Sums, useAct, useBasket, useGet, useQuote } from "./data";
import { useAwake, useNow } from "./device";
import { choose, LANGUAGES, useLanguage } from "./language";
import { BasketRows, Big, FINGER, Gone, items, Notice, Ordering, useShelf } from "./Shop";
import { Bill, type Listed } from "./Sums";

type Way = "dine_in" | "takeaway";
type KioskInfo = { name: string; logo: string | null; ways: Way[]; is_paused: boolean };
type Made = { number: string; total: number; waits: boolean; code: string };
type Ticket = Made & { sums: Sums; lines: Listed[] };
const QUIET = 60; // seconds without a touch, then a warning
const WARNING = 15;
const NUMBER = 25; // the order number stays this long
const SIGNS = { dine_in: UtensilsCrossed, takeaway: ShoppingBag };
const wayText = (way: Way) => (way === "dine_in" ? t("Eat here") : t("Take away"));
const broken = (error: ApiError | null) => ["offline", "server"].includes(error?.code ?? "");

export function KioskPage({ site }: { site: Site }) {
  const { code } = useParams();
  const info = useGet<KioskInfo>(`/kiosk/${code}`, 20);
  const menu = useGet<GuestMenu>("/menu?at_table=true", 15);
  // Every guest gets a new page, so nothing of the last one is left.
  const [round, setRound] = useState(0);
  useAwake();
  document.title = info.data?.name ?? t("Order here");
  const again = () => (void info.refetch(), void menu.refetch());
  return (
    // Everything on it is measured in rem, so it grows with the screen.
    <div className="kiosk device fixed inset-0 overflow-hidden bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] select-none">
      <Visit
        key={round}
        site={site}
        code={code!}
        info={info.data}
        menu={menu.data}
        trouble={info.error ?? menu.error}
        onAgain={again}
        onEnd={() => setRound((n) => n + 1)}
      />
    </div>
  );
}

type VisitProps = { site: Site; code: string; info?: KioskInfo; menu?: GuestMenu; trouble: ApiError | null; onAgain: () => void; onEnd: () => void };
function Visit({ site, code, info, menu, trouble, onAgain, onEnd }: VisitProps) {
  const [step, setStep] = useState<"welcome" | "way" | "menu" | "check">("welcome");
  const [way, setWay] = useState<Way>("dine_in");
  const [made, setMade] = useState<Ticket | null>(null);
  const [leaving, setLeaving] = useState(false);
  const own = useBasket("kiosk");
  const { basket, count, add, setQuantity, save, clear } = own;
  const shelf = useShelf(menu, basket, save);
  const language = useLanguage();
  useEffect(() => {
    if (step !== "welcome") return;
    const forget = setTimeout(() => void choose(undefined, false), QUIET * 1000); // somebody chose a language and went away
    return () => clearTimeout(forget);
  }, [step, language]);
  const end = () => {
    clear();
    void choose(undefined, false); // the next guest starts in the language of the kiosk
    onEnd();
  };
  const start = () => {
    clear(); // also after the screen was switched off halfway through an order
    // Browsers fill the screen only after a touch.
    if (!document.fullscreenElement) void document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    if (info!.ways.length === 1) setWay(info!.ways[0]!);
    setStep(info!.ways.length === 1 ? "menu" : "way");
  };

  if (made) return <Done info={info!} way={way} made={made} isLost={broken(trouble)} onEnd={end} />;
  if (!info || !menu || step === "welcome" || trouble?.code === "not_found") return <Welcome {...{ info, menu, trouble, onAgain }} onStart={start} />;

  const header = (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-card px-4 py-2">
      <p className="min-w-32 flex-1 truncate text-[1.4rem] font-bold">{info.name}</p>
      {step !== "way" && <span className={PILL}>{wayText(way)}</span>}
      {step === "menu" && !count && info.ways.length > 1 && (
        <button
          type="button"
          className={`-ms-2 rounded-xl px-3 font-semibold text-primary underline-offset-4 hover:underline ${FINGER}`}
          onClick={() => setStep("way")}
        >
          {t("Change")}
        </button>
      )}
      <Languages />
      <button
        type="button"
        onClick={() => (count ? setLeaving(true) : end())}
        className={`inline-flex items-center gap-2 rounded-xl border-2 border-border px-4 text-[1.05rem] font-semibold hover:bg-secondary ${FINGER}`}
      >
        <X className="size-5" aria-hidden /> {t("Cancel")}
      </button>
    </header>
  );
  return (
    <>
      {broken(trouble) && step !== "check" && (
        <div className="absolute inset-x-0 top-0 z-20 p-3">
          <NoConnection />
        </div>
      )}
      {step === "way" && (
        <div className="flex h-full flex-col">
          {header}
          <main className="flex min-h-0 flex-1 flex-col items-center justify-center gap-10 px-8 text-center">
            <h1 className="text-[2.75rem] font-bold">{t("Where will you eat?")}</h1>
            <div className="flex w-full max-w-4xl flex-col gap-6 sm:flex-row">
              {info.ways.map((one) => {
                const Sign = SIGNS[one];
                return (
                  <button
                    key={one}
                    type="button"
                    onClick={() => (setWay(one), setStep("menu"))}
                    className={`flex min-h-56 flex-1 flex-col items-center justify-center gap-4 rounded-3xl border-4 border-border bg-card text-[2rem] font-bold transition-colors hover:border-primary hover:bg-accent active:scale-[0.98] ${FINGER}`}
                  >
                    <Sign className="size-16 text-primary" aria-hidden /> {wayText(one)}
                  </button>
                );
              })}
            </div>
          </main>
        </div>
      )}
      {step === "menu" && <Ordering {...{ site, menu, shelf, count, header }} onAdd={add} onChange={setQuantity} onReview={() => setStep("check")} />}
      {step === "check" && (
        <Review {...{ code, way, header, shelf, own }} isLost={broken(trouble)} onBack={() => setStep("menu")} onMade={setMade} onEnd={end} />
      )}
      {leaving && (
        <Ask title={t("Cancel your order and go back to the start?")} onClose={() => setLeaving(false)}>
          <div className="flex gap-3">
            <Big look="plain" large className="flex-1" onClick={() => setLeaving(false)}>
              {t("Keep ordering")}
            </Big>
            <Big look="danger" large className="flex-1" onClick={end}>
              {t("Cancel")}
            </Big>
          </div>
        </Ask>
      )}
      {/* What may already be with the kitchen is not thrown away by the clock. */}
      {!basket.unsure && <StillThere onEnd={end} />}
    </>
  );
}

const PILL = "rounded-full bg-secondary px-4 py-2 text-[1.05rem] font-semibold";
const NoConnection = () => (
  <Notice kind="error" title={t("No connection")}>
    {t("Orders can't be placed until the connection is back.")}
  </Notice>
);

function Welcome({ info, menu, trouble, onAgain, onStart }: Pick<VisitProps, "info" | "menu" | "trouble" | "onAgain"> & { onStart: () => void }) {
  const retry = (
    <Big look="plain" onClick={onAgain}>
      <RefreshCw className="size-5" aria-hidden /> {t("Try now")}
    </Big>
  );
  const body = () => {
    if (trouble?.code === "not_found")
      return (
        <Notice kind="error" title={t("This kiosk is not available")}>
          {t("Please tell a member of staff.")}
        </Notice>
      );
    if (trouble)
      return (
        <Notice kind="error" title={t("We can't reach the restaurant")} action={retry}>
          {t("We are retrying automatically. If this continues, please tell a member of staff.")}
        </Notice>
      );
    if (!info || !menu)
      return (
        <div role="status" aria-label={t("Loading…")} className="h-16 w-[22rem] max-w-full animate-pulse rounded-2xl bg-secondary motion-reduce:animate-none" />
      );
    if (info.is_paused) return <Notice kind="warning" title={t("The kitchen is very busy. Please order at the counter.")} />;
    if (!menu.categories.length)
      return (
        <Notice kind="warning" title={t("Nothing is available right now")} action={retry}>
          {t("Please ask a member of staff.")}
        </Notice>
      );
    return (
      <Big large className="min-w-[min(22rem,100%)] text-[1.75rem]!" onClick={onStart}>
        {t("Touch the screen to start")}
      </Big>
    );
  };
  return (
    <main className="flex h-full flex-col items-center justify-center gap-8 px-8 text-center">
      {info?.logo ? (
        <img src={info.logo} alt="" className="size-28 rounded-3xl object-contain" />
      ) : (
        <UtensilsCrossed className="size-20 text-primary" aria-hidden />
      )}
      <div>
        <h1 className="min-h-[1.25em] text-[3rem] leading-tight font-bold tracking-tight">{info?.name}</h1>
        <p className="mt-2 text-[1.75rem] text-muted-foreground">{t("Order here")}</p>
      </div>
      <div className="flex max-w-2xl justify-center">{body()}</div>
    </main>
  );
}

function Languages() {
  const now = useLanguage();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const leave = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    addEventListener("keydown", leave);
    return () => removeEventListener("keydown", leave);
  }, [open]);
  return (
    <span className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`inline-flex items-center gap-2 rounded-xl bg-secondary px-4 text-[1.05rem] font-bold hover:bg-muted ${FINGER}`}
      >
        <Globe className="size-5" aria-hidden /> <span lang={now}>{LANGUAGES[now]}</span> <span className="sr-only">{t("Language")}</span>
      </button>
      {open && (
        <>
          <span className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div
            role="group"
            aria-label={t("Language")}
            className="fixed inset-x-3 top-20 z-50 grid max-h-[calc(100dvh-6rem)] grid-cols-2 gap-2 overflow-y-auto rounded-2xl border border-border bg-card p-3 shadow-xl sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-2 sm:w-[34rem] sm:grid-cols-3"
          >
            {Object.entries(LANGUAGES).map(([code, name]) => (
              <button
                key={code}
                type="button"
                autoFocus={code === now}
                lang={code}
                aria-pressed={code === now}
                onClick={() => (void choose(code, false), setOpen(false))}
                className={`flex items-center justify-between gap-2 rounded-xl px-4 text-start text-[1.05rem] font-semibold ${code === now ? "bg-primary text-primary-foreground" : "bg-secondary hover:bg-muted"} ${FINGER}`}
              >
                {name} {code === now && <Check className="size-5 shrink-0" aria-hidden />}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}

/** A question over everything else. */
function Ask({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current?.showModal(), []);
  return (
    <dialog
      ref={box}
      aria-label={title}
      onClose={onClose}
      className="m-auto w-full max-w-[min(40rem,calc(100%-3rem))] rounded-3xl bg-card p-8 text-center text-foreground shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-5">
        <p className="text-[1.75rem] font-bold">{title}</p>
        {children}
      </div>
    </dialog>
  );
}

/** Someone who walks away leaves nothing behind for the next guest. */
function StillThere({ onEnd }: { onEnd: () => void }) {
  const now = useNow();
  const touched = useRef(Date.now());
  const left = Math.ceil(QUIET + WARNING - (now - touched.current) / 1000);
  const warns = left <= WARNING;
  const stay = () => (touched.current = Date.now());
  useEffect(() => {
    if (warns) return; // then only the button counts
    const signs = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
    for (const sign of signs) addEventListener(sign, stay, { passive: true, capture: true });
    return () => {
      for (const sign of signs) removeEventListener(sign, stay, { capture: true });
    };
  }, [warns]);
  useEffect(() => {
    if (left <= 0) onEnd();
  }, [left <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!warns || left <= 0) return null;
  return (
    <Ask title={t("Are you still there?")} onClose={stay}>
      <p aria-live="polite" className="text-[1.35rem] text-muted-foreground tabular-nums">
        {t("Your order will be cleared in {seconds} s", { seconds: left })}
      </p>
      <Big large onClick={stay}>
        {t("I'm still here")}
      </Big>
    </Ask>
  );
}

type ReviewProps = {
  code: string;
  way: Way;
  header: ReactNode;
  own: ReturnType<typeof useBasket>;
  shelf: ReturnType<typeof useShelf>;
  isLost: boolean;
  onBack: () => void;
  onMade: (made: Ticket) => void;
  onEnd: () => void;
};
/** The last look before it is sent. Sent again after a broken connection, it is still one order. */
function Review({ code, way, header, own, shelf, isLost, onBack, onMade, onEnd }: ReviewProps) {
  const { basket, count, save, clear, setQuantity } = own;
  const quote = useQuote(basket, true);
  const lines = shelf.rows.map((row) => ({ name: [row.name, row.chosen].filter(Boolean).join(", "), quantity: row.item.quantity, amount: row.amount }));
  const send = useAct(
    () => post<Made>(`/kiosk/${code}/orders`, { key: basket.key, kind: way, items: asSent(basket.items), total: quote.data!.total }),
    (made) => {
      clear();
      onMade({ ...made, sums: quote.data!, lines });
    },
  );
  const confirm = () => send.mutate(undefined, { onError: (error) => save({ ...basket, unsure: broken(error) }) });
  const trouble = send.error;
  const box = "rounded-3xl border-2 border-border bg-card";
  return (
    <div className="flex h-full flex-col">
      {header}
      <Gone names={shelf.gone} />
      <main className="flex min-h-0 flex-1 flex-col gap-4 p-4 lg:flex-row lg:gap-6 lg:p-6">
        <section className={`flex min-h-0 flex-1 flex-col ${box}`}>
          <h1 className="flex items-center justify-between gap-3 border-b border-border p-5 text-[1.9rem] font-bold">
            {t("Check your order")} <span className={`text-[1.1rem]! py-1! ${PILL}`}>{wayText(way)}</span>
          </h1>
          <div className="min-h-0 flex-1 overflow-y-auto px-5">
            <BasketRows rows={shelf.rows} locked={send.isPending || basket.unsure} onChange={setQuantity} />
          </div>
        </section>
        <section aria-label={t("Total")} className={`flex shrink-0 flex-col justify-between gap-4 overflow-y-auto p-5 lg:w-[26rem] ${box}`}>
          <div className="grid gap-2">
            {quote.data && count > 0 && <Bill sums={quote.data} className="text-[1.15rem] [&_[data-total]]:text-[2rem] [&_[data-total]]:font-bold" />}
            <p className="text-muted-foreground">{items(count)}</p>
            <p className="text-[1.05rem] font-medium">{t("You pay at the counter.")}</p>
          </div>
          <div className="grid gap-3">
            {shelf.blocked && <Notice kind="warning" title={t("Remove paused items to send this order.")} />}
            {isLost && !trouble && <NoConnection />}
            {trouble?.code === "offline" ? (
              <Notice kind="error" title={t("No connection to the restaurant")}>
                {t("We don't know whether your order arrived. Press “Try again”; a duplicate order will not be created.")}
              </Notice>
            ) : trouble?.code === "server" ? (
              <Notice kind="error" title={t("The server is not responding")}>
                {t("We don't know whether your order arrived. Press “Try again”; a duplicate order will not be created.")}
              </Notice>
            ) : trouble?.code === "slow_down" ? (
              <Notice kind="error" title={t("Too many attempts")}>
                {t("Wait a few seconds and try again.")}
              </Notice>
            ) : (
              (trouble ?? quote.error) && (
                <Notice kind="error" title={t("We couldn't send your order")}>
                  {(trouble ?? quote.error)!.message}
                </Notice>
              )
            )}
            <Big large busy={send.isPending} disabled={isLost || shelf.blocked || !count || !quote.data} onClick={confirm}>
              {send.isPending ? (
                t("Sending…")
              ) : basket.unsure ? (
                <>
                  <RefreshCw className="size-6" aria-hidden /> {t("Try again")}
                </>
              ) : (
                t("Confirm order")
              )}
            </Big>
            {basket.unsure ? (
              <Big look="plain" disabled={send.isPending} onClick={onEnd}>
                {t("Start over")}
              </Big>
            ) : (
              <Big look="plain" disabled={send.isPending} onClick={onBack}>
                <ArrowLeft className="size-5" aria-hidden /> {t("Keep ordering")}
              </Big>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

function Done({ info, way, made, isLost, onEnd }: { info: KioskInfo; way: Way; made: Ticket; isLost: boolean; onEnd: () => void }) {
  const [since] = useState(() => Date.now());
  const left = Math.max(0, NUMBER - Math.floor((useNow() - since) / 1000));
  useEffect(() => {
    if (!left) onEnd();
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <main className="flex h-full flex-col items-center justify-center gap-6 overflow-y-auto px-8 py-6 text-center print:hidden">
        <CircleCheck className="size-24 shrink-0 text-success" aria-hidden />
        <h1 className="text-[3rem] leading-tight font-bold">{t("Order sent!")}</h1>
        <div role="status">
          <p className="text-[1.5rem] text-muted-foreground">{t("Your order number")}</p>
          <p className="text-[5.5rem] leading-none font-extrabold tracking-wide text-primary tabular-nums">{made.number.split("-").pop()}</p>
          <p className="mt-1 text-muted-foreground tabular-nums">{made.number}</p>
        </div>
        <p className="text-[1.5rem] font-semibold">{t("Please pay at the counter. Your order is not paid yet.")}</p>
        {made.waits && <p className="text-[1.25rem] text-muted-foreground">{t("waiting for the restaurant to confirm")}</p>}
        <p className="text-[1.25rem] tabular-nums">
          {t("Total")}: <strong>{rupees(made.total)}</strong>
        </p>
        <div className="flex flex-wrap justify-center gap-4">
          <Big look="plain" large onClick={() => print()}>
            <Printer className="size-6" aria-hidden /> {t("Print ticket")}
          </Big>
          <Big large onClick={onEnd}>
            {t("New order")}
          </Big>
        </div>
        <p className="text-[1.1rem] text-muted-foreground tabular-nums">{t("Back to the start in {seconds} s", { seconds: left })}</p>
        {isLost && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <WifiOff className="size-5" aria-hidden /> {t("No connection")}
          </p>
        )}
      </main>
      {/* The paper for the guest. The browser shows its own print window; whether paper came out, nobody can know. */}
      <section aria-hidden className="slip hidden print:block">
        <p className="text-center text-[16px] font-bold">{info.name}</p>
        <p className="mt-2 text-center">{t("Order")}</p>
        <p className="text-center text-[44px] leading-none font-extrabold">{made.number.split("-").pop()}</p>
        <p className="text-center">{made.number}</p>
        <p className="mt-2 flex justify-between font-bold">
          <span>{wayText(way)}</span>
          <span>{when(new Date(since).toISOString())}</span>
        </p>
        <Bill sums={made.sums} lines={made.lines} className="my-2 border-y border-dashed border-black py-2" />
        <p className="text-center text-[18px] font-extrabold">{t("NOT PAID")}</p>
        <p className="text-center">{t("Pay at the counter")}</p>
        <img src={made.code} alt="" className="mx-auto mt-2 w-32" />
      </section>
    </>
  );
}
