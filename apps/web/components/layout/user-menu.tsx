"use client";

import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import type { SessionUser } from "@nodedr-restaurant/types";
import { KeyRound, LogOut, Moon, Palette, Server, ShieldAlert, Sun, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChangePasswordDialog } from "@/components/layout/change-password-dialog";
import { AppearanceDialog } from "@/components/theme/appearance-dialog";
import { ProfileDialog } from "@/components/layout/profile-dialog";
import { DeleteAccountDialog } from "@/components/layout/delete-account-dialog";
import { EmergencyAccessDialog } from "@/components/layout/emergency-access-dialog";
import { hasPermission, useLogout } from "@/hooks/use-auth";
import { useCustomTheme } from "@/hooks/use-custom-theme";
import { changeServer, isNativeApp } from "@/lib/native";

function initials(name?: string) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function UserMenu({ user }: { user?: SessionUser }) {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { toggleLightDark } = useCustomTheme(user);
  const logout = useLogout();
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [emergency, setEmergency] = useState(false);
  const mayUseEmergency = hasPermission(user, "emergency.activate");

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={toggleLightDark}
        className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-secondary"
        aria-label={t("Toggle theme")}
      >
        <Sun className="h-[18px] w-[18px] dark:hidden" />
        <Moon className="hidden h-[18px] w-[18px] dark:block" />
      </button>

      <DropdownMenu>
        <DropdownMenuTrigger className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-secondary">
          <Avatar className="h-8 w-8">
            <AvatarFallback className="bg-primary text-xs font-medium text-primary-foreground">
              {initials(user?.name)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden text-sm font-medium sm:block">{user?.name}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>
            <p className="text-sm font-medium">{user?.name}</p>
            <p className="text-xs font-normal text-muted-foreground">{fmt.role(user?.roleName)}</p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setProfileOpen(true)}>
            <UserRound className="h-4 w-4" />
            {t("My profile")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setAppearanceOpen(true)}>
            <Palette className="h-4 w-4" />
            {t("Appearance")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setChangingPassword(true)}>
            <KeyRound className="h-4 w-4" />
            {t("Change password")}
          </DropdownMenuItem>
          {mayUseEmergency && !user?.emergencyAccess && (
            <DropdownMenuItem onClick={() => setEmergency(true)}>
              <ShieldAlert className="h-4 w-4" />
              {t("Emergency access")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onClick={() => logout.mutate(undefined, { onSuccess: () => router.push("/login") })}
          >
            <LogOut className="h-4 w-4" />
            {t("Sign out")}
          </DropdownMenuItem>
          {isNativeApp() && (
            <DropdownMenuItem
              onClick={() => logout.mutate(undefined, { onSuccess: () => changeServer() })}
            >
              <Server className="h-4 w-4" />
              {t("Change server")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setDeleting(true)} className="text-destructive">
            <Trash2 className="h-4 w-4" />
            {t("Delete my account")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} />
      <ChangePasswordDialog open={changingPassword} onOpenChange={setChangingPassword} />
      <AppearanceDialog open={appearanceOpen} onOpenChange={setAppearanceOpen} user={user} />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      {mayUseEmergency && <EmergencyAccessDialog open={emergency} onOpenChange={setEmergency} />}
    </div>
  );
}
