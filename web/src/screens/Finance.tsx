import { amend, call } from "../api";
import { useAct, useLive } from "../live";
import { useSession } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Check, Field, Form, inRupees, Loading, MoneyField, paise, Skeleton } from "../ui";
import { t } from "../words";
import { Box } from "./Settings";

type Rules = {
  cash_needs_till: boolean;
  refund_limit: number;
  most_discount_percent: string;
  discount_needs_reason: boolean;
  cancel_limit: number;
  expense_limit: number;
  upi_address: string;
  upi_name: string;
  day_starts_at: number;
  owner_approves_discount_percent: string | null;
  owner_approves_refund: number | null;
  owner_approves_expense: number | null;
  owner_approves_prices: boolean;
};
type Service = { round_to_rupee: boolean };
type Stock = { use_soon_days: number; price_rise_percent: string; batch_costs: boolean };
type Watch = {
  watch_discount_percent: string | null;
  watch_cancels: number | null;
  watch_till_difference: number | null;
  watch_refund: number | null;
  watch_expense_rise: number | null;
  sales_target: number | null;
};

const percent = (value: string | null) => (value === null ? "" : Number(value));
/** An amount, or nothing. What is not an amount is refused by the server. */
const some = (value?: string) => (value ? (paise(value) ?? -1) : null);
const two = "grid grid-cols-1 items-start gap-4 sm:grid-cols-2";

/** Settings, finance: how far staff may go alone, and where UPI payments go. */
export function FinanceScreen() {
  const { data, error } = useLive<{ rules: Rules }>("money-rules");
  const { restaurant } = useSession().data!;
  const save = useAct(
    (values: Record<string, string>) =>
      amend("money-rules", {
        most_discount_percent: Number(values.most_discount_percent) || 0,
        discount_needs_reason: "discount_needs_reason" in values,
        cash_needs_till: "cash_needs_till" in values,
        refund_limit: paise(values.refund_limit || "0"),
        cancel_limit: paise(values.cancel_limit || "0"),
        upi_address: values.upi_address,
        upi_name: values.upi_name,
      }),
    () => say(t("Saved")),
  );
  if (error) return <Loading error={error} />;
  if (!data) return <Skeleton className="h-72" />;
  const { rules } = data;
  return (
    <>
      <Box title={t("Discounts, refunds and payments")}>
        <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
          <div className={two}>
            <Field
              label={t("Highest cashier discount (%)")}
              name="most_discount_percent"
              type="number"
              min={0}
              max={100}
              step={0.01}
              defaultValue={Number(rules.most_discount_percent)}
              error={save.error}
              hint={t("100 means no limit. Whoever may approve requests can go higher.")}
            />
            <div className="sm:pt-6">
              <Check name="discount_needs_reason" label={t("Require a reason for every discount")} defaultChecked={rules.discount_needs_reason} />
            </div>
            <div className="sm:col-span-2">
              <Check name="cash_needs_till" label={t("Cash can only be taken inside an open till shift")} defaultChecked={rules.cash_needs_till} />
            </div>
          </div>
          <div className={two}>
            <Field
              label={t("Refunds without approval, up to")}
              name="refund_limit"
              inputMode="decimal"
              defaultValue={rules.refund_limit / 100}
              error={save.error}
              hint={t("A larger refund needs a manager’s approval at the till. 0 means every refund by a cashier needs approval.")}
            />
            <Field
              label={t("Cancellations without approval, up to")}
              name="cancel_limit"
              inputMode="decimal"
              defaultValue={rules.cancel_limit / 100}
              error={save.error}
              hint={t("Cancelling a bill worth more than this needs a manager’s approval. 0 means every cancellation needs approval.")}
            />
          </div>
          <div className={two}>
            <Field
              label={t("UPI id")}
              name="upi_address"
              placeholder="name@okbank"
              defaultValue={rules.upi_address}
              maxLength={100}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              error={save.error}
              hint={t(
                "Your UPI id (VPA), like name@bank. Shown as a scannable QR at checkout, on receipts and on the customer display, with the exact bill amount filled in. Payment is not confirmed automatically: check your bank app, then mark the bill paid.",
              )}
            />
            <Field
              label={t("QR payee name")}
              name="upi_name"
              placeholder={restaurant ?? ""}
              defaultValue={rules.upi_name}
              maxLength={60}
              autoComplete="off"
              error={save.error}
            />
          </div>
          <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save")}
          </Button>
        </Form>
      </Box>
      <details>
        <summary className="cursor-pointer text-sm text-muted-foreground">{t("More details")}</summary>
        <div className="mt-4">
          <More rules={rules} />
        </div>
      </details>
    </>
  );
}

/** Rules most restaurants leave as they are, and what the Owner wants to hear about. */
function More({ rules }: { rules: Rules }) {
  const service = useLive<Service>("service-settings").data;
  const stock = useLive<Stock>("stock/rules").data;
  const watch = useLive<Watch>("watch-rules").data;
  const save = useAct(
    async (v: Record<string, string>) => {
      await amend("money-rules", {
        owner_approves_discount_percent: v.owner_approves_discount_percent || null,
        owner_approves_refund: some(v.owner_approves_refund),
        owner_approves_expense: some(v.owner_approves_expense),
        owner_approves_prices: "owner_approves_prices" in v,
        expense_limit: some(v.expense_limit) ?? 0,
        day_starts_at: v.day_starts_at,
      });
      await amend("service-settings", { round_to_rupee: "round_to_rupee" in v });
      await call("PUT", "stock/rules", { use_soon_days: v.use_soon_days, price_rise_percent: v.price_rise_percent || 0, batch_costs: "batch_costs" in v });
      await call("PUT", "watch-rules", {
        watch_discount_percent: v.watch_discount_percent || null,
        watch_cancels: v.watch_cancels || null,
        watch_expense_rise: v.watch_expense_rise || null,
        watch_till_difference: some(v.watch_till_difference),
        watch_refund: some(v.watch_refund),
        sales_target: some(v.sales_target),
      });
    },
    () => say(t("Saved")),
  );
  if (!service || !stock || !watch) return <Skeleton className="h-72" />;
  const { error } = save;
  return (
    <Form className="flex flex-col gap-6" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
      <Box title={t("What you approve yourself")} about={t("Leave a field empty to let Managers decide.")}>
        <div className={two}>
          <Field
            label={t("Discounts above (% of the bill)")}
            name="owner_approves_discount_percent"
            inputMode="decimal"
            defaultValue={percent(rules.owner_approves_discount_percent)}
            error={error}
          />
          <MoneyField label={t("Refunds above")} name="owner_approves_refund" defaultValue={inRupees(rules.owner_approves_refund)} error={error} />
          <MoneyField label={t("Expenses above")} name="owner_approves_expense" defaultValue={inRupees(rules.owner_approves_expense)} error={error} />
          <MoneyField
            label={t("Expenses a cashier may write down alone, per day")}
            name="expense_limit"
            defaultValue={inRupees(rules.expense_limit || null)}
            error={error}
          />
        </div>
        <Check
          name="owner_approves_prices"
          label={t("New menu prices wait for my approval")}
          hint={t("The old price counts until then.")}
          defaultChecked={rules.owner_approves_prices}
        />
      </Box>
      <Box title={t("Bills and stock")}>
        <div className={two}>
          <Field
            label={t("A working day starts at this hour")}
            name="day_starts_at"
            type="number"
            min={0}
            max={8}
            defaultValue={rules.day_starts_at}
            error={error}
            hint={t("With 4, a bill at 1 in the night belongs to the evening before.")}
          />
          <Field
            label={t("List stock to use up within (days)")}
            name="use_soon_days"
            type="number"
            min={0}
            max={365}
            defaultValue={stock.use_soon_days}
            error={error}
          />
          <Field
            label={t("A purchase price stands out when it rises more than (%)")}
            name="price_rise_percent"
            inputMode="decimal"
            defaultValue={Number(stock.price_rise_percent)}
            error={error}
          />
        </div>
        <Check name="round_to_rupee" label={t("Round bills to a whole rupee")} defaultChecked={service.round_to_rupee} />
        <Check
          name="batch_costs"
          label={t("Count labour, gas and packing in what a batch costs")}
          hint={t("A batch then needs the cost of every ingredient before it can be posted.")}
          defaultChecked={stock.batch_costs}
        />
      </Box>
      <Box
        title={t("Tell me about")}
        about={t("You get a message and a line on your first page. Nobody is stopped by this. Leave a field empty to hear nothing about it.")}
      >
        <div className={two}>
          <Field
            label={t("Discounts from (% of a bill)")}
            name="watch_discount_percent"
            inputMode="decimal"
            defaultValue={percent(watch.watch_discount_percent)}
            error={error}
          />
          <MoneyField label={t("Refunds from")} name="watch_refund" defaultValue={inRupees(watch.watch_refund)} error={error} />
          <Field
            label={t("Dishes and bills cancelled by one person in a day, from")}
            name="watch_cancels"
            type="number"
            min={1}
            max={1000}
            defaultValue={watch.watch_cancels ?? ""}
            error={error}
          />
          <MoneyField label={t("Till differences from")} name="watch_till_difference" defaultValue={inRupees(watch.watch_till_difference)} error={error} />
          <Field
            label={t("Expenses of a category that rise by (%)")}
            name="watch_expense_rise"
            type="number"
            min={1}
            max={1000}
            defaultValue={watch.watch_expense_rise ?? ""}
            error={error}
            hint={t("Against the average of the three months before.")}
          />
          <MoneyField
            label={t("Sales target for a day")}
            name="sales_target"
            defaultValue={inRupees(watch.sales_target)}
            error={error}
            hint={t("Revenue before GST. You hear when it is reached, and the next day when it was not.")}
          />
        </div>
      </Box>
      <Button type="submit" kind="main" className="self-start" disabled={save.isPending}>
        {save.isPending ? t("Saving…") : t("Save")}
      </Button>
    </Form>
  );
}
