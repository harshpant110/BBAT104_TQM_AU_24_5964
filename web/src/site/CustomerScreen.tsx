import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import type { Upi } from "../api";
import { BrandMark } from "../brand";
import { ring } from "../sound";
import { rupees } from "../ui";
import { t } from "../words";
import { useGet } from "./data";
import { useAwake, useNow } from "./device";

type Line = { name: string; options: string[]; quantity: number; amount: number };
type Shown = { kind: "order"; lines: Line[]; due: number } | { kind: "pay"; due: number; upi: Upi } | { kind: "thanks"; paid: number };
type Advert = { id: number; kind: "picture" | "video"; url: string; text: string };
type Screen = { now: Shown | null; advert_seconds: number; fills: boolean; adverts: Advert[] };

const Welcome = () => (
  <div className="m-auto text-center">
    <h1 className="text-5xl font-semibold tracking-tight">{t("Welcome")}</h1>
    <p className="mt-3 text-xl text-muted-foreground">{t("Your order will appear here")}</p>
  </div>
);

/** The second screen at the till. It only listens: the till says what to show. `?here` is the second window of the till itself. */
export function CustomerScreenPage() {
  const { code } = useParams();
  const here = useSearchParams()[0].has("here");
  const { data, error, dataUpdatedAt } = useGet<Screen>(`/screens/${code}`, 1);
  const isLost = useNow() - dataUpdatedAt > 6000; // the last picture stays
  const [sounds, setSounds] = useState(false);
  const now = data?.now;
  const isPaid = now?.kind === "thanks";
  useAwake();
  useEffect(() => {
    if (isPaid) ring();
  }, [isPaid]);
  if (error?.code === "not_found")
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background p-10 text-center">
        <div>
          <h1 className="text-3xl font-semibold">{error.message}</h1>
          <p className="mt-2 text-muted-foreground">{t("Open Settings > Customer screen in RestroFlow and copy this screen’s link again.")}</p>
        </div>
      </main>
    );
  if (!data) return <main className="flex min-h-dvh items-center justify-center bg-black text-white/60">{t("Connecting…")}</main>;
  const plays = !now && !here && data.adverts.length > 0;
  return (
    <main className={`device relative flex min-h-dvh flex-col ${plays ? "bg-black" : "bg-background p-10 text-foreground"}`} onClick={() => setSounds(true)}>
      {here && !sounds && (
        <p className="absolute end-4 top-4 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
          {t("Tap anywhere to enable payment sound")}
        </p>
      )}
      {plays ? <Adverts {...data} /> : now ? <Now shown={now} /> : <Welcome />}
      {isLost && (
        <p role="status" className="absolute end-3 bottom-3 rounded-full bg-[#f59e0b]/90 px-3 py-1 text-xs font-medium text-black">
          {t("Reconnecting… showing the last picture")}
        </p>
      )}
    </main>
  );
}

function Now({ shown }: { shown: Shown }) {
  if (shown.kind === "thanks")
    return (
      <div className="m-auto text-center">
        <h1 className="text-6xl font-semibold tracking-tight">{t("Thank you!")}</h1>
        <p className="mt-4 text-3xl text-muted-foreground tabular-nums">{t("{amount} paid", { amount: rupees(shown.paid) })}</p>
      </div>
    );
  if (shown.kind === "pay")
    return (
      <div className="m-auto flex flex-col items-center text-center">
        <h1 className="text-3xl text-muted-foreground">{t("Scan to pay")}</h1>
        <p className="mt-2 text-7xl font-semibold tracking-tight tabular-nums">{rupees(shown.due)}</p>
        <img
          src={shown.upi.qr}
          alt={t("UPI code for {amount}", { amount: rupees(shown.due) })}
          className="mt-8 size-[368px] rounded-3xl bg-white p-6 shadow-xl"
        />
        <p className="mt-6 text-xl text-muted-foreground">
          {shown.upi.name ? t("Pay to {name} with any UPI app", { name: shown.upi.name }) : t("Pay with any UPI app")}
        </p>
        <div className="mt-3 flex items-center justify-center gap-8">
          <BrandMark of="googlepay" name="Google Pay" className="size-14" />
          <BrandMark of="phonepe" name="PhonePe" className="size-10" />
          <BrandMark of="paytm" name="Paytm" className="size-14" />
        </div>
      </div>
    );
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
      <h1 className="mb-6 text-2xl font-semibold">{t("Your order")}</h1>
      <ul className="flex flex-1 flex-col divide-y divide-border">
        {shown.lines.map((line, i) => (
          <li key={i} className="flex items-baseline justify-between gap-6 py-4 text-3xl">
            <span>
              <span className="me-4 text-muted-foreground">{line.quantity}×</span>
              {[line.name, ...line.options].join(", ")}
            </span>
            <span className="tabular-nums">{rupees(line.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-6 flex items-baseline justify-between border-t-2 border-foreground pt-6 text-5xl font-semibold">
        <span>{t("Total")}</span>
        <span className="tabular-nums">{rupees(shown.due)}</span>
      </p>
    </div>
  );
}

/** One after the other: a picture for its seconds, a video to its end, five minutes at most. What does not load is left out. */
function Adverts({ adverts, advert_seconds, fills }: Screen) {
  const [at, setAt] = useState(0);
  const advert = adverts[at % adverts.length]!;
  const after = adverts[(at + 1) % adverts.length]!;
  const next = () => setAt((n) => n + 1);
  const skip = () => setTimeout(next, 1500);
  useEffect(() => {
    if (after.kind === "picture") new Image().src = after.url;
    const timer = setTimeout(next, advert.kind === "picture" ? advert_seconds * 1000 : 300_000);
    return () => clearTimeout(timer);
  }, [at, advert.kind, advert_seconds, after.kind, after.url]);
  const look = `h-dvh w-screen ${fills ? "object-cover" : "object-contain"}`;
  return advert.kind === "picture" ? (
    <img key={at} src={advert.url} alt={advert.text} className={look} onError={skip} />
  ) : (
    <video key={at} src={advert.url} className={look} autoPlay muted playsInline onEnded={next} onError={skip} aria-label={advert.text} />
  );
}
