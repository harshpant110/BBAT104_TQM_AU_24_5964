"use client";

import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api";
import { useActivateEmergency, useEmergencyStatus } from "@/hooks/use-emergency-access";

const DURATIONS = [30, 60, 120, 240];

/**
 * RestroFlow Owner emergency access: switch on specific operational permissions for up to 4 hours,
 * with a reason. Everything is recorded in the audit log and switches off by itself.
 */
export function EmergencyAccessDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useI18n();
  const status = useEmergencyStatus(open);
  const activate = useActivateEmergency();
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setPicked([]);
    setReason("");
    setMinutes(60);
    setError(null);
  };
  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));

  async function submit() {
    setError(null);
    try {
      await activate.mutateAsync({ permissions: picked, reason: reason.trim(), durationMinutes: minutes });
      reset();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Could not start emergency access. Check your connection and try again."));
    }
  }

  const active = status.data?.active;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Emergency access")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <p className="text-muted-foreground">
            {t("Temporarily switch on only the operational permissions you need to cover a shift. Access ends by itself, at most after 4 hours. The permissions, reason, start and end are recorded in the audit log.")}
          </p>
          {active ? (
            <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-300">
              {t("Emergency access is already active. End it before starting a new one.")}
            </p>
          ) : (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-medium">{t("Permissions to switch on")}</legend>
                {(status.data?.eligible ?? []).map((p) => (
                  <label key={p.key} className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={picked.includes(p.key)}
                      onChange={() => toggle(p.key)}
                    />
                    <span>{t(p.label)}</span>
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ea-reason">{t("Reason (required)")}</Label>
                <Textarea
                  id="ea-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t("For example: cashier is ill, covering the evening counter")}
                  maxLength={500}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="ea-duration">{t("Duration")}</Label>
                <select
                  id="ea-duration"
                  className="h-9 rounded-md border border-input bg-background px-3"
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                >
                  {DURATIONS.map((m) => (
                    <option key={m} value={m}>
                      {m < 60 ? t("{count} minutes", { count: m }) : t("{count} hours", { count: m / 60 })}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          {!active && (
            <Button
              type="button"
              disabled={!picked.length || reason.trim().length < 10 || activate.isPending}
              onClick={() => void submit()}
            >
              {t("Start emergency access")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
