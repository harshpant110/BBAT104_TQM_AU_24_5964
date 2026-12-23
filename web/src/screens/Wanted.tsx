import { useState } from "react";
import { Link } from "react-router";
import { newKey, type Person } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { linkLook } from "../sheet";
import { amount, type Line, Lines, sent, useStock } from "../stock";
import { Actions, Button, Check, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, type Tone, when } from "../ui";
import { Pages } from "./Stock";
import { said, t } from "../words";

export type Wanted = {
  id: number;
  status: "waiting" | "approved" | "refused" | "ordered";
  status_name: string;
  is_urgent: boolean;
  note: string;
  asked_by: Person;
  asked_at: string;
  decided_by: Person | null;
  answer: string;
  lines: { id: number; item_id: number; item: string; amount: string; unit: string; purchase_id: number | null; supplier_id: number | null }[];
};
const TONE: Record<Wanted["status"], Tone> = { waiting: "accent", approved: "good", refused: "bad", ordered: "quiet" };

/** The kitchen asks for goods here. The Manager answers here, and turns a request into an order. */
export function WantedScreen() {
  const manages = useMe().permissions.includes("manage_stock");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<"new" | Wanted | null>(null);
  const { data, error } = useLive<{ rows: Wanted[]; more: boolean }>(`stock/wanted?page=${page}`, { keep: true });
  const approve = useAct((id: number) => post(`stock/wanted/${id}/decide`, { approve: true }));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Requests for goods")}>
        <Button kind="main" onClick={() => setOpen("new")}>
          {t("Ask for goods")}
        </Button>
      </PageHead>
      {!data.rows.length && <p className="text-quiet">{manages ? t("Nobody asked for anything yet.") : t("You asked for nothing yet. The Manager decides about each request.")}</p>}
      <Problem error={approve.error} />
      <ul className="grid gap-3">
        {data.rows.map((wanted) => (
          <li key={wanted.id} className="rounded-lg border border-line bg-panel px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold">
                  {wanted.asked_by.name} {wanted.is_urgent && <Mark tone="bad">{t("Urgent")}</Mark>} <Mark tone={TONE[wanted.status]}>{said(wanted.status_name)}</Mark>
                </p>
                <p className="text-base text-quiet">{when(wanted.asked_at)}</p>
              </div>
              {manages && wanted.status === "waiting" && (
                <div className="flex gap-2">
                  <Button kind="main" disabled={approve.isPending} onClick={() => approve.mutate(wanted.id)}>
                    {t("Approve")}
                  </Button>
                  <Button onClick={() => setOpen(wanted)}>{t("Refuse")}</Button>
                </div>
              )}
              {manages && wanted.status === "approved" && (
                <Link to="/buying/orders/new" state={{ wanted }} className={linkLook}>
                  {t("Order it")}
                </Link>
              )}
            </div>
            <ul className="mt-2 list-inside list-disc">
              {wanted.lines.map((line) => (
                <li key={line.id}>
                  {amount(line.amount, line.unit)} {line.item} {line.purchase_id !== null && <span className="text-quiet">{t("(ordered)")}</span>}
                </li>
              ))}
            </ul>
            {wanted.note && <p>“{wanted.note}”</p>}
            {wanted.answer && (
              <p className="text-quiet">
                {wanted.decided_by?.name}: {wanted.answer}
              </p>
            )}
          </li>
        ))}
      </ul>
      <Pages page={page} more={data.more} onChange={setPage} />
      {open === "new" && <Ask onClose={() => setOpen(null)} />}
      {open && open !== "new" && <Refuse wanted={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Ask({ onClose }: { onClose: () => void }) {
  const stock = useStock();
  const [key] = useState(newKey);
  const [lines, setLines] = useState<Line[]>([]);
  const save = useAct((values: Record<string, string>) => post("stock/wanted", { key, lines: lines.map(sent), note: values.note, is_urgent: "is_urgent" in values }), onClose);
  return (
    <Dialog title={t("Ask for goods")} wide onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Lines lines={lines} items={(stock.data?.items ?? []).filter((item) => !item.is_made && !lines.some((line) => line.item.id === item.id))} onChange={setLines} />
        <Field label={t("Note (optional)")} name="note" maxLength={300} autoComplete="off" hint={t("For example: a big party on Saturday.")} error={save.error} />
        <Check name="is_urgent" label={t("It is urgent")} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending || !lines.length} label={t("Send it to the Manager")} />
      </Form>
    </Dialog>
  );
}

function Refuse({ wanted, onClose }: { wanted: Wanted; onClose: () => void }) {
  const save = useAct(({ note }: Record<string, string>) => post(`stock/wanted/${wanted.id}/decide`, { approve: false, note }), onClose);
  return (
    <Dialog title={t("Refuse the request of {name}", { name: wanted.asked_by.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Why")} name="note" maxLength={300} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} kind="danger" label={t("Refuse")} />
      </Form>
    </Dialog>
  );
}

