"use client";

import { useI18n } from "@/lib/i18n/context";
import { useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@nodedr-restaurant/types";
import { ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEndEmergency } from "@/hooks/use-emergency-access";

/**
 * Shown on every screen while the Owner's emergency access is live. When it runs out the signed-in user is
 * reloaded, the operational screens disappear and the layout sends the Owner back to their dashboard.
 */
export function EmergencyBanner({ user }: { user?: SessionUser }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const end = useEndEmergency();
  const grant = user?.emergencyAccess ?? null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!grant) return;
    // The banner may have mounted long before the grant started: restart the clock now.
    const sync = setTimeout(() => setNow(Date.now()), 0);
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const left = new Date(grant.expiresAt).getTime() - Date.now();
    const expire = setTimeout(
      () => void qc.invalidateQueries({ queryKey: ["auth", "me"] }),
      Math.max(0, left) + 1_000,
    );
    return () => {
      clearTimeout(sync);
      clearInterval(tick);
      clearTimeout(expire);
    };
  }, [grant, qc]);

  if (!grant) return null;
  const minutesLeft = Math.max(0, Math.ceil((new Date(grant.expiresAt).getTime() - now) / 60_000));
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-900 dark:text-amber-100"
    >
      <ShieldAlert className="h-4 w-4 shrink-0" />
      <span className="flex-1">
        {t("Emergency access is on for {minutes} more minutes. Everything you do is recorded.", { minutes: minutesLeft })}
      </span>
      <Button size="sm" variant="outline" disabled={end.isPending} onClick={() => end.mutate(grant.id)}>
        {t("End emergency access")}
      </Button>
    </div>
  );
}
