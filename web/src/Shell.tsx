import { useMutation } from "@tanstack/react-query";
import {
  Bell,
  CheckCheck,
  ChevronDown,
  KeyRound,
  Languages,
  Menu as Lines,
  LogOut,
  Moon,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldAlert,
  Sun,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { type ApiError, call, type Session } from "./api";
import { forgetPack } from "./kept";
import { LANGUAGES } from "./language";
import { useAct, useAlerts, useLive, useUnread } from "./live";
import { may, movedTo, NAV, type NavItem, placeIn } from "./nav";
import { usePrinters } from "./printing";
import { Appearance, ChangePassword, DeleteAccount, EmergencyAccess, Profile } from "./screens/Mine";
import { setSession, useMe, useSession } from "./session";
import { isSoundOn, ring, switchSound } from "./sound";
import { useTheme } from "./theme";
import { sayWhy } from "./toast";
import { Button, Menu, MenuItem, post, Sheet } from "./ui";
import { language, many, said, t } from "./words";

/** The parts of the menu that say so when something waits in them. */
const DOTS = ["/orders", "/reservations", "/tables", "/inventory", "/settings"];
/** What the person's menu shows, and where something waits for them. */
function useNav() {
  const me = useMe();
  const alerts = useAlerts();
  const items = NAV.filter((item) => may(me, item.needs));
  const waits = new Set(alerts.map((alert) => placeIn(movedTo(alert.to), items)?.to).filter((to) => to && DOTS.includes(to)));
  return { items, waits };
}

export function Shell({ children }: { children: ReactNode }) {
  const me = useMe();
  const { restaurant } = useSession().data!;
  const { items, waits } = useNav();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(() => localStorage.getItem("menu") === "open"); // icons only until somebody opens it, on this device
  const [drawer, setDrawer] = useState(false); // on a phone
  const [drawerPath, setDrawerPath] = useState(pathname);
  const main = useRef<HTMLElement>(null);
  const here = placeIn(pathname, items);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    setDrawer(false);
  }
  const page = here?.name ?? t("My account");
  useEffect(() => {
    document.title = `${said(me.role_name)} | ${page}`;
  }, [me.role_name, page]);
  useEffect(() => {
    main.current?.scrollTo(0, 0); // braces: newer browsers return a promise here, and React would take it for a clean-up
  }, [pathname]);
  const toggle = () => {
    localStorage.setItem("menu", open ? "folded" : "open");
    setOpen(!open);
  };
  const round = "flex items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary";
  return (
    <div className="flex h-dvh flex-col bg-background print:block print:h-auto">
      <EmergencyStrip />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
      >
        {t("Skip to content")}
      </a>
      <div className="flex min-h-0 flex-1 print:block">
        <aside
          aria-label={t("Main navigation")}
          className={`hidden shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200 lg:flex print:hidden ${open ? "w-64" : "w-[4.5rem]"}`}
          id="menu"
        >
          <div className={`flex h-16 shrink-0 items-center gap-2 ${open ? "px-5" : "justify-center px-2"}`}>
            <Brand open={open} />
          </div>
          <div className="flex-1 overflow-y-auto py-2">
            <NavList items={items} here={here} waits={waits} open={open} />
          </div>
          <Credit open={open} />
        </aside>
        {drawer && (
          <Sheet title={t("Navigation")} side="left" onClose={() => setDrawer(false)} className="w-72 bg-sidebar">
            <div className="flex h-16 shrink-0 items-center gap-2 px-5">
              <Brand open />
            </div>
            <div className="flex-1 overflow-y-auto py-2">
              <NavList items={items} here={here} waits={waits} open onGo={() => setDrawer(false)} />
            </div>
            <Credit open />
          </Sheet>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 low:h-12 shrink-0 items-center justify-between border-b border-border bg-background/80 px-4 backdrop-blur sm:px-6 print:hidden">
            <button type="button" onClick={() => setDrawer(true)} aria-label={t("Open navigation")} className={`${round} size-9 lg:hidden`}>
              <Lines className="size-5" />
            </button>
            <div className="hidden min-w-0 items-center gap-2 lg:flex">
              <button
                type="button"
                onClick={toggle}
                aria-controls="menu"
                aria-expanded={open}
                aria-label={open ? t("Collapse navigation") : t("Expand navigation")}
                className={`${round} size-10`}
              >
                {open ? <PanelLeftClose className="size-5" /> : <PanelLeftOpen className="size-5" />}
              </button>
              <span className="truncate text-sm font-semibold">{restaurant}</span>
            </div>
            <div className="flex items-center gap-1">
              <LanguageMenu />
              <NotesBell look={`${round} relative size-9`} />
              <UserMenu look={`${round} size-9`} />
            </div>
          </header>
          <main
            id="main"
            ref={main}
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto p-4 pb-24 low:pt-3! low:pb-16! outline-none sm:p-6 sm:pb-24 lg:pb-6 print:overflow-visible print:p-0"
          >
            <LostPaper />
            {children}
          </main>
        </div>
      </div>
      <ThumbNav here={here} waits={waits} onMore={() => setDrawer(true)} />
    </div>
  );
}

/** A printer that does not print. When its connection broke halfway only somebody who stands there can tell, and it is never printed twice by itself. */
function LostPaper() {
  const me = useMe();
  const { printers = [], unsure: jobs = [] } = usePrinters(may(me, "take_payments work_kitchen")).data ?? {};
  const settle = useAct(({ id, again }: { id: number; again: boolean }) => post(`print-jobs/${id}/settle`, { again }));
  const stuck = printers.filter((printer) => printer.is_on && printer.fault);
  if (stuck.length) {
    return (
      <p role="status" className="mb-4 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm print:hidden">
        {stuck.map((printer) => t("Printer {name}: {fault}", { name: printer.name, fault: said(printer.fault) })).join(" ")}
      </p>
    );
  }
  return jobs.map((job) => (
    <div
      key={job.id}
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-sm print:hidden"
    >
      <span>{t("Did {title} come out of {printer}? The connection broke while it was printing.", { title: said(job.title), printer: job.printer })}</span>
      <span className="flex gap-2">
        <Button size="small" disabled={settle.isPending} onClick={() => settle.mutate({ id: job.id, again: false }, { onError: sayWhy })}>
          {t("Yes, it is here")}
        </Button>
        {job.can_repeat && (
          <Button size="small" kind="main" disabled={settle.isPending} onClick={() => settle.mutate({ id: job.id, again: true }, { onError: sayWhy })}>
            {t("Print it again")}
          </Button>
        )}
      </span>
    </div>
  ));
}

function Brand({ open }: { open: boolean }) {
  const { restaurant, logo } = useSession().data!;
  const own = open && logo;
  return (
    <>
      <img src={own || `${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-8 shrink-0 rounded-lg object-contain" />
      {open && <span className="truncate text-sm font-semibold tracking-tight">{restaurant}</span>}
    </>
  );
}

function Credit({ open }: { open: boolean }) {
  return (
    <div className={`border-t border-border py-3 text-foreground/70 ${open ? "px-4 text-xs leading-tight" : "px-1 text-center text-[10px] leading-tight"}`}>
      <span className="block font-semibold text-foreground/90">RestroFlow</span>
      {open && t("by {name}", { name: "Harsh Pant" })}
    </div>
  );
}

function Dot() {
  return (
    <span role="status" aria-label={t("Needs attention")} className="relative ml-auto flex size-2.5 shrink-0">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber opacity-75" />
      <span className="relative inline-flex size-2.5 rounded-full bg-amber shadow-[0_0_8px_2px_rgba(245,158,11,0.7)]" />
    </span>
  );
}

function NavList({ items, here, waits, open, onGo }: { items: NavItem[]; here?: NavItem; waits: Set<string | undefined>; open: boolean; onGo?: () => void }) {
  return (
    <nav className={`flex flex-col gap-1 ${open ? "px-3" : "px-2"}`}>
      {items.map((item) => {
        const on = item === here;
        return (
          <Link
            key={item.to}
            to={item.to}
            onClick={onGo}
            title={open ? undefined : item.name}
            aria-label={open ? undefined : item.name}
            aria-current={on ? "page" : undefined}
            className={`flex items-center gap-3 rounded-xl py-2 text-sm transition-colors ${open ? "px-3" : "justify-center px-0"} ${on ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground" : "font-medium text-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"}`}
          >
            <item.icon className="size-[18px] shrink-0" />
            {open && item.name}
            {waits.has(item.to) && !on && <Dot />}
          </Link>
        );
      })}
    </nav>
  );
}

/* The screens people change between all shift long, most wanted first. */
const FOR_THUMBS = ["/workspace", "/pos", "/orders", "/tables", "/kds", "/dashboard"];

/** Along the bottom of a phone. */
function ThumbNav({ here, waits, onMore }: { here?: NavItem; waits: Set<string | undefined>; onMore: () => void }) {
  const { items } = useNav();
  const first = FOR_THUMBS.map((to) => items.find((item) => item.to === to))
    .filter((item) => item !== undefined)
    .slice(0, 4);
  const look =
    "relative flex h-16 flex-1 flex-col items-center justify-center gap-0.5 low:h-11 low:flex-row low:gap-2 text-[11px] font-medium text-muted-foreground transition-colors";
  return (
    <nav
      aria-label={t("Primary")}
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden print:hidden"
    >
      {first.map((item) => (
        <NavLink key={item.to} to={item.to} className={`${look} aria-[current=page]:font-semibold aria-[current=page]:text-primary`}>
          <item.icon className="size-5" strokeWidth={item === here ? 2.5 : 2} />
          <span className="max-w-full truncate px-1">{item.name}</span>
          {waits.has(item.to) && item !== here && (
            <span className="absolute top-2 left-1/2 ml-2 size-2.5 rounded-full bg-amber shadow-[0_0_8px_2px_rgba(245,158,11,0.7)]" />
          )}
        </NavLink>
      ))}
      <button type="button" onClick={onMore} className={look}>
        <MoreHorizontal className="size-5" />
        <span>{t("More")}</span>
      </button>
    </nav>
  );
}

function LanguageMenu() {
  const me = useMe();
  const save = useMutation<Session, ApiError, string>({
    mutationFn: (next) => call("PUT", "me", { full_name: me.full_name, phone: me.phone, email: me.email, language: next }),
    onSuccess: setSession,
  });
  return <LanguagePicker value={me.language || language} disabled={save.isPending} onPick={(next) => save.mutate(next)} />;
}

export function LanguagePicker({ value, disabled, onPick }: { value: string; disabled?: boolean; onPick: (next: string) => void }) {
  return (
    <label className="relative flex h-8 items-center gap-1.5 rounded-lg border border-input px-2 text-xs hover:bg-muted dark:bg-input/30">
      <Languages className="size-3.5 shrink-0" />
      <span className="sr-only">{language === "en" ? "Language" : `${t("Language")}, Language`}</span>
      <span aria-hidden className="uppercase">
        {language}
      </span>
      <ChevronDown aria-hidden className="size-3.5 opacity-60" />
      <select value={value} disabled={disabled} onChange={(event) => onPick(event.target.value)} className="absolute inset-0 size-full opacity-0">
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

type Told = { key: string; kind: string; text: string; to: string; at: string; is_read: boolean };
const TITLES: Record<string, string> = {
  ready: t("Order ready"),
  call: t("Guest needs assistance"),
  guest: t("New online order"),
  booking: t("Reservation"),
  question: t("Message about an order"),
  planned: t("Scheduled order is due"),
  bill: t("Bill requested"),
  approval: t("Approval needed"),
  decided: t("Your request was answered"),
  till: t("Payment needs a look"),
  stock: t("Low stock"),
  printer: t("Printer"),
  machine: t("Equipment"),
  unusual: t("Worth a look"),
};

export function ago(at: string) {
  const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{minutes}m ago", { minutes });
  const hours = Math.round(minutes / 60);
  return hours < 24 ? t("{hours}h ago", { hours }) : t("{days}d ago", { days: Math.round(hours / 24) });
}

/** What the person was told in the last two weeks. */
function NotesBell({ look }: { look: string }) {
  const unread = useUnread();
  const go = useNavigate();
  const [quiet, setQuiet] = useState(!isSoundOn());
  // Counting writes the new ones down, so the list is asked for again when the count has changed.
  const { data } = useLive<{ notes: Told[] }>(`notes?unread=${unread}`, { keep: true });
  const mark = useAct((body: { keys?: string[] }) => post("notes/read", body));
  const small = "flex size-7 min-h-0! items-center pointer-coarse:size-10 justify-center rounded-md text-muted-foreground hover:bg-secondary";
  return (
    <Menu
      look={look}
      className="w-80 sm:w-96 max-sm:-right-24"
      label={unread ? t("Notifications, {unread} unread", { unread }) : t("Notifications")}
      button={
        <span className="relative">
          <Bell className="size-[18px]" />
          {unread > 0 && (
            <span className="absolute -top-2.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-medium text-primary-foreground">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </span>
      }
    >
      {(close) => (
        <>
          <div className="flex items-center justify-between gap-2 px-1.5 py-1">
            <span className="text-xs font-medium text-muted-foreground">{t("Notifications")}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                className={small}
                aria-pressed={quiet}
                aria-label={quiet ? t("Unmute notification sound on this device") : t("Mute notification sound on this device")}
                onClick={() => {
                  switchSound(quiet);
                  setQuiet(!quiet);
                  ring();
                }}
              >
                {quiet ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
              </button>
              {unread > 0 && (
                <button type="button" className={small} aria-label={t("Mark all notifications read")} onClick={() => mark.mutate({})}>
                  <CheckCheck className="size-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="-mx-1 my-1 h-px bg-border" />
          {!data?.notes.length ? (
            <div className="flex flex-col items-center gap-1 px-3 py-8 text-center">
              <p className="text-sm font-medium">{t("No notifications yet")}</p>
              <p className="text-xs text-muted-foreground">{t("New orders and ready tickets will show up here.")}</p>
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              {data.notes.map((note) => (
                <MenuItem
                  key={note.key}
                  className="min-h-11 flex-col items-start! gap-0.5! px-2! py-2!"
                  onClick={() => {
                    if (!note.is_read) mark.mutate({ keys: [note.key] });
                    close();
                    void go(movedTo(note.to));
                  }}
                >
                  <span className="flex w-full items-center gap-2">
                    {!note.is_read && <span className="size-1.5 shrink-0 rounded-full bg-primary" role="img" aria-label={t("Unread")} />}
                    <span className="truncate text-sm font-medium text-foreground">{TITLES[note.kind] ?? t("Notification")}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{ago(note.at)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">{said(note.text)}</span>
                </MenuItem>
              ))}
            </div>
          )}
        </>
      )}
    </Menu>
  );
}

const initials = (name: string) =>
  name
    .split(" ")
    .map((part) => part[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();

function UserMenu({ look }: { look: string }) {
  const me = useMe();
  const theme = useTheme(me);
  const [shown, setShown] = useState<"" | "profile" | "look" | "password" | "emergency" | "delete">("");
  const signOut = useMutation({ mutationFn: () => call<Session>("POST", "sign-out"), onSuccess: (session) => (forgetPack(), setSession(session)) });
  const hide = () => setShown("");
  return (
    <div className="flex items-center gap-2">
      <button type="button" onClick={() => theme.setMode(theme.mode === "dark" ? "light" : "dark")} aria-label={t("Toggle theme")} className={look}>
        {theme.mode === "dark" ? <Moon className="size-[18px]" /> : <Sun className="size-[18px]" />}
      </button>
      <Menu
        look="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary"
        label={me.full_name}
        button={
          <>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
              {initials(me.full_name)}
            </span>
            <span className="hidden text-sm font-medium sm:block">{me.full_name}</span>
          </>
        }
      >
        {(close) => {
          const show = (what: typeof shown) => () => (close(), setShown(what));
          return (
            <>
              <div className="px-1.5 py-1">
                <p className="text-sm font-medium">{me.full_name}</p>
                <p className="text-xs text-muted-foreground">{said(me.role_name)}</p>
              </div>
              <div className="-mx-1 my-1 h-px bg-border" />
              <MenuItem onClick={show("profile")}>
                <UserRound /> {t("My profile")}
              </MenuItem>
              <MenuItem onClick={show("look")}>
                <Palette /> {t("Appearance")}
              </MenuItem>
              <MenuItem onClick={show("password")}>
                <KeyRound /> {t("Change password")}
              </MenuItem>
              {me.permissions.includes("edit_roles") && !me.emergency && (
                <MenuItem onClick={show("emergency")}>
                  <ShieldAlert /> {t("Emergency access")}
                </MenuItem>
              )}
              <MenuItem onClick={() => signOut.mutate()} disabled={signOut.isPending}>
                <LogOut /> {t("Sign out")}
              </MenuItem>
              <MenuItem danger onClick={show("delete")}>
                <Trash2 /> {t("Delete my account")}
              </MenuItem>
            </>
          );
        }}
      </Menu>
      {shown === "profile" && <Profile onClose={hide} />}
      {shown === "look" && <Appearance onClose={hide} />}
      {shown === "password" && <ChangePassword onClose={hide} />}
      {shown === "emergency" && <EmergencyAccess onClose={hide} />}
      {shown === "delete" && <DeleteAccount onClose={hide} />}
    </div>
  );
}

/** On every page while the Owner has borrowed permissions. */
function EmergencyStrip() {
  const { emergency } = useMe();
  const learn = () => call<Session>("GET", "session", undefined, true).then(setSession);
  const end = useAct(() => post("emergency/end"), learn);
  const [, draw] = useState(0);
  useEffect(() => {
    if (!emergency) return;
    const left = new Date(emergency).getTime() - Date.now();
    const over = setTimeout(learn, Math.max(0, left) + 1000);
    const tick = setInterval(() => draw((n) => n + 1), 15_000);
    return () => (clearTimeout(over), clearInterval(tick));
  }, [emergency]);
  if (!emergency) return null;
  const minutes = Math.max(0, Math.ceil((new Date(emergency).getTime() - Date.now()) / 60_000));
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber/40 bg-amber/15 px-4 py-2 text-sm">
      <ShieldAlert className="size-4 shrink-0" />
      <span className="flex-1">
        {many(
          minutes,
          "Emergency access is on for {n} more minute. Everything you do is recorded.",
          "Emergency access is on for {n} more minutes. Everything you do is recorded.",
        )}
      </span>
      <Button size="small" disabled={end.isPending} onClick={() => end.mutate()}>
        {t("End emergency access")}
      </Button>
    </div>
  );
}
