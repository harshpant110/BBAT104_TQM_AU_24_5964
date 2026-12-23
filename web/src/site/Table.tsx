import { useEffect, useRef } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Button, Field, Form, Loading, Problem } from "../ui";
import { t } from "../words";
import { post, useAct, useGet } from "./data";
import { plainLink } from "./Home";
import { Page } from "./SiteApp";

type Table = { table: string; state: "off" | "closed" | "open" | "joined"; needs_code: boolean; opens: boolean; order_id: number | null };

/** Where a tag on the table leads. Every tap has its own proof in the address, which is good once. */
export function TagPage() {
  const { code } = useParams();
  const [search] = useSearchParams();
  const go = useNavigate();
  const tap = useAct<void, { table_code: string }>(() => post(`/tags/${code}/tap`, { who: search.get("e") ?? "", proof: search.get("c") ?? "" }), (found) => go(`/t/${found.table_code}`, { replace: true }));
  const { mutate } = tap;
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    mutate();
  }, [mutate]);
  return (
    <Page title={t("Your table")}>
      {tap.error ? (
        <>
          <p role="alert" className="mb-5 text-lg">
            {tap.error.message}
          </p>
          <Link to="/menu" className={plainLink}>
            {t("See the menu")}
          </Link>
        </>
      ) : (
        <Loading />
      )}
    </Page>
  );
}

/** Where the code on the table leads. The printed code only says which table it is; joining it is the step that counts. */
export function JoinPage() {
  const { code } = useParams();
  const [search] = useSearchParams();
  const key = search.get("k") ?? "";
  const go = useNavigate();
  const { data: table, error } = useGet<Table>(`/tables/${code}`, 5);
  const join = useAct<Record<string, string>, { order_id: number }>((values) => post(`/tables/${code}/join`, { key, ...values }), () => go("/menu", { replace: true }));
  const joined = table?.state === "joined" || table?.opens;
  useEffect(() => {
    if (joined) go("/menu", { replace: true });
  }, [joined, go]);
  if (!table) return <Page title={t("Your table")}><Loading error={error} /></Page>;
  const title = t("Table {name}", { name: table.table });
  const menu = (
    <Link to="/menu" className={plainLink}>
      {t("See the menu")}
    </Link>
  );
  if (table.state === "off") {
    return (
      <Page title={title}>
        <p className="mb-5 text-lg">{t("Welcome. Please order with your waiter.")}</p>
        {menu}
      </Page>
    );
  }
  if (table.state === "closed") {
    return (
      <Page title={title}>
        <p className="mb-5 text-lg" role="status">
          {t("Welcome. Your waiter opens the table for you, then you can order here. This page notices it by itself.")}
        </p>
        {menu}
      </Page>
    );
  }
  const needsCode = (table.needs_code && !key) || Boolean(join.error?.fields.code) || join.error?.code === "needs_code";
  return (
    <Page title={title}>
      <Form className="grid max-w-md gap-4" onSubmit={(values) => join.mutate(values)}>
        <p className="text-lg">{needsCode ? t("Someone at your table has already joined. They see a code on their order page, and your waiter has it too.") : t("Order from your phone. Everyone at the table shares one order and one bill.")}</p>
        <Field label={t("Your first name")} name="name" maxLength={60} autoComplete="given-name" error={join.error} hint={t("So your table and your waiter know who ordered.")} />
        {needsCode && <Field label={t("Code of the table")} name="code" maxLength={12} autoComplete="off" autoCapitalize="characters" className="control text-xl tracking-[0.2em] uppercase" error={join.error} />}
        <Problem error={join.error} />
        <Button type="submit" kind="main" className="justify-self-start text-lg" disabled={join.isPending}>
          {t("Join the table")}
        </Button>
      </Form>
    </Page>
  );
}
