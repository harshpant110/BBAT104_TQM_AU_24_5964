"use client";

import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { RestaurantWebsite } from "@/components/website/restaurant-website";
import { useSetupStatus } from "@/hooks/use-setup-status";
import { useI18n } from "@/lib/i18n/context";

// RestroFlow: "/" is the restaurant's own website. The OrderRestro product
// marketing page is no longer shown (its components are kept, unused, until
// their removal is approved). Before the first-time setup there is no
// restaurant yet, so the visitor only sees a short notice.
export function HomePage() {
  const { data, isLoading } = useSetupStatus();
  if (isLoading) return null;
  if (data?.isSetup) return <RestaurantWebsite />;
  return <NotSetUp signupOpen={!!data?.signupOpen} />;
}

function NotSetUp({ signupOpen }: { signupOpen: boolean }) {
  const { t } = useI18n();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <Logo size={48} />
      <h1 className="text-2xl font-semibold tracking-tight">{t("site.setup.title")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{t("site.setup.text")}</p>
      {signupOpen && (
        <Link href="/signup" className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground">
          {t("site.setup.cta")}
        </Link>
      )}
    </main>
  );
}
