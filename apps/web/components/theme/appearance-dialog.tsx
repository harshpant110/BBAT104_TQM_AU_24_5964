"use client";

import type { SessionUser } from "@nodedr-restaurant/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n/context";
import { ThemeSelector } from "./theme-selector";

/** Per-user colour theme dialog accessible from the header UserMenu for all staff roles. */
export function AppearanceDialog({
  open,
  onOpenChange,
  user,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: SessionUser;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Colour theme")}</DialogTitle>
          <DialogDescription>
            {t(
              "Choose a colour theme for your account. Your preference follows you across devices and never changes other users' screens.",
            )}
          </DialogDescription>
        </DialogHeader>
        <ThemeSelector user={user} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
