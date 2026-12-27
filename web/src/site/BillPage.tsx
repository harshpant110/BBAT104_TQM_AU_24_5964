import { Receipt, ReceiptText } from "lucide-react";
import { useParams } from "react-router";
import type { Upi } from "../api";
import { asButton, Button, PdfLink, rupees, Skeleton, UpiCode, when } from "../ui";
import { said, t } from "../words";
import { type Site, type Sums, useGet } from "./data";
import { PayButtons } from "./Order";
import { ColourButton, LanguageChoice } from "./parts";
import { Nothing } from "./Shop";
import { Bill } from "./Sums";

type GuestBill = {
  number: string;
  order: string;
  opened_at: string;
  status: "draft" | "issued" | "cancelled";
  place: string;
  lines: { id: number; name: string; options: { name: string }[]; quantity: number; amount: number }[];
  sums: Sums;
  paid: number;
  due: number;
  can_pay: boolean;
  upi: Upi | null;
};

/** One bill, opened with the code a cashier shows or prints. Whoever has the link needs nothing else. */
export function BillPage({ site }: { site: Site }) {
  const { token = "" } = useParams();
  const path = `/bills/${encodeURIComponent(token)}`;
  const { data: bill, error } = useGet<GuestBill>(path, 4);
  document.title = t("Your bill");
  if (!bill && error) {
    return (
      <Nothing icon={ReceiptText}>
        <p className="text-lg font-medium">{t("This bill link is not available")}</p>
        <p className="text-sm text-muted-foreground">
          {["offline", "server"].includes(error.code) ? error.message : t("Ask the restaurant staff to share the bill again.")}
        </p>
      </Nothing>
    );
  }
  const paid = bill?.status === "issued" && !bill.due;
  const cell = "px-4 py-2 text-end tabular-nums";
  const box = "rounded-2xl border border-border";
  return (
    <div className="min-h-dvh pb-10 text-sm">
      <header className="relative border-b border-border px-5 py-6 text-center max-sm:pt-16 print:border-none">
        <div className="absolute end-3 top-3 flex items-center gap-1 print:hidden">
          <ColourButton />
          <LanguageChoice short />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{site.name}</h1>
        {site.address && <p className="mt-1 text-muted-foreground">{site.address}</p>}
      </header>
      <main className="mx-auto flex max-w-lg flex-col gap-6 px-5 py-6">
        {!bill ? (
          [1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-10 rounded-xl!" />)
        ) : (
          <>
            <div className={`flex items-center justify-between gap-3 p-4 ${box}`}>
              <div>
                <p className="font-medium">{t("Order #{number}", { number: bill.order })}</p>
                <p className="text-xs text-muted-foreground">{[when(bill.opened_at), said(bill.place), bill.number].filter(Boolean).join(" · ")}</p>
              </div>
              <span role="status" className={`rounded-full px-3 py-1 text-xs font-medium ${paid ? "bg-success/10 text-success" : "bg-secondary"}`}>
                {bill.status === "cancelled" ? t("Cancelled") : paid ? t("Paid") : t("Payment pending")}
              </span>
            </div>
            <div className={`overflow-x-auto ${box}`}>
              <table className="w-full">
                <thead className="border-b border-border text-xs text-muted-foreground uppercase">
                  <tr>
                    {[t("Item"), t("Qty"), t("Price"), t("Amount")].map((head, n) => (
                      <th key={head} className={n ? cell : "px-4 py-2 text-start"}>
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bill.lines.map((line) => (
                    <tr key={line.id} className="border-b border-border last:border-none">
                      <td className="px-4 py-2">
                        {line.name}
                        {line.options.map(({ name }) => (
                          <span key={name} className="block text-xs text-muted-foreground">
                            + {name}
                          </span>
                        ))}
                      </td>
                      <td className={`${cell} text-muted-foreground`}>{line.quantity}</td>
                      <td className={`${cell} px-2! text-muted-foreground`}>{rupees(line.amount / line.quantity)}</td>
                      <td className={cell}>{rupees(line.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Bill sums={bill.sums} label={paid ? t("Grand total") : t("Total due")} className={`p-4 ${box}`}>
              {bill.paid > 0 && (
                <>
                  <div className="flex justify-between">
                    <dt>{t("Paid")}</dt>
                    <dd>{rupees(bill.paid)}</dd>
                  </div>
                  <div className="flex justify-between text-base font-semibold text-foreground">
                    <dt>{t("Balance due")}</dt>
                    <dd>{rupees(bill.due)}</dd>
                  </div>
                </>
              )}
            </Bill>
            {bill.status === "draft" && (
              <p role="status" className="text-center text-muted-foreground">
                {t("You can pay as soon as our staff finish the bill.")}
              </p>
            )}
            {bill.can_pay && (
              <div className="print:hidden">
                <PayButtons path={path} look={`${asButton("main", "large")} h-11! flex-1`} />
              </div>
            )}
            {bill.upi && (
              <div className={`grid gap-3 p-4 print:hidden ${box}`}>
                <a href={bill.upi.link} className="flex items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-3 font-medium text-primary-foreground">
                  <Receipt className="size-4" aria-hidden /> {t("Pay {amount} via UPI", { amount: rupees(bill.due) })}
                </a>
                <UpiCode upi={bill.upi} />
                <p className="text-center text-muted-foreground">{t("Show our staff that you paid. They check it and close the bill.")}</p>
              </div>
            )}
            <Button className="h-11! print:hidden" onClick={() => print()}>
              {t("Print / Save as PDF")}
            </Button>
            {bill.status !== "draft" && (
              <p className="text-center print:hidden">
                <PdfLink path={`site${path}/bill.pdf`}>{t("Bill as a PDF")}</PdfLink>
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
