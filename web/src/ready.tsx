import { type ComponentProps, useRef } from "react";
import { Field } from "./ui";
import { said, t } from "./words";

/* What people type again and again, ready to tap. */

const tap = "min-h-9 rounded-md border border-line px-3 text-base hover:bg-raised";

/** Buttons that fill the field above them. They change what is typed, they send nothing. */
export function Usual({ options, onPick }: { options: { name: string; value: string }[]; onPick: (value: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button key={option.value} type="button" className={tap} onClick={() => onPick(option.value)}>
          {option.name}
        </button>
      ))}
    </div>
  );
}

/** Why, with the usual answers. `forGuests` are kept in English: the guest's page says them in the guest's language. */
export function Reason({ usual = [], forGuests = [], label = t("Reason"), ...props }: Partial<ComponentProps<typeof Field>> & { usual?: string[]; forGuests?: readonly string[] }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-2">
      <Field label={label} name="reason" maxLength={300} autoComplete="off" ref={field} {...props} />
      <Usual options={[...usual.map((value) => ({ name: value, value })), ...forGuests.map((value) => ({ name: said(value), value }))]} onPick={(value) => (field.current!.value = value)} />
    </div>
  );
}

/** Answers for guests, in the words of scripts/guest-texts.json. */
export const NOT_THIS_ORDER = ["We are out of one of these dishes.", "The kitchen is very busy right now.", "The kitchen is closing."] as const;
export const NOT_THIS_BOOKING = ["We are full at that time.", "We are closed on that day.", "This is a double booking."] as const;
