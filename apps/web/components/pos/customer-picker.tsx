"use client";

import { useI18n } from "@/lib/i18n/context";
import { Lock, UserRound, X } from "lucide-react";
import { useState } from "react";
import { AddCustomerDialog } from "@/components/customers/add-customer-dialog";
import { Input } from "@/components/ui/input";
import { useCustomers, type Customer } from "@/hooks/use-customers";

export function CustomerPicker({
  branchId,
  customer,
  onSelect,
  locked = false,
}: {
  branchId: string | null;
  customer: Customer | null;
  onSelect: (customer: Customer | null) => void;
  /** Order already carries this customer: show the chip without detach. */
  locked?: boolean;
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const trimmed = search.trim();
  const { data: matches, isLoading, isError } = useCustomers(branchId, trimmed.length >= 1 ? trimmed : undefined);

  if (customer) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
        <div className="flex min-w-0 flex-col gap-0.5 text-sm">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium text-foreground">{customer.name ?? customer.phone}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{t("{loyaltyPoints} pts", { loyaltyPoints: customer.loyaltyPoints })}</span>
            {locked && (
              <span className="text-xs text-muted-foreground">
                <Lock className="h-3.5 w-3.5 align-[-2px]" aria-hidden />
                <span className="sr-only">{t("Attached to this bill")}</span>
              </span>
            )}
          </div>
          {(customer.phone || customer.allergies) && (
            <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
              {customer.phone && customer.name && <span>{customer.phone}</span>}
              {customer.allergies && <span className="font-medium text-warning">{t("Allergy: {note}", { note: customer.allergies })}</span>}
            </div>
          )}
        </div>
        {!locked && (
          <button
            type="button"
            aria-label={t("Remove")}
            onClick={() => onSelect(null)}
            className="text-muted-foreground hover:text-destructive"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className="relative flex items-center gap-2"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Input
        placeholder={t("Attach customer (name or phone)…")}
        aria-label={t("Attach customer")}
        value={search}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setSearch(e.target.value);
          setOpen(true);
        }}
        className="flex-1"
      />
      <AddCustomerDialog branchId={branchId} onCreated={(c) => { onSelect(c); setOpen(false); }} />
      {open && (
        <div className="absolute top-full z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-card shadow-md">
          {isError ? (
            <p className="px-3 py-2 text-xs text-destructive">{t("Could not load customers.")}</p>
          ) : isLoading ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t("Loading customers…")}</p>
          ) : matches && matches.length > 0 ? (
            matches.slice(0, 8).map((m) => (
              <button
                key={m.id}
                type="button"
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-secondary"
                onClick={() => {
                  onSelect(m);
                  setSearch("");
                  setOpen(false);
                }}
              >
                <span className="font-medium text-foreground">{m.name ?? t("Unnamed")}</span>
                <span className="text-xs text-muted-foreground">
                  {[m.phone, m.email, m.pincode, m.status === "INACTIVE" ? t("Inactive") : null].filter(Boolean).join(" · ")}
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t("No matching customers. Leave blank for guest checkout.")}</p>
          )}
        </div>
      )}
    </div>
  );
}
