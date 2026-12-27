import { Check, ChevronsUpDown } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "./words";

/** `hint` is grey text behind the name and is searched as well; `aside` stands at the far end, in red with `warn`. */
export type Found = { value: string; name: string; hint?: string; aside?: string; warn?: boolean; group?: string };

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** One choice out of many: a click shows them all, typing leaves those that have every word in them. */
export function Finder({
  label,
  id,
  value,
  options,
  onChange,
  empty = t("Search…"),
  none = t("Nothing matches"),
  wrong,
  off,
  className = "",
}: {
  /** Spoken by screen readers. Not needed when a <label> points to `id`. */
  label?: string;
  id?: string;
  value: string;
  options: Found[];
  onChange: (value: string) => void;
  empty?: string;
  none?: string;
  wrong?: boolean;
  off?: boolean;
  className?: string;
}) {
  const [text, setText] = useState<string | null>(null); // null: not being typed in
  const [at, setAt] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const chosen = options.find((one) => one.value === value);
  const words = plain(text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const shown = options.filter((one) => words.every((word) => plain(`${one.name} ${one.hint ?? ""}`).includes(word)));
  const open = text !== null && !off;
  const here = Math.min(at, shown.length - 1);

  useEffect(() => {
    if (!open || !input.current || !list.current) return;
    const box = list.current;
    const field = input.current;
    box.showPopover(); // above everything, so no table or dialog cuts it off
    const place = () => {
      const by = field.getBoundingClientRect();
      const below = innerHeight - by.bottom - 12;
      const up = below < 200 && by.top > below;
      box.style.width = `${Math.max(by.width, 224)}px`;
      box.style.maxHeight = `${Math.min(288, up ? by.top - 12 : below)}px`;
      box.style.left = `${Math.max(8, Math.min(by.left, innerWidth - box.offsetWidth - 8))}px`;
      box.style.bottom = up ? `${innerHeight - by.top + 4}px` : "";
      box.style.top = up ? "" : `${by.bottom + 4}px`;
    };
    place();
    // A phone moves the page when its keyboard opens: the list goes along with its field.
    const moved = (event: Event) => event.target !== box && place();
    const away = (event: Event) => event.target instanceof Node && !box.contains(event.target) && event.target !== field && setText(null);
    document.addEventListener("scroll", moved, true);
    addEventListener("resize", place);
    document.addEventListener("pointerdown", away);
    return () => {
      document.removeEventListener("scroll", moved, true);
      removeEventListener("resize", place);
      document.removeEventListener("pointerdown", away);
    };
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-at="${here}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, here]);

  const start = () => {
    if (open) return;
    setText("");
    setAt(
      Math.max(
        0,
        options.findIndex((one) => one.value === value),
      ),
    );
  };
  const pick = (one: Found | undefined) => {
    setText(null);
    if (one && one.value !== value) onChange(one.value);
  };
  return (
    <span className={`relative block w-full ${className}`}>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown.length ? `${listId}-${here}` : undefined}
        aria-invalid={wrong || undefined}
        disabled={off}
        autoComplete="off"
        spellCheck={false}
        className="control h-9! truncate pr-8! text-sm not-dark:bg-background any-pointer-coarse:text-base"
        placeholder={text === null ? empty : (chosen?.name ?? empty)}
        value={text ?? chosen?.name ?? ""}
        onClick={start}
        onChange={(event) => (setText(event.target.value.slice(open ? 0 : (chosen?.name.length ?? 0))), setAt(0))}
        onBlur={() => setText(null)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) start();
            else setAt((here + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(shown.length, 1));
          } else if (open && event.key === "Enter") {
            event.preventDefault();
            pick(shown[here]);
          } else if (open && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setText(null);
          }
        }}
      />
      <ChevronsUpDown aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground" />
      {open && (
        <ul
          ref={list}
          id={listId}
          popover="manual"
          role="listbox"
          aria-label={label ?? empty}
          className="fixed inset-auto m-0 overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg"
        >
          {shown.map((one, i) => (
            <li key={one.value} role="presentation">
              {one.group && one.group !== shown[i - 1]?.group && (
                <p className="px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{one.group}</p>
              )}
              {/* The mouse must not take the focus, or the list is gone before the click. */}
              <div
                id={`${listId}-${i}`}
                data-at={i}
                role="option"
                aria-selected={one.value === value}
                className={`flex cursor-pointer items-center gap-2 rounded-md p-2 ${i === here ? "bg-muted" : ""}`}
                onPointerDown={(event) => event.preventDefault()}
                onPointerMove={() => i !== here && setAt(i)}
                onClick={() => pick(one)}
              >
                <Check aria-hidden className={`size-4 shrink-0 ${one.value === value ? "" : "invisible"}`} />
                <span className="min-w-0 flex-1 truncate">
                  {one.name}
                  {one.hint && <span className="ml-1.5 text-xs text-muted-foreground">{one.hint}</span>}
                </span>
                {one.aside && <span className={`shrink-0 text-xs tabular-nums ${one.warn ? "text-destructive" : "text-muted-foreground"}`}>{one.aside}</span>}
              </div>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-2 text-muted-foreground">{none}</li>}
        </ul>
      )}
    </span>
  );
}
