"use client";

import { useState } from "react";
import { Banknote, ClipboardCheck, Download, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  useCurrentShift,
  useDecideShift,
  useOpenShift,
  useShiftDetail,
  useShiftList,
  useSubmitShift,
  type SettlementSummary,
  type ShiftFigures,
  type ShiftStatus,
  type ShiftSubmission,
} from "@/hooks/use-cashier-shifts";
import { useOpenOrders } from "@/hooks/use-orders";
import { useStaffFormat } from "@/hooks/use-staff-format";
import { ApiError } from "@/lib/api";
import { downloadWithSession } from "@/lib/session-slot";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n/context";
import { Panel, Stat, StatGrid } from "./shared";

// RestroFlow cashier shift closing: the cashier's own till shift, the
// Manager's approval queue and the shift history. The server works out every
// figure; these panels only collect the float, the count and the reasons.

type T = (key: string, values?: Record<string, string | number>) => string;

const amount = (raw: string) => {
  const n = Number(raw.replace(",", "."));
  return raw.trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

function errorText(t: T, e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "OWN_SHIFT") return t("You cannot approve or reject your own shift.");
    if (e.code === "SHIFT_ALREADY_OPEN") return t("You already have an open shift.");
    if (e.status === 409) return t("This shift was changed by someone else. It has been reloaded.");
    if (e.status === 403) return t("You do not have permission to do that.");
    if (e.status === 400) return t("Check the amounts and reasons, then try again.");
  }
  return t("Something went wrong. Try again.");
}

function useStatusLabel() {
  const { t } = useI18n();
  return (s: ShiftStatus) =>
    ({
      OPEN: t("Open"),
      SUBMITTED: t("Waiting for approval"),
      REJECTED: t("Rejected, recount needed"),
      APPROVED: t("Approved"),
    })[s];
}

function useWhen() {
  const fmt = useStaffFormat();
  return (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(fmt.localeTag, { dateStyle: "medium", timeStyle: "short" }) : "";
}

function varianceTone(v: number) {
  return v === 0 ? "success" : v < 0 ? "danger" : "warning";
}

function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {text}
    </p>
  );
}

/** Figures of one count, as frozen when the cashier submitted it. */
function CountFigures({ s }: { s: ShiftSubmission }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  return (
    <StatGrid>
      <Stat label={t("Expected in drawer")} value={fmt.currency(s.expectedCash)} />
      <Stat label={t("Counted")} value={fmt.currency(s.countedCash)} />
      <Stat
        label={s.variance < 0 ? t("Short") : s.variance > 0 ? t("Over") : t("Difference")}
        value={fmt.currency(s.variance)}
        tone={varianceTone(s.variance)}
      />
    </StatGrid>
  );
}

function Breakdown({ f }: { f: ShiftFigures }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const rows: [string, number][] = [
    [t("Opening float"), f.openingFloat],
    [t("Cash taken"), f.cashSales],
    [t("Cash refunds"), 0 - f.cashRefunds],
    [t("Approved cash payouts"), 0 - f.cashExpenses],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, v]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums text-foreground">{fmt.currency(v)}</dd>
        </div>
      ))}
      <dt className="font-medium text-foreground">{t("Expected in drawer")}</dt>
      <dd className="text-right font-semibold tabular-nums text-foreground">{fmt.currency(f.expectedCash)}</dd>
      {f.summary && <SettlementRows s={f.summary} />}
      {f.pendingExpenses > 0 && (
        <dd className="col-span-2 text-xs text-warning">
          {t("{amount} of cash payouts still wait for approval and are not deducted yet.", {
            amount: fmt.currency(f.pendingExpenses),
          })}
        </dd>
      )}
    </dl>
  );
}

const METHOD_LABELS: Record<string, string> = {
  CASH: "Cash", CARD: "Card", UPI: "UPI", WALLET: "Wallet", BANK_TRANSFER: "Bank transfer",
  GIFT_CARD: "Gift card", STORE_CREDIT: "Store credit", OTHER: "Other",
};

/** The rest of the settlement: every payment method, refunds, discounts and cancellations. */
function SettlementRows({ s }: { s: SettlementSummary }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const label = (m: string) => t(METHOD_LABELS[m] ?? m);
  const rows: [string, string][] = [
    ...s.payments.map((p): [string, string] => [t("Taken by {method}", { method: label(p.method) }), fmt.currency(p.amount)]),
    ...s.refunds.map((r): [string, string] => [t("Refunded by {method}", { method: label(r.method) }), fmt.currency(0 - r.amount)]),
    [t("Discounts on {count} bills", { count: s.discounts.count }), fmt.currency(s.discounts.amount)],
    [t("{count} bills cancelled", { count: s.cancelled.count }), fmt.currency(s.cancelled.amount)],
  ];
  return (
    <>
      <dt className="col-span-2 mt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("Settlement")}</dt>
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right tabular-nums text-foreground">{v}</dd>
        </div>
      ))}
    </>
  );
}

function CsvLink({ id }: { id: string }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => void downloadWithSession(`/api/v1/cashier-shifts/${id}/settlement.csv`, `till-shift-${id}.csv`).catch(() => toast.error(t("Could not download file")))}
      className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
    >
      <Download className="h-3 w-3" aria-hidden />
      {t("Download settlement")}
    </button>
  );
}

/** The cashier's own till: open with a float, watch the expected cash, count and submit, recount after a rejection. */
export function TillShiftPanel({ branchId }: { branchId: string | null }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const when = useWhen();
  const statusLabel = useStatusLabel();
  const q = useCurrentShift(branchId);
  const open = useOpenShift(branchId);
  const submit = useSubmitShift();
  const [float, setFloat] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [correction, setCorrection] = useState("");
  const [error, setError] = useState<string | null>(null);
  const shift = q.data?.shift ?? null;
  const last = shift?.submissions.at(-1);
  const openBills = (useOpenOrders(shift?.status === "OPEN" ? branchId : null).data ?? []).filter((o) => o.status === "OPEN").length;
  const rejected = shift?.status === "REJECTED";

  const onOpen = () => {
    const v = amount(float);
    if (v === null) return setError(t("Enter the cash in the drawer now, or 0."));
    setError(null);
    open.mutate(v, { onSuccess: () => setFloat(""), onError: (e) => setError(errorText(t, e)) });
  };
  const onSubmit = () => {
    if (!shift) return;
    const v = amount(counted);
    if (v === null) return setError(t("Enter the cash you counted."));
    if (rejected && !correction.trim()) return setError(t("Say what you corrected before counting again."));
    setError(null);
    submit.mutate(
      { id: shift.id, countedCash: v, note: note.trim(), correctionReason: rejected ? correction.trim() : undefined },
      {
        onSuccess: () => {
          setCounted("");
          setNote("");
          setCorrection("");
        },
        onError: (e) => setError(errorText(t, e)),
      },
    );
  };

  const openForm = (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <Label htmlFor="shift-float">{t("Opening float")}</Label>
        <Input id="shift-float" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} className="w-36" />
      </div>
      <Button onClick={onOpen} disabled={open.isPending}>
        {t("Open my shift")}
      </Button>
    </div>
  );

  const countForm = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1">
        <Label htmlFor="shift-counted">{t("Cash counted in the drawer")}</Label>
        <Input id="shift-counted" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} className="w-40" />
      </div>
      {rejected && (
        <div className="flex flex-col gap-1">
          <Label htmlFor="shift-correction">{t("What did you correct?")}</Label>
          <Textarea id="shift-correction" maxLength={300} value={correction} onChange={(e) => setCorrection(e.target.value)} />
        </div>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="shift-note">{t("Note (optional)")}</Label>
        <Textarea id="shift-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div>
        <Button onClick={onSubmit} disabled={submit.isPending}>
          {rejected ? t("Submit the recount") : t("Count and close my shift")}
        </Button>
      </div>
    </div>
  );

  return (
    <Panel
      title={t("My till shift")}
      icon={Banknote}
      query={q}
      what={t("your till shift")}
      action={shift ? <Badge variant="outline">{statusLabel(shift.status)}</Badge> : undefined}
    >
      <ErrorNote text={error} />
      {!shift && (
        <>
          <p className="text-sm text-muted-foreground">{t("Open a shift with the cash in the drawer before you start taking payments.")}</p>
          {openForm}
        </>
      )}
      {shift?.status === "OPEN" && shift.live && (
        <>
          <p className="text-xs text-muted-foreground">{t("Opened {when}", { when: when(shift.openedAt) })}</p>
          <Breakdown f={shift.live} />
          {openBills > 0 && (
            <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-foreground">
              {t("Before closing: {count} bills are still open in this branch. Settle or hand them over first.", { count: openBills })}
            </p>
          )}
          {countForm}
        </>
      )}
      {shift && shift.status !== "OPEN" && last && (
        <>
          <p className="text-xs text-muted-foreground">
            {t("{opened} to {closed}", { opened: when(shift.openedAt), closed: when(shift.closedAt) })}
          </p>
          <CountFigures s={last} />
          <CsvLink id={shift.id} />
          {shift.status === "SUBMITTED" && (
            <>
              <p className="text-sm text-muted-foreground">{t("A manager will check your count. You can open your next shift meanwhile.")}</p>
              {openForm}
            </>
          )}
          {rejected && (
            <>
              <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm">
                <p className="font-medium text-destructive">
                  {t("Rejected by {name}", { name: last.decidedByName ?? t("a manager") })}
                </p>
                {last.decisionReason && <p className="text-foreground">{last.decisionReason}</p>}
                {last.investigationNote && <p className="text-muted-foreground">{last.investigationNote}</p>}
              </div>
              <Breakdown f={{ ...last, openingFloat: shift.openingFloat }} />
              {countForm}
            </>
          )}
          {last.pendingExpenses > 0 && !rejected && (
            <p className="text-xs text-warning">
              {t("{amount} of cash payouts still wait for approval and are not deducted yet.", { amount: fmt.currency(last.pendingExpenses) })}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** Manager/Owner: counts waiting for a decision. Nobody decides their own shift (the API refuses it too). */
export function ShiftApprovalsPanel({ branchId, meId }: { branchId: string | null; meId: string | undefined }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const when = useWhen();
  const q = useShiftList(branchId, { status: "SUBMITTED" });
  const decide = useDecideShift();
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useShiftDetail(openId);
  const [reason, setReason] = useState("");
  const [investigation, setInvestigation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rows = q.data ?? [];

  const onDecide = (id: string, approve: boolean, variance: number) => {
    if ((!approve || variance !== 0) && !reason.trim()) {
      return setError(approve ? t("Give a reason to approve a count that does not match.") : t("Give a reason for the rejection."));
    }
    setError(null);
    decide.mutate(
      { id, approve, reason: reason.trim(), investigationNote: investigation.trim() },
      {
        onSuccess: () => {
          setOpenId(null);
          setReason("");
          setInvestigation("");
        },
        onError: (e) => setError(errorText(t, e)),
      },
    );
  };

  return (
    <Panel
      title={t("Till counts to approve")}
      icon={ClipboardCheck}
      query={q}
      what={t("till counts")}
      isEmpty={rows.length === 0}
      empty={t("No till counts are waiting for approval.")}
      action={rows.length > 0 ? <Badge>{rows.length}</Badge> : undefined}
    >
      <ErrorNote text={error} />
      <ul className="flex flex-col divide-y divide-border/60">
        {rows.map((r) => {
          const mine = r.cashierId === meId;
          const l = r.latest!;
          const expanded = openId === r.id;
          return (
            <li key={r.id} className="flex flex-col gap-2 py-2.5" data-testid="shift-approval">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-foreground">
                    {r.cashier.name}
                    {r.attempts > 1 && <span className="ml-2 text-xs text-muted-foreground">{t("Recount {attempt}", { attempt: r.attempts })}</span>}
                  </span>
                  <span className="text-xs text-muted-foreground">{t("Counted {when}", { when: when(l.submittedAt) })}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-right text-xs text-muted-foreground">
                    {t("{counted} counted of {expected}", { counted: fmt.currency(l.countedCash), expected: fmt.currency(l.expectedCash) })}
                  </span>
                  <Badge variant={l.variance === 0 ? "outline" : "destructive"}>{fmt.currency(l.variance)}</Badge>
                  {!mine && (
                    <Button size="sm" variant="outline" onClick={() => { setError(null); setOpenId(expanded ? null : r.id); }}>
                      {expanded ? t("Close") : t("Review")}
                    </Button>
                  )}
                  {mine && <span className="text-xs text-muted-foreground">{t("Your own shift: another manager decides")}</span>}
                </span>
              </div>
              {expanded && detail.data && (
                <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3">
                  {detail.data.submissions.map((s) => (
                    <div key={s.id} className="flex flex-col gap-1 text-sm">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("Count {attempt}", { attempt: s.attempt })}
                        {s.status === "REJECTED" && ` · ${t("Rejected by {name}", { name: s.decidedByName ?? "" })}`}
                      </span>
                      {s.correctionReason && <span className="text-foreground">{t("Correction: {text}", { text: s.correctionReason })}</span>}
                      {s.note && <span className="text-muted-foreground">{s.note}</span>}
                      {s.decisionReason && <span className="text-muted-foreground">{s.decisionReason}</span>}
                    </div>
                  ))}
                  {detail.data.submissions.at(-1) && (
                    <Breakdown f={{ ...detail.data.submissions.at(-1)!, openingFloat: detail.data.openingFloat }} />
                  )}
                  <CsvLink id={r.id} />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`reason-${r.id}`}>{l.variance === 0 ? t("Reason (needed to reject)") : t("Reason (needed)")}</Label>
                    <Textarea id={`reason-${r.id}`} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`inv-${r.id}`}>{t("Investigation notes (optional)")}</Label>
                    <Textarea id={`inv-${r.id}`} maxLength={1000} value={investigation} onChange={(e) => setInvestigation(e.target.value)} />
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => onDecide(r.id, true, l.variance)} disabled={decide.isPending}>
                      {t("Approve")}
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => onDecide(r.id, false, l.variance)} disabled={decide.isPending}>
                      {t("Reject")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/** Owner/Manager: recent till shifts with their outcome, shortages first in mind. */
export function ShiftHistoryPanel({ branchId, from, to }: { branchId: string | null; from: string; to: string }) {
  const { t } = useI18n();
  const fmt = useStaffFormat();
  const when = useWhen();
  const statusLabel = useStatusLabel();
  const q = useShiftList(branchId, { from, to });
  const rows = q.data ?? [];
  const decided = rows.filter((r) => r.status === "APPROVED" && r.latest);
  const short = decided.reduce((s, r) => s + Math.min(0, r.latest!.variance), 0);
  const over = decided.reduce((s, r) => s + Math.max(0, r.latest!.variance), 0);

  return (
    <Panel
      title={t("Till shift history")}
      icon={History}
      query={q}
      what={t("till shifts")}
      isEmpty={rows.length === 0}
      empty={t("No till shifts in this period.")}
    >
      <StatGrid>
        <Stat label={t("Approved shifts")} value={fmt.number(decided.length)} />
        <Stat label={t("Total short")} value={fmt.currency(short)} tone={short < 0 ? "danger" : undefined} />
        <Stat label={t("Total over")} value={fmt.currency(over)} tone={over > 0 ? "warning" : undefined} />
      </StatGrid>
      <ul className="flex flex-col divide-y divide-border/60 text-sm">
        {rows.slice(0, 15).map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2" data-testid="shift-history">
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-foreground">{r.cashier.name}</span>
              <span className="text-xs text-muted-foreground">
                {when(r.openedAt)} · {statusLabel(r.status)}
                {r.latest?.decisionReason ? ` · ${r.latest.decisionReason}` : ""}
              </span>
            </span>
            <span className="flex items-center gap-3">
              {r.latest && <CsvLink id={r.id} />}
              {r.latest && (
                <Badge variant={r.latest.variance === 0 ? "outline" : "destructive"}>{fmt.currency(r.latest.variance)}</Badge>
              )}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
