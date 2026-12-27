import { useLive } from "./live";
import { rupees } from "./ui";
import { locale, t } from "./words";

/* Guests the restaurant knows, wherever an order or a bill needs one. */

export type Customer = { id: number; name: string; phone: string; email: string; points: number; credit: number; is_active: boolean; has_account: boolean };

export const pointsText = (points: number) => t(points === 1 ? "{points} point" : "{points} points", { points: points.toLocaleString(locale) });
const holds = (one: Customer) =>
  [one.phone || one.email, one.points > 0 && pointsText(one.points), one.credit > 0 && t("{credit} credit", { credit: rupees(one.credit) })]
    .filter(Boolean)
    .join(", ");

/** Known guests who fit what is typed, from the third letter or digit on. */
export function Matches({ text, onPick, empty }: { text: string; onPick: (customer: Customer) => void; empty?: boolean }) {
  const typed = text.trim();
  const { data } = useLive<{ customers: Customer[] }>(`customers/find?${new URLSearchParams({ text: typed })}`, { on: typed.length >= 3, keep: true });
  if (typed.length < 3 || !data) return null;
  if (!data.customers.length) return empty ? <p className="text-muted-foreground">{t("Nobody we know.")}</p> : null;
  return (
    <ul aria-label={t("Known guests")} className="divide-y divide-border rounded-md border border-border">
      {data.customers.slice(0, 5).map((one) => (
        <li key={one.id}>
          <button type="button" className="w-full px-3 py-2 text-left hover:bg-secondary" onClick={() => onPick(one)}>
            <span className="font-medium">{one.name}</span>
            <span className="block text-xs text-muted-foreground">{holds(one)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
