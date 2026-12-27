import { useNavigate, useParams } from "react-router";
import { Button, Loading, METHODS, Problem, rupees } from "../ui";
import { post, useAct, useGet } from "./data";
import { Page } from "./SiteApp";

type Practice = { amount: number; method: "upi" | "card"; status: string; order_id: number };

/** Stands in for the payment provider on a demo server. No money moves. */
export function PracticePage() {
  const { key } = useParams();
  const go = useNavigate();
  const { data, error } = useGet<Practice>(`/practice/${key}`);
  const answer = useAct(
    (pay: boolean) => post<{ order_id: number }>(`/practice/${key}`, { pay }),
    ({ order_id }) => go(`/orders/${order_id}`, { replace: true }),
  );
  if (!data)
    return (
      <Page title="Practice payment">
        <Loading error={error} />
      </Page>
    );
  return (
    <Page title="Practice payment">
      <p className="mb-6 max-w-md">This demo server has no real payment provider. Choose what the bank should answer. No money moves.</p>
      <div className="max-w-md rounded-lg border border-dashed border-primary p-5">
        <p className="mb-4 text-3xl font-semibold tabular-nums">{rupees(data.amount)}</p>
        <p className="mb-5 text-muted-foreground">By {METHODS[data.method]}</p>
        {data.status === "open" ? (
          <div className="flex flex-wrap gap-2">
            <Button kind="main" disabled={answer.isPending} onClick={() => answer.mutate(true)}>
              The payment works
            </Button>
            <Button disabled={answer.isPending} onClick={() => answer.mutate(false)}>
              The payment fails
            </Button>
          </div>
        ) : (
          <Button onClick={() => go(`/orders/${data.order_id}`)}>Back to the order</Button>
        )}
        <Problem error={answer.error} />
      </div>
    </Page>
  );
}
