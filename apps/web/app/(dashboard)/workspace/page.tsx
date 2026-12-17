"use client";

import { BranchNotice } from "@/components/layout/branch-notice";
import { Skeleton } from "@/components/ui/skeleton";
import { CashierWorkspace } from "@/components/workspace/cashier-workspace";
import { KitchenWorkspace } from "@/components/workspace/kitchen-workspace";
import { ManagerWorkspace } from "@/components/workspace/manager-workspace";
import { OwnerWorkspace } from "@/components/workspace/owner-workspace";
import { MyShiftPanel, WorkspaceHeader } from "@/components/workspace/shared";
import type { WorkspaceContext } from "@/components/workspace/types";
import { WaiterWorkspace } from "@/components/workspace/waiter-workspace";
import { hasPermission, useCurrentUser } from "@/hooks/use-auth";
import { useBranch } from "@/hooks/use-branch";
import { useI18n } from "@/lib/i18n/context";
import { chooseWorkspace } from "@/lib/workspace";

function localDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * RestroFlow Phase 5: each staff member's home. The workspace (Owner,
 * Manager, Cashier, Waiter or Kitchen) is picked from the permissions the
 * person holds, and every panel on it is gated again by its own permission;
 * the API enforces the same rules.
 */
export default function WorkspacePage() {
  const { t } = useI18n();
  const { branchId } = useBranch();
  const { data, isLoading } = useCurrentUser();
  const user = data?.user;

  if (isLoading || !user) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  const now = new Date();
  const ctx: WorkspaceContext = {
    branchId,
    can: (p) => hasPermission(user, p),
    meId: user.id,
    today: localDay(now),
    monthStart: localDay(new Date(now.getFullYear(), now.getMonth(), 1)),
  };
  const kind = chooseWorkspace(user.permissions);

  return (
    <div className="flex flex-col gap-5" data-workspace={kind}>
      <BranchNotice />
      {kind === "owner" && <OwnerWorkspace {...ctx} />}
      {kind === "manager" && <ManagerWorkspace {...ctx} />}
      {kind === "cashier" && <CashierWorkspace {...ctx} />}
      {kind === "waiter" && <WaiterWorkspace {...ctx} />}
      {kind === "kitchen" && <KitchenWorkspace {...ctx} />}
      {kind === "basic" && (
        <>
          <WorkspaceHeader
            title={t("Welcome, {name}", { name: user.name })}
            subtitle={t("Your role has no workspace screens yet. Ask a manager if you need access to more.")}
          />
          <MyShiftPanel />
        </>
      )}
    </div>
  );
}
