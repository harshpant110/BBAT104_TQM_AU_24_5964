import { useParams } from "react-router";
import type { Upi } from "../api";
import { Loading, PdfLink, rupees, UpiCode } from "../ui";
import { said, t } from "../words";
import { type Sums, useGet } from "./data";
import { PayButtons } from "./Order";
import { Page } from "./SiteApp";
import { SumsTable } from "./Sums";

type GuestBill = {
  number: string;
  status: "draft" | "issued" | "cancelled";
  place: string;
  lines: { id: number; name: string; options: { name: string }[]; quantity: number; amount: number }[];
  sums: Sums;
  paid: number;
  due: number;
  can_pay: boolean;
  upi: Upi | null;
};

/** One bill, opened with the code a cashier shows. */
export function BillPage() {
  const { token = "" } = useParams();
  const path = `/bills/${encodeURIComponent(token)}`;
  const { data: bill, error } = useGet<GuestBill>(path, 4);
  if (!bill) return <Page title={t("Your bill")}><Loading error={error} /></Page>;
  return (
    <Page title={bill.status === "draft" ? t("Your bill so far") : bill.status === "cancelled" ? t("This bill was cancelled") : bill.due ? t("{amount} to pay", { amount: rupees(bill.due) }) : t("Paid. Thank you")}>
      <p className="-mt-4 mb-6 text-quiet">
        {bill.status === "draft" ? t("{place}. You can pay as soon as our staff finish the bill.", { place: said(bill.place) }) : `${said(bill.place)}, ${bill.number}`}
      </p>
      {bill.can_pay && (
        <div className="mb-6 grid gap-3">
          <PayButtons path={path} />
        </div>
      )}
      {bill.upi && (
        <div className="mb-6 grid gap-3 rounded-lg border border-line p-4">
          <UpiCode upi={bill.upi} onPhone />
          <p className="text-center text-quiet">{t("Show our staff that you paid. They check it and close the bill.")}</p>
        </div>
      )}
      <div className="rounded-lg border border-line bg-panel p-4">
        <ul className="mb-3 grid gap-2 border-b border-line pb-3">
          {bill.lines.map((line) => (
            <li key={line.id} className="flex justify-between gap-4">
              <span>
                {line.quantity} × {line.name}
                {line.options.length > 0 && <span className="block text-quiet">{line.options.map((option) => option.name).join(", ")}</span>}
              </span>
              <span className="tabular-nums">{rupees(line.amount)}</span>
            </li>
          ))}
        </ul>
        <SumsTable sums={bill.sums} paid={bill.paid} due={bill.due} />
      </div>
      {bill.status !== "draft" && (
        <p className="mt-4">
          <PdfLink path={`site${path}/bill.pdf`}>{t("Bill as a PDF")}</PdfLink>
        </p>
      )}
    </Page>
  );
}
