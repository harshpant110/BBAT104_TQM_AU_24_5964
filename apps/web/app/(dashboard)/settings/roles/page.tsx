"use client";

import { ACTIVE_STAFF_ROLES } from "@nodedr-restaurant/types";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { useI18n } from "@/lib/i18n/context";
import { useState } from "react";
import { EditRoleDialog } from "@/components/settings/edit-role-dialog";
import { SettingsTabs } from "@/components/settings/settings-tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRoles, type RoleWithPermissions } from "@/hooks/use-roles";

// RestroFlow has six fixed staff roles. Their grants can be adjusted; no role
// can be created. Customers and dine-in guests are not staff accounts.
const RESPONSIBILITY: Record<(typeof ACTIVE_STAFF_ROLES)[number], string> = {
  OWNER: "Business, finance, staff, roles and settings",
  RESTAURANT_MANAGER: "Daily operations, approvals, inventory and the team",
  CASHIER: "POS, billing, payments, refunds and till shifts",
  WAITER: "Tables, guest service, orders and bill handoff",
  CHEF: "Runs the kitchen: kitchen display, item availability and allergen declarations",
  KITCHEN_STAFF: "Kitchen display, food preparation and order status",
};

const order = (name: string) => (ACTIVE_STAFF_ROLES as readonly string[]).indexOf(name);

export default function RolesPage() {
  const fmt = useStaffFormat();
  const { t } = useI18n();
  const { data: roles, isLoading } = useRoles();
  const [editingRole, setEditingRole] = useState<RoleWithPermissions | null>(null);

  const active = (roles ?? [])
    .filter((r) => order(r.name) >= 0 && !r.retiredAt)
    .sort((a, b) => order(a.name) - order(b.name));
  // Retired (or pre-RestroFlow custom) roles only matter while someone is still on one.
  const legacyInUse = (roles ?? []).filter((r) => !active.includes(r) && (r._count?.users ?? 0) > 0);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[32px] font-semibold tracking-tight text-foreground">{t("Settings")}</h1>
        <p className="text-sm text-muted-foreground">{t("Restaurant, branch, and staff configuration")}</p>
      </div>

      <SettingsTabs />

      <Card className="flex flex-col gap-4 p-6">
        <div>
          <h2 className="text-[18px] font-medium text-foreground">{t("Roles & permissions")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("RestroFlow has six staff roles. Everyone on a role gets the same permissions; give one person an exception from Staff. Customers and dine-in guests use the website and table QR codes and are not staff accounts.")}
          </p>
        </div>

        {isLoading ? (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : (
          <Table data-testid="staff-roles">
            <TableHeader>
              <TableRow>
                <TableHead>{t("Role")}</TableHead>
                <TableHead className="hidden md:table-cell">{t("Responsibility")}</TableHead>
                <TableHead>{t("Staff")}</TableHead>
                <TableHead>{t("Permissions")}</TableHead>
                <TableHead className="text-right">{t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {active.map((role) => (
                <TableRow key={role.id}>
                  <TableCell className="font-medium text-foreground">{fmt.role(role.name, role.label)}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">
                    {t(RESPONSIBILITY[role.name as keyof typeof RESPONSIBILITY])}
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">{fmt.number(role._count?.users ?? 0)}</TableCell>
                  <TableCell className="text-muted-foreground">{t("{count} granted", { count: role.permissions.length })}</TableCell>
                  <TableCell className="text-right">
                    {role.name === "OWNER" ? (
                      <span className="text-xs text-muted-foreground">—</span>
                    ) : (
                      <Button variant="ghost" size="sm" onClick={() => setEditingRole(role)}>
                        {t("Edit permissions")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {legacyInUse.length > 0 && (
        <Card className="flex flex-col gap-2 border-warning/40 p-6" data-testid="legacy-roles">
          <h2 className="text-[16px] font-medium text-foreground">{t("Accounts on a retired role")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("These people keep their current access, but nobody can be given these roles any more. Move them to one of the six roles from Staff.")}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {legacyInUse.map((r) => (
              <li key={r.id} className="text-foreground">
                {fmt.role(r.name, r.label)} · {t("Accounts: {count}", { count: r._count?.users ?? 0 })}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editingRole ? (
        <EditRoleDialog
          key={editingRole.id}
          role={editingRole}
          onClose={() => setEditingRole(null)}
        />
      ) : null}
    </div>
  );
}
