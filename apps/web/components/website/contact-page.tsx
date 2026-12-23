"use client";

import { useI18n } from "@/lib/i18n/context";
import { ContactDetails, Hours, HoursHeading, MoreLink, OpenBadge, PageTitle, SectionTitle } from "./parts";
import { useSite } from "./site-layout";

export function ContactPage() {
  const { t } = useI18n();
  const r = useSite();
  return (
    <>
      <PageTitle title={t("site.contact")}><OpenBadge open={r.openNow} /></PageTitle>
      <div className="mx-auto grid max-w-6xl gap-14 px-5 pb-20 sm:px-8 md:grid-cols-2">
        <section>
          <SectionTitle className="mb-6">{t("site.visit")}</SectionTitle>
          <ContactDetails r={r} />
        </section>
        <section>
          <SectionTitle className="mb-6"><HoursHeading /></SectionTitle>
          <Hours r={r} />
        </section>
      </div>
      <section className="bg-secondary">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 sm:px-8 md:grid-cols-2">
          <div>
            <h2 className="font-display text-2xl text-primary">{t("site.reservations")}</h2>
            <p className="mt-2 whitespace-pre-line text-muted-foreground">{r.reservationsNote ?? (r.phone ? t("site.reservationsText") : t("site.contactSoon"))}</p>
            {r.onlineBooking && <MoreLink href="/book">{t("site.bookTable")}</MoreLink>}
          </div>
          <div>
            <h2 className="font-display text-2xl text-primary">{t("site.takeaway")}</h2>
            <p className="mt-2 whitespace-pre-line text-muted-foreground">{r.takeawayNote ?? (r.onlineTakeaway || !r.phone ? t("Order ahead, pay online and collect it from us.") : t("site.takeawayText"))}</p>
            {r.onlineTakeaway && <MoreLink href="/order-online?type=takeaway">{t("site.orderTakeaway")}</MoreLink>}
          </div>
        </div>
      </section>
    </>
  );
}
