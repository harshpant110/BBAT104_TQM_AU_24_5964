import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Button, Card, Form, Mark, post, Skeleton } from "../ui";
import { t } from "../words";

type Way = "asks" | "station";
type Buzzer = {
  id: number;
  table_id: number | null;
  table: string;
  name: string;
  number: string;
  way: Way;
  address: string;
  code: string;
  is_on: boolean;
  state: "ringing" | "ready" | "lost";
  link: string;
};
type Setup = { buzzers: Buzzer[]; tables: { id: number; name: string }[] };

const choice = "control h-9! px-2! text-base not-dark:bg-transparent md:text-sm";

/** What rings on a table when its food is ready. */
export function BuzzersScreen() {
  const { data } = useLive<Setup>("buzzers", { every: 5 });
  const [way, setWay] = useState<Way>("asks");
  const [name, setName] = useState("");
  const [turn, setTurn] = useState(0);
  const add = useAct(
    ({ table_id, ...values }: Record<string, string>) => post("buzzers", { ...values, table_id: Number(table_id) || null }),
    () => {
      setName("");
      setTurn(turn + 1);
      say(t("Buzzer added"));
    },
  );
  const taken = new Set(data?.buzzers.map((buzzer) => buzzer.table_id));
  const free = data?.tables.filter((table) => !taken.has(table.id)) ?? [];
  return (
    <>
      <Card className="text-muted-foreground [&_b]:font-bold [&_b]:text-foreground">
        <p>
          <b>{t("Which hardware?")}</b> {t("Not decided yet. Two ways to connect a buzzer are built so the real devices can be wired in once they are tested:")}
        </p>
        <ul className="flex list-disc flex-col gap-1 ps-5">
          <li>
            <b>{t("Simulated / polling device:")}</b>{" "}
            {t(
              "the buzzer (or an old phone with the page of the buzzer open) asks the server “is there a page for me?” with its own token every few seconds and acknowledges it. Needs a device that can make HTTP requests.",
            )}
          </li>
          <li>
            <b>{t("Webhook base station:")}</b> {t("the server POSTs a JSON call to an address you give it, signed with a secret (HMAC-SHA256 in the")}{" "}
            <code>X-Signature</code> {t("header). For a base station or small gateway that then drives the buzzers by radio.")}
          </li>
        </ul>
        <p>{t("Nothing here claims to work with a particular buzzer product until it has been tested on the real devices.")}</p>
      </Card>
      <Card>
        <Form key={turn} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={(values) => add.mutate(values)}>
          <input
            name="name"
            className="control"
            aria-label={t("Name")}
            placeholder={t("Name, e.g. Buzzer 7")}
            maxLength={60}
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <input
            name="number"
            className="control"
            aria-label={t("Printed number")}
            placeholder={t("Number printed on it (optional)")}
            maxLength={20}
            autoComplete="off"
          />
          <select name="table_id" className={choice} aria-label={t("Table")}>
            <option value="">{t("Table: choose later")}</option>
            {free.map((table) => (
              <option key={table.id} value={table.id}>
                {table.name}
              </option>
            ))}
          </select>
          <select name="way" className={choice} aria-label={t("How it connects")} value={way} onChange={(event) => setWay(event.target.value as Way)}>
            <option value="asks">{t("Polling device / simulator")}</option>
            <option value="station">{t("Webhook to a base station")}</option>
          </select>
          {way === "station" && (
            <>
              <input
                name="address"
                className="control"
                aria-label={t("Base station URL")}
                placeholder="http://192.168.1.50/page"
                maxLength={130}
                autoComplete="off"
              />
              <input
                name="secret"
                className="control"
                aria-label={t("Signing secret")}
                placeholder={t("Secret (optional)")}
                maxLength={32}
                autoComplete="off"
              />
            </>
          )}
          <Button type="submit" kind="main" className="justify-self-start" disabled={!name.trim() || add.isPending}>
            {t("Add buzzer")}
          </Button>
          {add.error && (
            <p role="alert" className="text-destructive sm:col-span-3">
              {Object.values(add.error.fields)[0] ?? add.error.message}
            </p>
          )}
        </Form>
      </Card>
      {!data ? (
        <Skeleton className="h-32 rounded-xl!" />
      ) : data.buzzers.length ? (
        <div className="flex flex-col gap-3">
          {data.buzzers.map((buzzer) => (
            <OneBuzzer key={buzzer.id} buzzer={buzzer} tables={data.tables.filter((table) => table.id === buzzer.table_id || !taken.has(table.id))} />
          ))}
        </div>
      ) : (
        <Card className="py-10! text-center text-muted-foreground">{t("No buzzers yet.")}</Card>
      )}
    </>
  );
}

function OneBuzzer({ buzzer, tables }: { buzzer: Buzzer; tables: Setup["tables"] }) {
  const { id, name, number, table_id, way, address, is_on, state } = buzzer;
  const path = `buzzers/${id}`;
  const change = useAct((some: Partial<Buzzer>) => call("PUT", path, { name, number, table_id, way, address, is_on, ...some }));
  const test = useAct(
    () => post(`${path}/test`),
    () => say(t("Test call sent")),
  );
  const remove = useAct(() => call("DELETE", path));
  return (
    <Card className="gap-2!">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">
          {name}
          {number && ` · #${number}`}
        </span>
        <Mark tone="quiet">{way === "station" ? t("Webhook") : t("Polling")}</Mark>
        {way === "asks" && (state === "lost" ? <Mark tone="bad">{t("Offline")}</Mark> : <Mark tone="accent">{t("Online")}</Mark>)}
        {state === "ringing" && <Mark tone="quiet">{t("Paging now")}</Mark>}
        {!is_on && <Mark tone="quiet">{t("Switched off")}</Mark>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${choice} max-w-56`}
          aria-label={t("Table for {name}", { name })}
          value={table_id ?? ""}
          disabled={change.isPending}
          onChange={(event) => change.mutate({ table_id: Number(event.target.value) || null }, { onError: sayWhy })}
        >
          <option value="">{t("No table")}</option>
          {tables.map((table) => (
            <option key={table.id} value={table.id}>
              {table.name}
            </option>
          ))}
        </select>
        <Button size="small" disabled={!is_on || test.isPending} onClick={() => test.mutate(undefined, { onError: sayWhy })}>
          {t("Test call")}
        </Button>
        <Button size="small" disabled={change.isPending} onClick={() => change.mutate({ is_on: !is_on }, { onError: sayWhy })}>
          {is_on ? t("Switch off") : t("Switch on")}
        </Button>
        <Button
          size="small"
          kind="danger"
          disabled={remove.isPending}
          onClick={() => confirm(t("Delete {name}?", { name })) && remove.mutate(undefined, { onError: sayWhy })}
        >
          {t("Delete")}
        </Button>
      </div>
      {way === "asks" ? (
        <p className="text-xs text-muted-foreground">
          {t("Device token (keep private):")} <code className="select-all">{buzzer.code}</code>{" "}
          <a href={buzzer.link} target="_blank" rel="noreferrer" className="underline">
            {t("Open its page")}
          </a>
        </p>
      ) : (
        <p className="truncate text-xs text-muted-foreground">
          {t("Calls go to {address}", { address: `http://${address}` })} {t("(signed)")} · {t("Secret:")} <code className="select-all">{buzzer.code}</code>
        </p>
      )}
    </Card>
  );
}
