import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from "react";
import { type ApiError, type FoodType, type Method, type Upi, call } from "./api";
import { locale, ours, t, zone } from "./words";

export function Button({ kind = "plain", className = "", ...props }: ComponentProps<"button"> & { kind?: "main" | "plain" | "danger" }) {
  const look = {
    main: "bg-accent text-on-accent border-accent hover:brightness-110",
    plain: "border-line hover:bg-raised",
    danger: "border-bad text-bad hover:bg-raised",
  }[kind];
  return (
    <button
      type="button"
      className={`min-h-11 rounded-md border px-4 py-1.5 font-medium disabled:opacity-50 ${look} ${className}`}
      {...props}
    />
  );
}

type FieldProps = { label: string; name: string; hint?: ReactNode; error?: ApiError | null };

export function Field({ label, name, hint, error, ...props }: FieldProps & ComponentProps<"input">) {
  return (
    <Labelled {...{ label, name, hint, error }}>
      {(ids) => <input name={name} className="control" {...ids} {...props} />}
    </Labelled>
  );
}

export function Choice({ label, name, hint, error, children, ...props }: FieldProps & ComponentProps<"select">) {
  return (
    <Labelled {...{ label, name, hint, error }}>
      {(ids) => (
        <select name={name} className="control" {...ids} {...props}>
          {children}
        </select>
      )}
    </Labelled>
  );
}

function Labelled({
  label,
  name,
  hint,
  error,
  children,
}: FieldProps & { children: (ids: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const problem = error?.fields[name];
  const note = problem ?? hint;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": problem ? true : undefined })}
      {note && (
        <p id={`${id}-note`} className={`mt-1 text-base ${problem ? "text-bad" : "text-quiet"}`}>
          {note}
        </p>
      )}
    </div>
  );
}

/** The error for a whole form. Field errors show under their own fields. */
export function Problem({ error }: { error: Error | null | undefined }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md border border-bad px-3 py-2 text-bad">
      {error.message}
    </p>
  );
}

export function Form({ onSubmit, ...props }: Omit<ComponentProps<"form">, "onSubmit"> & { onSubmit: (values: Record<string, string>) => void }) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
      }}
      {...props}
    />
  );
}

export function Dialog({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className={`m-auto ${wide ? "w-[min(46rem,calc(100vw-2rem))]" : "w-[min(30rem,calc(100vw-2rem))]"} rounded-lg border border-line bg-panel p-5 text-ink backdrop:bg-black/60`}
    >
      <h2 id={titleId} className="mb-4">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

/** The two buttons under every form in a dialog. */
export function Actions({ onClose, busy, label, kind = "main" }: { onClose: () => void; busy?: boolean; label: string; kind?: "main" | "danger" }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button onClick={onClose}>{t("Close")}</Button>
      <Button type="submit" kind={kind} disabled={busy}>
        {label}
      </Button>
    </div>
  );
}

export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1>{title}</h1>
      {children}
    </header>
  );
}

export function Loading({ error }: { error?: Error | null }) {
  return error ? <Problem error={error} /> : <p className="text-quiet">{t("Loading…")}</p>;
}

export function when(value: string) {
  return new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone });
}

export const clock = (value: string) => new Date(value).toLocaleTimeString(locale, { timeStyle: "short", timeZone: zone });
/** A day such as 2026-12-23, without any time zone surprises. */
export const dayName = (day: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(locale, options);

/** Paise as people write rupees: ₹1,234.50, and ₹1,234 when there are no paise. */
export function rupees(paise: number) {
  const text = (Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return `${paise < 0 ? "−" : ""}₹${text}`;
}

/** What someone typed in rupees, as whole paise. Anything that is not an amount becomes null, which the server refuses. */
export function paise(text: string | undefined): number | null {
  const clean = (text ?? "").replace(/[₹,\s]/g, "");
  return /^\d+(\.\d{0,2})?$/.test(clean) ? Math.round(Number(clean) * 100) : null;
}

/** The value a money field starts with. */
export const inRupees = (amount: number | null | undefined) => (amount == null ? "" : String(amount / 100));

/** To pay with any UPI app. Nobody tells us when the money is there, so staff look it up. */
export function UpiCode({ upi, onPhone }: { upi: Upi; onPhone?: boolean }) {
  return (
    <div className="grid justify-items-center gap-2 text-center">
      <img src={upi.qr} alt={t("UPI code for {amount}", { amount: rupees(upi.amount) })} className="w-52 rounded-lg bg-white p-2" />
      <p>
        <strong className="block text-xl tabular-nums">{rupees(upi.amount)}</strong>
        {t("Scan with any UPI app")}
        <span className="block text-quiet">{upi.to}</span>
      </p>
      {onPhone && (
        <a href={upi.link} className="inline-flex min-h-12 items-center rounded-md border border-line px-5 font-medium hover:bg-raised">
          {t("Open a UPI app on this phone")}
        </a>
      )}
    </div>
  );
}

export function MoneyField(props: ComponentProps<typeof Field>) {
  return <Field inputMode="decimal" autoComplete="off" placeholder="₹" {...props} />;
}

export function Check({ label, hint, ...props }: { label: ReactNode; hint?: ReactNode } & ComponentProps<"input">) {
  return (
    <label className="flex min-h-11 items-start gap-3 py-2">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-accent" {...props} />
      <span>
        {label}
        {hint && <span className="block text-base text-quiet">{hint}</span>}
      </span>
    </label>
  );
}

/** A row of choices where exactly one is on: tabs, filters, payment methods. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; name: string; count?: number }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto rounded-md border border-line bg-panel p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="min-h-10 flex-1 rounded px-3 font-medium whitespace-nowrap text-quiet hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
        >
          {option.name}
          {option.count !== undefined && <span className="tabular-nums"> {option.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Less, how many, more. */
export function Stepper({ value, min = 1, max = 99, label, onChange }: { value: number; min?: number; max?: number; label: string; onChange: (value: number) => void }) {
  const step = "size-11 text-xl font-semibold hover:bg-raised disabled:opacity-40";
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-md border border-line">
      <button type="button" className={step} aria-label={t("One less, {what}", { what: label })} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <output className="min-w-8 text-center font-semibold tabular-nums">{value}</output>
      <button type="button" className={step} aria-label={t("One more, {what}", { what: label })} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

const TONES = { good: "text-good", bad: "text-bad", accent: "text-accent", quiet: "text-quiet", plain: "" };
export type Tone = keyof typeof TONES;
export function Mark({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`rounded border border-current px-1.5 text-base font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

/** The mark Indian menus use: green dot for veg, red triangle for non-veg, and a yellow dot for egg. */
export function FoodMark({ type }: { type: FoodType }) {
  const [name, colour] = { veg: ["Veg", "#3aa757"], egg: ["Egg", "#d9a514"], non_veg: ["Non-veg", "#c8452f"] }[type] as [string, string];
  return (
    <svg viewBox="0 0 16 16" className="inline-block size-4 shrink-0" role="img" aria-label={t(name)}>
      <rect x="1" y="1" width="14" height="14" rx="1.5" fill="none" stroke={colour} strokeWidth="2" />
      {type === "non_veg" ? <path d="M8 4.2 12 11.4H4z" fill={colour} /> : <circle cx="8" cy="8" r="3.4" fill={colour} />}
    </svg>
  );
}

/** Rows of figures. Columns listed in `right` hold numbers. On a phone the table scrolls sideways inside its own box. */
export function Rows({ head, rows, right = [], empty = ours("Nothing here yet."), foot }: { head: ReactNode[]; rows: ReactNode[][]; right?: number[]; empty?: string; foot?: ReactNode[] }) {
  if (!rows.length) return <p className="text-quiet">{empty}</p>;
  const cell = (index: number) => `px-2 py-2.5 first:ps-4 first:whitespace-nowrap last:pe-4 md:px-3 ${right.includes(index) ? "text-end tabular-nums whitespace-nowrap" : "text-start"}`;
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-panel print:overflow-visible">
      <table className="w-full">
        <thead className="text-base text-quiet">
          <tr>
            {head.map((name, i) => (
              <th key={i} scope="col" className={`${cell(i)} font-medium`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-line">
              {row.map((value, j) => (
                <td key={j} className={cell(j)}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="border-t border-line font-semibold">
              {foot.map((value, i) => (
                <td key={i} className={cell(i)}>
                  {value}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Money by name, the largest first: each with a bar as long as its part of the largest. */
export function Ranked({ rows }: { rows: { name: string; value: number }[] }) {
  const top = Math.max(...rows.map((row) => row.value), 1);
  return (
    <ul className="grid gap-2.5">
      {rows.map((row) => (
        <li key={row.name}>
          <span className="flex justify-between gap-4">
            <span>{row.name}</span>
            <span className="tabular-nums">{rupees(row.value)}</span>
          </span>
          <span className="mt-1 block h-2 rounded-e bg-bar" style={{ width: `${Math.max((Math.max(row.value, 0) / top) * 100, 0.5)}%` }} />
        </li>
      ))}
    </ul>
  );
}

/** A sum written out: each part, then what it comes to. */
export function Sum({ parts, total }: { parts: ([string, ReactNode] | false | null | undefined)[]; total?: [string, ReactNode] }) {
  return (
    <dl className="grid content-start gap-1.5">
      {parts.map(
        (part) =>
          part && (
            <div key={part[0]} className="flex justify-between gap-6">
              <dt className="text-quiet">{part[0]}</dt>
              <dd className="text-end tabular-nums">{part[1]}</dd>
            </div>
          ),
      )}
      {total && (
        <div className="mt-1 flex justify-between gap-6 border-t border-line pt-2 text-lg font-semibold">
          <dt>{total[0]}</dt>
          <dd className="text-end tabular-nums">{total[1]}</dd>
        </div>
      )}
    </dl>
  );
}

export function Section({ title, children, side }: { title: string; children: ReactNode; side?: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="mb-10">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id}>{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}

export const METHODS: Record<Method, string> = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank transfer", wallet: "Wallet", other: "Other", online: "Online", points: "Points", gift: "Gift card", credit: "Store credit", deposit: "Deposit" };
/** What a guest already has here. It pays a bill, but it is no money that comes in. */
export const NOT_MONEY: Method[] = ["points", "gift", "credit", "deposit"];
/** What a cashier records by hand. The first three are the usual ones and always show. */
export const BY_HAND = ["cash", "upi", "card", "bank", "wallet", "other"] as const;
export const USUAL = ["cash", "upi", "card"];

/** Opens a PDF from the server in a new tab, where the browser prints it. */
export function PdfLink({ path, children, download }: { path: string; children: ReactNode; download?: boolean }) {
  return (
    <a
      href={`/api/${path}${download ? "?download=true" : ""}`}
      target={download ? undefined : "_blank"}
      rel="noreferrer"
      className="inline-flex min-h-11 items-center rounded-md border border-line px-4 font-medium hover:bg-raised"
    >
      {children}
    </a>
  );
}

export const post = <T,>(path: string, body?: unknown) => call<T>("POST", path, body);
