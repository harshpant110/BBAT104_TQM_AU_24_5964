import { CircleCheck, OctagonX, X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ApiError } from "./api";
import { t } from "./words";

type Toast = { id: number; text: string; bad: boolean };
const STAYS = 4000;
let toasts: Toast[] = [];
let last = 0;
const watchers = new Set<() => void>();
const set = (next: Toast[]) => {
  toasts = next;
  watchers.forEach((watch) => watch());
};
const drop = (id: number) => set(toasts.filter((toast) => toast.id !== id));

/** A short line on top of the page that goes away by itself: that something worked, or why it did not. */
export function say(text: string, bad = false) {
  const id = ++last;
  set([...toasts.filter((toast) => toast.text !== text).slice(-2), { id, text, bad }]); // a double click says it once
  setTimeout(drop, STAYS, id);
}
export const sayWhy = (error: ApiError) => say(Object.values(error.fields).find(Boolean) ?? error.message, true);

export function Toasts() {
  const shown = useSyncExternalStore(
    (watch) => (watchers.add(watch), () => watchers.delete(watch)),
    () => toasts,
  );
  const box = useRef<HTMLDivElement>(null);
  // A dialog covers the page, and only what opens after it is above it.
  useEffect(() => {
    if (box.current?.matches(":popover-open")) box.current.hidePopover();
    if (shown.length) box.current?.showPopover();
  }, [shown]);
  return (
    <div
      ref={box}
      popover="manual"
      role="status"
      className="fixed inset-x-0 top-4 bottom-auto m-auto w-[356px] max-w-[calc(100%-2rem)] flex-col gap-3 overflow-visible border-0 bg-transparent p-0 open:flex"
    >
      {shown.map((toast) => (
        <div
          key={toast.id}
          className="relative flex items-center gap-1.5 rounded-lg border border-border bg-popover p-4 text-[13px] font-medium text-popover-foreground shadow-lg"
        >
          {toast.bad ? <OctagonX aria-hidden className="size-4 shrink-0" /> : <CircleCheck aria-hidden className="size-4 shrink-0" />}
          <span>{toast.text}</span>
          <button
            type="button"
            aria-label={t("Close")}
            onClick={() => drop(toast.id)}
            className="absolute -top-2 -left-2 grid size-5 min-h-0! place-items-center rounded-full border border-border bg-popover hover:bg-muted"
          >
            <X aria-hidden className="size-3" />
          </button>
        </div>
      ))}
    </div>
  );
}
