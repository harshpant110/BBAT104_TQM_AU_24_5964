import type { GuestAllergens } from "@nodedr-restaurant/types";
import type { Translate } from "@/lib/i18n/context";

type Allergen = GuestAllergens["contains"][number];

const is = (a: Allergen, code: RegExp) => code.test(a.code ?? "") || code.test(a.name);

/**
 * Who a declared allergen can affect, in the words that fit it: milk also matters with lactose intolerance and gluten
 * with coeliac disease; every other one is named as itself, whatever the restaurant's own catalog calls it.
 */
export function allergenConcerns(allergens: Allergen[], t: Translate, localeTag: string): string {
  const concerns: string[] = [];
  const rest: string[] = [];
  for (const a of allergens) {
    if (is(a, /^(milk|dairy|lactose)\b/i)) concerns.push(t("milk allergies"), t("lactose intolerance"));
    else if (is(a, /\bgluten\b/i)) concerns.push(t("gluten intolerance"), t("coeliac disease"));
    else rest.push(a.name.toLocaleLowerCase(localeTag));
  }
  const join = (parts: string[], type: "conjunction" | "disjunction") =>
    new Intl.ListFormat(localeTag, { type }).format(parts);
  if (rest.length) concerns.push(t("allergies to {allergens}", { allergens: join(rest, "conjunction") }));
  return t("May affect customers with {conditions}.", { conditions: join([...new Set(concerns)], "disjunction") });
}
