import { useSearchParams } from "react-router";
import { Button, Choice, dayName, Field, Form, Problem } from "../ui";
import { dateOf, t } from "../words";
import { post, useAct, useGet } from "./data";
import { Page } from "./SiteApp";

type Issue = { id: number; kind_name: string; text: string; at: string; order_id: number | null; solved_at: string | null; answer: string };
const KINDS = { food: "Food or drink", service: "Service", bill: "Bill or payment", booking: "Booking", other: "Something else" };

export function IssuePage() {
  const [search] = useSearchParams();
  const order = Number(search.get("order")) || null;
  const mine = useGet<{ issues: Issue[] }>("/issues", 30);
  const send = useAct((values: Record<string, string>) => post("/issues", { ...values, order_id: order }));
  return (
    <Page title={t("Something went wrong?")}>
      {send.isSuccess ? (
        <p role="status" className="text-lg">
          {t("Thank you for telling us. We look into it. Our answer will be on this page.")}
        </p>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => send.mutate(values)}>
          <p>{order ? t("Tell us what happened with order {id}.", { id: order }) : t("Tell us what happened.")}</p>
          <Choice label={t("What is it about?")} name="kind" error={send.error}>
            {Object.entries(KINDS).map(([code, name]) => (
              <option key={code} value={code}>
                {t(name)}
              </option>
            ))}
          </Choice>
          <div>
            <label htmlFor="text" className="mb-1 block font-medium">
              {t("What happened?")}
            </label>
            <textarea id="text" name="text" rows={5} maxLength={1000} className="control py-2" aria-invalid={send.error?.fields.text ? true : undefined} />
            {send.error?.fields.text && <p className="mt-1 text-destructive">{send.error.fields.text}</p>}
          </div>
          <Field label={t("Your name (optional)")} name="name" autoComplete="name" error={send.error} />
          <Field label={t("Phone or email (optional)")} name="contact" error={send.error} hint={t("If you want us to get back to you.")} />
          <Problem error={send.error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={send.isPending}>
            {t("Send")}
          </Button>
        </Form>
      )}
      {mine.data && mine.data.issues.length > 0 && (
        <section className="mt-12">
          <h2 className="mb-3">{t("What you told us")}</h2>
          <ul className="grid gap-4">
            {mine.data.issues.map((issue) => (
              <li key={issue.id} className="rounded-lg border border-border p-4">
                <p className="text-muted-foreground">
                  {t(issue.kind_name)}, {dayName(dateOf(issue.at))}
                </p>
                <p className="whitespace-pre-line">{issue.text}</p>
                <p className="mt-2 font-medium">{issue.solved_at ? t("Our answer: {text}", { text: issue.answer }) : t("We are looking into it.")}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}
