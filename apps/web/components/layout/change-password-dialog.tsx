"use client";

import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SessionUser } from "@nodedr-restaurant/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/lib/toast";

/** RestroFlow: every staff member changes their own password. Other sessions of the account are signed out. */
export function ChangePasswordDialog({
  open,
  onOpenChange,
  required = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** A temporary password: the dialog cannot be dismissed until it is changed. */
  required?: boolean;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setCurrent("");
    setNext("");
    setConfirm("");
    setError(null);
  };

  async function submit() {
    setError(null);
    if (next.length < 8) return setError(t("The new password must be at least 8 characters."));
    if (next !== confirm) return setError(t("The two new passwords do not match."));
    setBusy(true);
    try {
      const data = await api.post<{ user: SessionUser }>("/auth/change-password", {
        currentPassword: current,
        newPassword: next,
      });
      qc.setQueryData(["auth", "me"], data);
      // Everything loaded under the temporary password was refused: load it again with the real permissions.
      if (required) void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
      toast.success(t("Password changed. Your other devices were signed out."));
      reset();
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("Could not change the password. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (required && !o) return;
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-md" showCloseButton={!required}>
        <DialogHeader>
          <DialogTitle>{t("Change password")}</DialogTitle>
        </DialogHeader>
        {required && (
          <p className="text-sm text-muted-foreground">
            {t("You signed in with a temporary password. Choose your own password to start using RestroFlow.")}
          </p>
        )}
        <form
          className="flex flex-col gap-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="cp-current">{t("Current password")}</Label>
            <PasswordInput id="cp-current" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cp-new">{t("New password")}</Label>
            <PasswordInput id="cp-new" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cp-confirm">{t("Repeat the new password")}</Label>
            <PasswordInput id="cp-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </div>
          {error && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            {!required && (
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t("Cancel")}
              </Button>
            )}
            <Button type="submit" disabled={!current || !next || !confirm || busy}>
              {t("Change password")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
