"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n/context";
import { toast } from "@/lib/toast";

interface OwnProfile {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

/** RestroFlow ALL-006: every staff member keeps their own name and phone up to date. */
export function ProfileDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const { t } = useI18n();
  const profile = useQuery({
    queryKey: ["auth", "profile"],
    queryFn: () => api.get<OwnProfile>("/auth/profile"),
    enabled: open,
    staleTime: 0,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("My profile")}</DialogTitle>
          <DialogDescription>
            {t("Your email, role and limits are changed by a manager.")}
          </DialogDescription>
        </DialogHeader>
        {profile.data && (
          <ProfileForm
            key={profile.dataUpdatedAt}
            initial={profile.data}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ProfileForm({
  initial,
  onDone,
}: {
  initial: OwnProfile;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone ?? "");
  const save = useMutation({
    mutationFn: () =>
      api.patch<OwnProfile>("/auth/profile", {
        name: name.trim(),
        phone: phone.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["auth"] });
      toast.success(t("Profile saved"));
      onDone();
    },
  });

  return (
    <form
      className="flex flex-col gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor="pf-name">{t("Name")}</Label>
        <Input
          id="pf-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
          required
          autoComplete="name"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="pf-phone">{t("Phone")}</Label>
        <Input
          id="pf-phone"
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          maxLength={30}
          autoComplete="tel"
        />
      </div>
      {initial.email && (
        <p className="text-xs text-muted-foreground">
          {t("Email: {email}", { email: initial.email })}
        </p>
      )}
      {save.error && (
        <p
          role="alert"
          className="rounded-lg bg-destructive/10 px-3 py-2 text-destructive"
        >
          {save.error instanceof ApiError
            ? save.error.message
            : t("Something went wrong. Try again.")}
        </p>
      )}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t("Cancel")}
        </Button>
        <Button type="submit" disabled={!name.trim() || save.isPending}>
          {t("Save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
