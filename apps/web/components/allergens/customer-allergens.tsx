"use client";

import { guestAllergens, type AllergenSummary } from "@nodedr-restaurant/types";
import { allergenConcerns } from "@/lib/guest-allergens";
import { useI18n } from "@/lib/i18n/context";
import { LOCALE_TAGS } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";

/**
 * The allergens recorded for a dish, for guests. Nothing is drawn when none are declared, and equally nothing when the
 * information is missing: this never tells a guest that a dish is free of something. Staff use AllergenSummary.
 */
export function CustomerAllergens({ information, className }: { information?: AllergenSummary; className?: string }) {
  const { t, locale } = useI18n();
  const { contains, mayContain } = guestAllergens(information);
  if (contains.length + mayContain.length === 0) return null;
  const names = (list: typeof contains) => list.map((a) => a.name).join(", ");
  return (
    <span className={cn("block text-start text-sm leading-snug", className)} data-testid="customer-allergens">
      {contains.length > 0 && <span className="block"><span className="font-medium">{t("Contains")}:</span> {names(contains)}</span>}
      {mayContain.length > 0 && <span className="block"><span className="font-medium">{t("May contain")}:</span> {names(mayContain)}</span>}
      <span className="mt-0.5 block text-[0.6875rem] leading-snug text-muted-foreground">
        {allergenConcerns([...contains, ...mayContain], t, LOCALE_TAGS[locale])}
      </span>
    </span>
  );
}
