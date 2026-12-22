"use client";

import { useI18n } from "@/lib/i18n/context";
import { Empty, MoreLink, PageTitle, Photos, SectionTitle } from "./parts";
import { useSite } from "./site-layout";

export function AboutPage() {
  const { t } = useI18n();
  const r = useSite();
  return (
    <>
      <PageTitle title={t("site.about")}>{r.tagline}</PageTitle>
      <section className="mx-auto max-w-6xl px-5 pb-16 sm:px-8">
        {r.about ? (
          <div className="max-w-[42rem] space-y-6 text-lg leading-[1.8]">
            {r.about.split(/\n{2,}/).map((p, i) => <p key={i} className="whitespace-pre-line text-pretty">{p}</p>)}
          </div>
        ) : (
          <Empty>{t("site.aboutEmpty")}</Empty>
        )}
        <div className="mt-8 flex flex-wrap gap-x-8"><MoreLink href="/our-menu">{t("See the full menu")}</MoreLink><MoreLink href="/contact">{t("site.visit")}</MoreLink></div>
      </section>
      {[{ title: t("site.gallery"), photos: r.gallery }, { title: t("site.food"), photos: r.foodPhotos }].map((s) => (
        <section key={s.title} className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
          <SectionTitle className="mb-8">{s.title}</SectionTitle>
          {s.photos.length === 0 ? <Empty>{t("site.photosEmpty")}</Empty> : <Photos photos={s.photos} label={s.title} />}
        </section>
      ))}
    </>
  );
}
