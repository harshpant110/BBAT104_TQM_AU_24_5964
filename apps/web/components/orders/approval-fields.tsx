"use client";

import type { ApprovalDto } from "@nodedr-restaurant/types";
import { ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n/context";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { type ApprovalPermission, useApprovers } from "@/hooks/use-orders";
import { ApiError } from "@/lib/api";

/** The server refused because the action is above a limit and needs an approver. */
export function isApprovalRequired(err: unknown): boolean {
  return err instanceof ApiError && err.code === "APPROVAL_REQUIRED";
}

export interface ApprovalState {
  approverId: string;
  secret: string;
  usePassword: boolean;
}

export const EMPTY_APPROVAL: ApprovalState = { approverId: "", secret: "", usePassword: false };

/** The approval to send with the request, or undefined until it is filled in. */
export function approvalPayload(state: ApprovalState): ApprovalDto | undefined {
  if (!state.approverId || !state.secret) return undefined;
  return state.usePassword
    ? { approverId: state.approverId, password: state.secret }
    : { approverId: state.approverId, pin: state.secret };
}

/**
 * On-the-spot approval at the till (RestroFlow phase 4): a refund, discount or
 * cancellation above the Owner's limit is approved by a manager choosing their
 * name and typing their PIN or password on this screen. Nothing is stored here.
 */
export function ApprovalFields({
  permission,
  value,
  onChange,
  idPrefix,
}: {
  permission: ApprovalPermission;
  value: ApprovalState;
  onChange: (next: ApprovalState) => void;
  idPrefix: string;
}) {
  const { t } = useI18n();
  const { data: approvers, isLoading } = useApprovers(permission, true);
  const chosen = approvers?.find((a) => a.id === value.approverId);
  const passwordOnly = !!chosen && !chosen.hasPin;
  const usePassword = value.usePassword || passwordOnly;
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
      <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-foreground">
        <ShieldCheck className="h-4 w-4 text-warning" aria-hidden />
        {t("Approval needed")}
      </legend>
      <p className="text-xs text-muted-foreground">
        {t("This is above your limit. Ask a manager to approve it here with their PIN or password.")}
      </p>
      {isLoading ? (
        <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
      ) : !approvers || approvers.length === 0 ? (
        <p role="alert" className="text-sm text-destructive">
          {t("Nobody else can approve this. Ask the Owner to change the limit or your permissions.")}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-approver`}>{t("Approved by")}</Label>
            <select
              id={`${idPrefix}-approver`}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm"
              value={value.approverId}
              onChange={(e) => onChange({ ...value, approverId: e.target.value, secret: "" })}
              required
            >
              <option value="">{t("Choose who approves")}</option>
              {approvers.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={`${idPrefix}-secret`}>{usePassword ? t("Approver's password") : t("Approver's PIN")}</Label>
              {!passwordOnly && (
                <button
                  type="button"
                  className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                  onClick={() => onChange({ ...value, usePassword: !value.usePassword, secret: "" })}
                >
                  {value.usePassword ? t("Use PIN instead") : t("Use password instead")}
                </button>
              )}
            </div>
            {usePassword ? (
              <PasswordInput
                id={`${idPrefix}-secret`}
                autoComplete="off"
                value={value.secret}
                onChange={(e) => onChange({ ...value, secret: e.target.value, usePassword: true })}
                required
              />
            ) : (
              <Input
                id={`${idPrefix}-secret`}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                pattern="\d{4,8}"
                maxLength={8}
                value={value.secret}
                onChange={(e) => onChange({ ...value, secret: e.target.value.replace(/\D/g, "") })}
                required
              />
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}
