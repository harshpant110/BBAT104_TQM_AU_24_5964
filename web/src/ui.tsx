import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check as CheckIcon,
  ChevronDown,
  CircleCheck,
  CircleX,
  Eye,
  EyeOff,
  Info,
  type LucideIcon,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { type ComponentProps, type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { type ApiError, api, call, type FoodType, type Method, type Upi } from "./api";
import { locale, ours, t, zone } from "./words";

const KINDS = {
  main: "border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
  plain: "border-border bg-background hover:bg-muted aria-expanded:bg-muted dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
  soft: "border-transparent bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]",
  ghost: "border-transparent hover:bg-muted aria-expanded:bg-muted dark:hover:bg-muted/50",
  danger: "border-transparent bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30",
  link: "border-transparent text-primary underline-offset-4 hover:underline",
};
const SIZES = {
  small: "h-7 gap-1 px-2.5 text-[0.8rem] [&_svg:not([class*='size-'])]:size-3.5",
  usual: "h-8 gap-1.5 px-2.5 text-sm [&_svg:not([class*='size-'])]:size-4",
  large: "h-9 gap-1.5 px-2.5 text-sm [&_svg:not([class*='size-'])]:size-4",
  tall: "h-11 gap-1.5 px-4 text-sm [&_svg:not([class*='size-'])]:size-4",
  icon: "size-8 [&_svg:not([class*='size-'])]:size-4",
  "small-icon": "size-7 pointer-coarse:min-w-11 [&_svg:not([class*='size-'])]:size-4",
};
export type Kind = keyof typeof KINDS;
export type Size = keyof typeof SIZES;

/** How a button looks, also for a link that stands among buttons. */
export const asButton = (kind: Kind = "plain", size: Size = "usual") =>
  `inline-flex shrink-0 items-center justify-center rounded-lg border bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 ${KINDS[kind]} ${SIZES[size]}`;

/** A link that fetches a file. */
export const asFile = "inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm whitespace-nowrap hover:bg-muted";

export function Button({ kind = "plain", size = "usual", className = "", ...props }: ComponentProps<"button"> & { kind?: Kind; size?: Size }) {
  return <button type="button" className={`${asButton(kind, size)} ${className}`} {...props} />;
}

type FieldProps = { label: ReactNode; name: string; hint?: ReactNode; error?: ApiError | null };

export function Field({ label, name, hint, error, ...props }: FieldProps & ComponentProps<"input">) {
  return <Labelled {...{ label, name, hint, error }}>{(ids) => <input name={name} className="control" {...ids} {...props} />}</Labelled>;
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

export function Labelled({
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
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm leading-none font-medium">
        {label}
      </label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": problem ? true : undefined })}
      {note && (
        <p id={`${id}-note`} className={`text-xs ${problem ? "text-destructive" : "text-muted-foreground"}`}>
          {note}
        </p>
      )}
    </div>
  );
}

/** A password, which can be looked at while typing it on a phone. */
export function PasswordField({ label, name, hint, error, ...props }: FieldProps & ComponentProps<"input">) {
  const [seen, setSeen] = useState(false);
  return (
    <Labelled {...{ label, name, hint, error }}>
      {(ids) => (
        <div className="relative">
          <input
            name={name}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            {...ids}
            {...props}
            type={seen ? "text" : "password"}
            className={`control pr-12 ${props.className ?? ""}`}
          />
          <button
            type="button"
            aria-pressed={seen}
            aria-label={seen ? t("Hide password") : t("Show password")}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setSeen(!seen)}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-muted-foreground hover:text-foreground"
          >
            {seen ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
          </button>
        </div>
      )}
    </Labelled>
  );
}

export function TextArea({ label, name, hint, error, ...props }: FieldProps & ComponentProps<"textarea">) {
  return <Labelled {...{ label, name, hint, error }}>{(ids) => <textarea name={name} className="control" {...ids} {...props} />}</Labelled>;
}

/** The error for a whole form. Field errors show under their own fields. */
export function Problem({ error }: { error: Error | null | undefined }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {error.message}
    </p>
  );
}

const NOTES = {
  success: ["bg-success/10 text-success", CircleCheck],
  error: ["bg-destructive/10 text-destructive", CircleX],
  warning: ["bg-warning/10 text-warning", TriangleAlert],
  info: ["bg-secondary text-foreground", Info],
} as const;
/** What came of something, beside the thing that was done. */
export function Note({
  kind = "info",
  onHide,
  className = "",
  children,
}: {
  kind?: keyof typeof NOTES;
  onHide?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const [look, Icon] = NOTES[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-lg px-3 py-2 text-sm ${look} ${className}`}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words">{children}</span>
      {onHide && (
        <button type="button" aria-label={ours("Dismiss message")} className="shrink-0 opacity-70 hover:opacity-100" onClick={onHide}>
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

export function Form({ onSubmit, ...props }: Omit<ComponentProps<"form">, "onSubmit"> & { onSubmit: (values: Record<string, string>) => void }) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation(); // a window opened from a form must not send that form too
        onSubmit(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>);
      }}
      {...props}
    />
  );
}

const WIDTHS = {
  small: "sm:max-w-sm",
  item: "sm:max-w-xl md:max-w-2xl",
  usual: "sm:max-w-md",
  large: "sm:max-w-lg",
  access: "sm:max-w-xl",
  wide: "sm:max-w-3xl",
  import: "sm:max-w-2xl",
  full: "sm:max-w-5xl",
  sheet: "sm:max-w-2xl max-sm:mb-0 max-sm:h-[92dvh] max-sm:max-w-full max-sm:rounded-t-2xl max-sm:rounded-b-none",
};
/** `bare`: only its content, which shows the title itself, from edge to edge. `framed`: the title and the buttons stay in sight, and what is between them (a `Body`) scrolls. */
export function Dialog({
  title,
  about,
  onClose,
  wide,
  size = wide ? "wide" : "usual",
  framed,
  bare,
  children,
}: {
  title: ReactNode;
  about?: ReactNode;
  onClose: () => void;
  wide?: boolean;
  size?: keyof typeof WIDTHS;
  framed?: boolean;
  bare?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
    if (matchMedia("(pointer: coarse)").matches) ref.current?.focus(); // no keyboard over it before anybody asks
  }, []);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click beside the dialog closes it, one that began inside and slipped out does not.
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          event.detail &&
          (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
        )
          event.currentTarget.close();
      }}
      className={`m-auto w-full max-w-[calc(100%-2rem)] overscroll-contain rounded-xl bg-popover text-sm ${framed ? "max-h-[92dvh] flex-col overflow-hidden open:flex" : `max-h-[calc(100dvh-2rem)] overflow-y-auto ${bare ? "" : "p-4"}`} text-popover-foreground ring-1 ring-foreground/10 outline-none backdrop:bg-black/10 backdrop:backdrop-blur-xs ${WIDTHS[size]}`}
    >
      <div className={bare ? "sr-only" : `flex shrink-0 flex-col gap-2 ${framed ? "border-b border-border/50 p-4 pr-12 pb-3 sm:p-5 sm:pb-3" : "mb-4 pr-8"}`}>
        <h2 id={titleId} className="text-base leading-none font-medium">
          {title}
        </h2>
        {about && <p className="text-sm text-muted-foreground">{about}</p>}
      </div>
      {children}
      {/* Last, so that the first field gets the focus and not this. */}
      <Button kind="ghost" size="small-icon" className="absolute top-2 right-2" aria-label={t("Close")} onClick={() => ref.current?.close()}>
        <X />
      </Button>
    </dialog>
  );
}

/** What scrolls in a framed dialog, inside its form. */
export const Body = ({ children }: { children: ReactNode }) => <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-5">{children}</div>;

/** The strip with the buttons at the bottom of a dialog. */
export function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t border-border bg-muted/50 p-4 sm:flex-row sm:justify-end">{children}</div>
  );
}

/** The two buttons under every form in a dialog. */
export function Actions({
  onClose,
  back = t("Cancel"),
  busy,
  label,
  kind = "main",
}: {
  onClose: () => void;
  back?: string;
  busy?: boolean;
  label: string;
  kind?: "main" | "danger";
}) {
  return (
    <Foot>
      <Button onClick={onClose}>{back}</Button>
      <Button type="submit" kind={kind} disabled={busy}>
        {label}
      </Button>
    </Foot>
  );
}

/** A panel that comes in from the side, or from below on a phone. */
export function Sheet({
  title,
  side = "right",
  onClose,
  className = "",
  children,
}: {
  title: string;
  side?: "left" | "right" | "bottom";
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const place = {
    left: "mr-auto h-dvh max-h-dvh border-r",
    right: "ml-auto h-dvh max-h-dvh border-l",
    bottom: "mt-auto w-full max-w-full max-h-[85dvh] rounded-t-2xl border-t",
  }[side];
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}
      className={`m-0 flex-col border-border bg-popover text-sm text-popover-foreground shadow-lg outline-none backdrop:bg-black/10 backdrop:backdrop-blur-xs open:flex ${place} ${className}`}
    >
      {children}
    </dialog>
  );
}

/** Short lines under each other, with something at each end. */
export const Lines = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <ul className={`flex flex-col divide-y divide-border/60 text-sm ${className}`}>{children}</ul>
);
export const Line = ({ children, className = "py-2" }: { children: ReactNode; className?: string }) => (
  <li className={`flex items-center justify-between gap-3 ${className}`}>{children}</li>
);

/** `oneLine`: on a phone the buttons stay beside the title. */
export function PageHead({ title, about, oneLine, children }: { title: ReactNode; about?: ReactNode; oneLine?: boolean; children?: ReactNode }) {
  return (
    <header className={`mb-6 flex items-center justify-between ${oneLine ? "" : "flex-wrap gap-3"}`}>
      <div className="min-w-0">
        <h1 className="text-[32px] leading-normal">{title}</h1>
        {about && <p className="text-sm text-muted-foreground">{about}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-muted ${className}`} />;
}

/** In place of something that is still on its way, or did not arrive. A failure never looks like "nothing here yet". */
export function Loading({ error }: { error?: Error | null }) {
  const queries = useQueryClient();
  if (error)
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-8 text-center">
        <p className="max-w-sm text-sm">{error.message}</p>
        <Button size="tall" onClick={() => void queries.refetchQueries({ predicate: (query) => query.state.status === "error" })}>
          <RefreshCw aria-hidden /> {t("Try again")}
        </Button>
      </div>
    );
  return (
    <div role="status" className="flex flex-col gap-2">
      <span className="sr-only">{t("Loading…")}</span>
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-5 w-3/5" />
    </div>
  );
}

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`flex flex-col gap-3 rounded-xl bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10 ${className}`} {...props} />;
}

type Asked = { data?: unknown; error: Error | null };
/** One part of a page: a title with its picture, perhaps a link to the whole screen, and what is in it. */
export function Panel({
  title,
  icon: Icon,
  to,
  link,
  asked,
  empty,
  action,
  className = "",
  children,
}: {
  title: string;
  icon?: LucideIcon;
  to?: string;
  link?: string;
  asked?: Asked;
  /** Said when there is nothing to show. */
  empty?: string | false;
  action?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`flex flex-col gap-3 rounded-xl bg-card p-4 text-sm text-card-foreground ring-1 ring-foreground/10 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 id={id} className="flex items-center gap-2 text-sm font-semibold">
          {Icon && <Icon className="size-4 text-muted-foreground" aria-hidden />}
          {title}
        </h2>
        <div className="flex items-center gap-2">
          {action}
          {to && (
            <Link to={to} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
              {link ?? ours("Open")}
              <ArrowRight className="size-3" aria-hidden />
            </Link>
          )}
        </div>
      </div>
      {asked && !asked.data ? <Loading error={asked.error} /> : empty ? <p className="py-3 text-sm text-muted-foreground">{empty}</p> : children}
    </section>
  );
}

/** A figure that always fits its card: it gets smaller, never cut off. */
export function Fit({ value, max, className = "" }: { value: string; max: number; className?: string }) {
  // A bold digit is some 0.62 of its height wide, so 160% of the width shared among them.
  return (
    <span className="@container block w-full min-w-0">
      <span
        style={{ fontSize: `min(${max}rem, max(0.75rem, 160cqi / ${value.length || 1}))` }}
        className={`block leading-tight [overflow-wrap:anywhere] tabular-nums ${className}`}
      >
        {value}
      </span>
    </span>
  );
}

/** One figure, perhaps with a link to what is behind it. */
export function Stat({
  label,
  value,
  hint,
  tone,
  to,
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "warning" | "success" | "danger" | false;
  to?: string;
}) {
  const edge = tone === "warning" ? "border-warning/40" : tone === "danger" ? "border-destructive/40" : "border-border/80";
  const ink = tone === "danger" ? "text-destructive" : tone === "success" ? "text-success" : "";
  const box = `flex h-full min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 ${edge}`;
  const inside = (
    <>
      <span className="text-xs text-muted-foreground">{label}</span>
      <Fit value={String(value)} max={1.25} className={`font-semibold ${ink}`} />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  return to ? (
    <Link to={to} className={`${box} transition-colors hover:border-primary/50`}>
      {inside}
    </Link>
  ) : (
    <div className={box}>{inside}</div>
  );
}

/** Up to four beside each other, by the width of the panel and not of the screen. */
export function Stats({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="grid gap-3 @min-[284px]:grid-cols-2 @min-[432px]:grid-cols-3 @min-[580px]:grid-cols-4">{children}</div>
    </div>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-flex h-[18px]! min-h-0! w-8 shrink-0 items-center rounded-full transition-colors after:absolute after:-inset-3 disabled:opacity-50 ${on ? "bg-primary" : "bg-input dark:bg-input/80"}`}
    >
      <span
        className={`block size-4 rounded-full transition-transform ${on ? "translate-x-[15px] bg-primary-foreground" : "translate-x-px bg-background dark:bg-foreground"}`}
      />
    </button>
  );
}

/** A button that opens a small list under itself. It closes on a choice, on Escape and on a click elsewhere. */
export function Menu({
  button,
  label,
  className = "w-56",
  look,
  style,
  disabled,
  children,
}: {
  button: ReactNode;
  label?: string;
  className?: string;
  look?: string;
  style?: CSSProperties;
  disabled?: boolean;
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !opener.current || !list.current) return;
    // Above everything else on the page, so no box around the button cuts it off.
    const box = list.current;
    const by = opener.current.getBoundingClientRect();
    box.showPopover();
    const { width, height } = box.getBoundingClientRect();
    const below = innerHeight - by.bottom;
    box.style.top = `${below < height + 12 && by.top > below ? Math.max(8, by.top - height - 4) : by.bottom + 4}px`;
    box.style.left = `${Math.min(Math.max(8, by.left + by.width / 2 > innerWidth / 2 ? by.right - width : by.left), innerWidth - width - 8)}px`;
    const leave = (event: Event) => {
      const inside = event.target instanceof Node && (box.contains(event.target) || opener.current?.contains(event.target));
      if (!inside) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const rows = [...box.querySelectorAll<HTMLElement>("[role=menuitem]:enabled")];
        const now = rows.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        rows.at(event.key === "ArrowDown" ? (now + 1) % rows.length : now < 1 ? -1 : now - 1)?.focus();
      }
      if (event.key !== "Escape") return;
      event.preventDefault(); // or the dialog around it closes too
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener("pointerdown", leave);
    document.addEventListener("scroll", leave, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", leave);
      document.removeEventListener("scroll", leave, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <>
      <button
        ref={opener}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className={look ?? asButton()}
        style={style}
      >
        {button}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          popover="manual"
          className={`fixed inset-auto m-0 max-h-[80dvh] overflow-y-auto rounded-lg border-0 bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 ${className}`}
        >
          {typeof children === "function" ? children(() => setOpen(false)) : children}
        </div>
      )}
    </>
  );
}
export function MenuItem({ danger, className = "", ...props }: ComponentProps<"button"> & { danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-hidden hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 ${danger ? "text-destructive" : ""} ${className}`}
      {...props}
    />
  );
}

export function when(value: string) {
  return new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: zone });
}

/** To the second, for books. */
export const exactly = (value: string) => new Date(value).toLocaleString(locale, { timeZone: zone });
/** As short as it goes, for lists: "23 Dec, 21:39". */
export const dayTime = (value: string) =>
  new Date(value).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone });
export const clock = (value: string) => new Date(value).toLocaleTimeString(locale, { timeStyle: "short", timeZone: zone });
/** How long something is ago, in whole minutes. */
export const minutesAgo = (value: string) => Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
export function ago(value: string) {
  const all = minutesAgo(value);
  return all < 1
    ? ours("just now")
    : all < 60
      ? ours("{minutes} min ago", { minutes: all })
      : all < 2880
        ? ours("{hours} h {minutes} min ago", { hours: Math.floor(all / 60), minutes: all % 60 })
        : shortAgo(value);
}
/** A length of time as short as it goes, for a tile or a kitchen slip. */
export const minutesShort = (m: number) =>
  m < 60
    ? ours("{m}m", { m })
    : m < 1440
      ? ours("{h}h {m}m", { h: Math.floor(m / 60), m: m % 60 })
      : ours("{d} d {h} h", { d: Math.floor(m / 1440), h: Math.floor(m / 60) % 24 });
/** The same for narrow columns, in one unit: "12m ago", "5d ago". */
export function shortAgo(value: string) {
  const all = minutesAgo(value);
  const hours = Math.round(all / 60);
  return all < 1
    ? ours("just now")
    : all < 60
      ? ours("{n}m ago", { n: all })
      : hours < 24
        ? ours("{n}h ago", { n: hours })
        : ours("{n}d ago", { n: Math.round(hours / 24) });
}
/** A day such as 2026-12-23, without any time zone surprises. */
export const dayName = (day: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(locale, options);

const money = new Intl.NumberFormat("en", { style: "currency", currency: "INR" });
/** Paise as the restaurant writes rupees: ₹1,234.50, always with the paise. */
export const rupees = (paise: number) => money.format(paise / 100);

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
        <strong className="block text-lg tabular-nums">{rupees(upi.amount)}</strong>
        {t("Scan with any UPI app")}
        <span className="block text-muted-foreground">{upi.to}</span>
      </p>
      {onPhone && (
        <a href={upi.link} className={asButton("plain", "large")}>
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
    <label className="flex items-start gap-2 py-1 text-sm pointer-coarse:py-2.5">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" {...props} />
      <span>
        {label}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

/** On a phone a row of tabs is longer than the screen: brings the chosen ones inside the box into sight. */
export function useShown<T extends HTMLElement>(chosen: string) {
  const box = useRef<T>(null);
  useEffect(() => {
    for (const tab of box.current?.querySelectorAll("[aria-current]") ?? []) void tab.scrollIntoView({ block: "nearest", inline: "center" }); // void: newer browsers return a promise here
  }, [chosen]);
  return box;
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
  options: { value: T; name: string; count?: number | string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex h-8 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground [scrollbar-width:none]"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="inline-flex h-[calc(100%-1px)] flex-1 shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-all hover:text-foreground max-lg:px-3 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm dark:text-muted-foreground dark:aria-pressed:border-input dark:aria-pressed:bg-input/30 dark:aria-pressed:text-foreground"
        >
          {option.name}
          {option.count !== undefined && <span className="tabular-nums"> {option.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Round choices in a row that may take several lines: the parts of a page, a period. */
export function Pills<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; name: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="rounded-full border border-border px-3.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {option.name}
        </button>
      ))}
    </div>
  );
}

/** The parts of a page: side by side on a wide screen, on a phone one button that opens the list from below. */
export function Parts<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "max-lg:w-full",
}: {
  label: string;
  value: T;
  options: { value: T; name: string; count?: number | string }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const now = options.find((option) => option.value === value);
  return (
    <div className={className}>
      <div className="hidden lg:block">
        <Segments {...{ label, value, options, onChange }} />
      </div>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 text-left shadow-sm active:bg-secondary lg:hidden"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
          <span className="block truncate text-sm font-semibold">{now?.name}</span>
        </span>
        {now?.count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{now.count}</span>}
        <ChevronDown aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <Sheet title={label} side="bottom" onClose={() => setOpen(false)}>
          <h2 className="px-4 pt-4 pb-2 text-base font-medium">{label}</h2>
          <div role="listbox" aria-label={label} className="flex flex-col overflow-y-auto px-2 pb-4">
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={option.value === value}
                onClick={() => (onChange(option.value), setOpen(false))}
                className="group flex min-h-12 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium active:bg-secondary aria-selected:bg-accent aria-selected:font-semibold aria-selected:text-accent-foreground"
              >
                <span className="min-w-0 flex-1">{option.name}</span>
                {option.count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{option.count}</span>}
                <CheckIcon aria-hidden className="invisible size-4 text-primary group-aria-selected:visible" />
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** The parts of a page, as round buttons with a line around them. */
export function Tabs<T extends string>({
  label,
  value,
  options,
  onChange,
  small,
}: {
  label: string;
  value: T;
  options: { value: T; name: string; count?: number }[];
  onChange: (value: T) => void;
  small?: boolean;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
          className={`rounded-full border border-border text-muted-foreground transition-colors hover:bg-secondary aria-selected:border-primary aria-selected:bg-primary aria-selected:text-primary-foreground ${small ? "px-3.5 py-1 text-xs" : "px-3.5 py-1.5 text-sm"}`}
        >
          {option.name}{" "}
          {Boolean(option.count) && (
            <span
              className={`ms-2 rounded-full px-1.5 text-xs font-medium ${option.value === value ? "bg-primary-foreground/20" : "bg-warning/20 text-warning"}`}
            >
              {option.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

const TONES = {
  good: "border-transparent bg-success/10 text-success",
  bad: "border-transparent bg-destructive/10 text-destructive dark:bg-destructive/20",
  warn: "border-transparent bg-warning/10 text-warning",
  edge: "border-warning text-warning",
  accent: "border-transparent bg-primary text-primary-foreground",
  quiet: "border-border text-foreground",
  plain: "border-transparent bg-secondary text-secondary-foreground",
};
export type Tone = keyof typeof TONES;
export function Mark({ tone = "plain", light, children }: { tone?: Tone; light?: boolean; children: ReactNode }) {
  return (
    <span
      className={`inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 rounded-full border px-2 text-xs whitespace-nowrap [&>svg]:size-3 ${light ? "font-normal" : "font-medium"} ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/** The mark Indian menus use: a dot in a square, green for veg, red for non-veg and yellow for egg. */
const FOOD = {
  veg: ["Veg", "border-success", "bg-success"],
  egg: ["Egg", "border-warning", "bg-warning"],
  non_veg: ["Non-veg", "border-destructive", "bg-destructive"],
} as const;
export function FoodMark({ type, className = "" }: { type: FoodType; className?: string }) {
  const [name, edge, dot] = FOOD[type];
  return (
    <span
      role="img"
      aria-label={t(name)}
      title={t(name)}
      className={`inline-flex size-5 shrink-0 items-center justify-center rounded border-2 bg-card ${edge} ${className}`}
    >
      <span className={`size-2 rounded-full ${dot}`} />
    </span>
  );
}

/** Rows of figures. Columns listed in `right` hold numbers. On a phone the table scrolls sideways inside its own box. */
export function Rows({
  head,
  rows,
  right = [],
  narrow,
  empty = ours("Nothing here yet."),
  foot,
  onRow,
  bare,
}: {
  head: ReactNode[];
  rows: ReactNode[][];
  right?: number[];
  /** A column that leaves its room to the others. */
  narrow?: number;
  empty?: string;
  foot?: ReactNode[];
  /** A tap anywhere on a row. Something in the row must do the same for the keyboard. */
  onRow?: (index: number) => void;
  /** Stands in a card already. */
  bare?: boolean;
}) {
  const box = bare ? "" : "rounded-xl bg-card ring-1 ring-foreground/10";
  if (!rows.length) return <p className={`px-4 py-10 text-center text-sm text-muted-foreground ${box}`}>{empty}</p>;
  const cell = (index: number) => `p-2 align-middle whitespace-nowrap ${right.includes(index) ? "text-end tabular-nums" : "text-start"}`;
  const line = (values: ReactNode[]) =>
    values.map((value, i) => (
      <td key={i} className={cell(i)}>
        {value}
      </td>
    ));
  return (
    <div className={`overflow-x-auto print:overflow-visible ${box}`}>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border">
            {head.map((name, i) => (
              <th key={i} scope="col" className={`${cell(i)} h-10 font-medium ${i === narrow ? "w-px" : ""}`}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={i}
              className={`border-b border-border transition-colors last:border-0 ${onRow ? "cursor-pointer hover:bg-secondary/40" : "hover:bg-muted/50"}`}
              onClick={onRow && (({ target }) => (target as Element).closest("a, button") || onRow(i))}
            >
              {line(row)}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="border-t border-border bg-muted/50 font-medium">{line(foot)}</tr>
          </tfoot>
        )}
      </table>
    </div>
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
              <dt className="text-muted-foreground">{part[0]}</dt>
              <dd className="text-end tabular-nums">{part[1]}</dd>
            </div>
          ),
      )}
      {total && (
        <div className="mt-1 flex justify-between gap-6 border-t border-border pt-2 text-base font-semibold">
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
    <section aria-labelledby={id} className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {side}
      </div>
      {children}
    </section>
  );
}

export const METHODS: Record<Method, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  bank: "Bank transfer",
  wallet: "Wallet",
  other: "Other",
  online: "Online",
  points: "Points",
  gift: "Gift card",
  credit: "Store credit",
  deposit: "Deposit",
};
/** What a cashier records by hand. The first three are the usual ones and always show. */
export const BY_HAND = ["cash", "upi", "card", "bank", "wallet", "other"] as const;

/** Opens a PDF from the server in a new tab, where the browser prints it. */
export function PdfLink({ path, children, download }: { path: string; children: ReactNode; download?: boolean }) {
  return (
    <a href={`${api}${path}${download ? "?download=true" : ""}`} target={download ? undefined : "_blank"} rel="noreferrer" className={asButton()}>
      {children}
    </a>
  );
}

export const post = <T,>(path: string, body?: unknown) => call<T>("POST", path, body);

export function Saved({ label, busy, done }: { label: string; busy: boolean; done: boolean }) {
  return (
    <div className="flex items-center gap-4">
      <Button kind="main" type="submit" disabled={busy}>
        {label}
      </Button>
      <p role="status" className="text-success">
        {done && ours("Saved")}
      </p>
    </div>
  );
}
