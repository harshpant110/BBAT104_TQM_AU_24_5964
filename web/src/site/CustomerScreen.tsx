import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import type { Upi } from "../api";
import { ring } from "../sound";
import { Loading, rupees, UpiCode } from "../ui";
import { t } from "../words";
import { type Sums, useGet } from "./data";
import { FillScreen, useAwake, useNow } from "./device";
import { SumsTable } from "./Sums";

type Line = { name: string; options: string[]; quantity: number; amount: number };
type Shown = { kind: "thanks" } | { kind: "order" | "bill"; lines: Line[]; sums: Sums; due: number; upi: Upi | null };
type Advert = { id: number; kind: "picture" | "video"; url: string; text: string; seconds: number; fills: boolean };
type Screen = { name: string; logo: string | null; now: Shown | null; idle_seconds: number; adverts: Advert[] };

/** The second screen at the till. It only listens: the till says what to show. */
export function CustomerScreenPage() {
  const { code } = useParams();
  const { data, error, dataUpdatedAt } = useGet<Screen>(`/screens/${code}`, 1);
  const now = useNow();
  const [quietSince, setQuietSince] = useState(now);
  useAwake();
  // After half a minute without an answer the order may be old, so it goes away.
  const lost = Boolean(data) && now - dataUpdatedAt > 30_000;
  const shown = lost || error?.code === "not_found" ? null : data?.now;
  useEffect(() => {
    if (shown) return () => setQuietSince(Date.now());
  }, [Boolean(shown)]); // eslint-disable-line react-hooks/exhaustive-deps
  const isPaid = shown?.kind === "thanks";
  useEffect(() => {
    if (isPaid) ring();
  }, [isPaid]);
  if (!data || error?.code === "not_found") {
    return (
      <main className="grid min-h-dvh place-items-center p-8 text-2xl">
        <Loading error={error} />
      </main>
    );
  }
  if (isPaid) {
    return (
      <main className="grid min-h-dvh place-content-center gap-4 bg-accent p-8 text-center text-on-accent">
        <h1 className="!text-7xl">{t("Thank you")}</h1>
        <p className="text-3xl">{t("We hope to see you again soon.")}</p>
      </main>
    );
  }
  if (shown) return <Order shown={shown} name={data.name} />;
  if (data.adverts.length && now - quietSince > data.idle_seconds * 1000) return <Adverts adverts={data.adverts} name={data.name} />;
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-8 text-center">
      {data.logo && <img src={data.logo} alt="" className="max-h-56 max-w-md object-contain" />}
      <h1 className="!text-6xl">{data.name}</h1>
      <p className="text-3xl text-quiet">{lost ? t("One moment, please.") : t("Welcome")}</p>
      <div className="absolute end-4 bottom-4">
        <FillScreen />
      </div>
    </main>
  );
}

function Order({ shown, name }: { shown: Extract<Shown, { sums: Sums }>; name: string }) {
  const last = useRef<HTMLLIElement>(null);
  useEffect(() => {
    last.current?.scrollIntoView({ block: "nearest" }); // newer browsers return a promise here, which must not become the clean-up
  }, [shown.lines.length]);
  return (
    <main className="grid h-dvh gap-8 p-8 text-xl max-md:overflow-y-auto md:grid-cols-[1.2fr_1fr]">
      <section aria-label={t("Your order")} className="flex min-h-0 flex-col">
        <h1 className="mb-4 !text-3xl">{name}</h1>
        <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto border-y border-line text-2xl">
          {shown.lines.map((line, i) => (
            <li key={i} ref={i === shown.lines.length - 1 ? last : undefined} className="flex justify-between gap-6 py-3">
              <span>
                {line.quantity} × {line.name}
                {line.options.length > 0 && <span className="block text-lg text-quiet">{line.options.join(", ")}</span>}
              </span>
              <span className="tabular-nums">{rupees(line.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="pt-4">
          <SumsTable sums={shown.sums} />
        </div>
      </section>
      <section aria-label={t("To pay")} className="grid content-center justify-items-center gap-6 rounded-lg bg-panel p-6 text-center">
        <p className="text-2xl text-quiet">
          {t("To pay")}
          <strong className="block text-7xl font-bold tracking-tight text-ink tabular-nums">{rupees(shown.due)}</strong>
        </p>
        {shown.upi && <UpiCode upi={shown.upi} />}
      </section>
    </main>
  );
}

/** One after the other: a picture for its seconds, a video to its end. */
function Adverts({ adverts, name }: { adverts: Advert[]; name: string }) {
  const [at, setAt] = useState(0);
  const advert = adverts[at % adverts.length]!;
  const next = () => setAt((n) => n + 1);
  const look = `size-full ${advert.fills ? "object-cover" : "object-contain"}`;
  useEffect(() => {
    if (advert.kind !== "picture") return;
    const timer = setTimeout(next, advert.seconds * 1000);
    return () => clearTimeout(timer);
  }, [at, advert.kind, advert.seconds]);
  return (
    <main className="relative h-dvh bg-black">
      <h1 className="sr-only">{name}</h1>
      {advert.kind === "picture" ? (
        <img key={at} src={advert.url} alt={advert.text} className={look} />
      ) : (
        <video key={at} src={advert.url} className={look} autoPlay muted playsInline onEnded={next} onError={next} aria-label={advert.text} />
      )}
      {advert.text && <p className="absolute inset-x-0 bottom-0 bg-black/70 px-8 py-5 text-center text-3xl font-semibold text-white">{advert.text}</p>}
    </main>
  );
}
