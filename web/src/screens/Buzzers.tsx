import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, when } from "../ui";
import { t } from "../words";

type Buzzer = { id: number; table_id: number; table: string; name: string; number: string; way: "asks" | "station"; address: string; code: string; is_on: boolean; state: "ringing" | "ready" | "lost"; seen_at: string | null; link: string; qr: string };
type Setup = { buzzers: Buzzer[]; tables: { id: number; name: string }[] };

/** What rings on a table when its food is ready. */
export function BuzzersScreen() {
  const { data, error } = useLive<Setup>("buzzers", { every: 10 });
  const [open, setOpen] = useState<number | "new" | null>(null);
  const test = useAct((id: number) => post(`buzzers/${id}/test`));
  if (!data) return <Loading error={error} />;
  const free = data.tables.filter((table) => !data.buzzers.some((buzzer) => buzzer.table_id === table.id));
  const chosen = data.buzzers.find((one) => one.id === open) ?? null;
  return (
    <>
      <PageHead title={t("Buzzers")}>
        <Button kind="main" disabled={!free.length} onClick={() => setOpen("new")}>
          {t("Add a buzzer")}
        </Button>
      </PageHead>
      <p className="mb-6 max-w-2xl text-quiet">
        {t("The kitchen calls a table from a ticket that is ready, and its buzzer rings until the guests press it, the food is served, or ten minutes have passed. An old phone or tablet can be a buzzer.")}
      </p>
      <Problem error={test.error} />
      {data.buzzers.length === 0 ? (
        <p className="text-quiet">{t("No buzzer yet.")}</p>
      ) : (
        <ul className="max-w-3xl divide-y divide-line rounded-lg border border-line bg-panel">
          {data.buzzers.map((buzzer) => (
            <li key={buzzer.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span>
                <span className="font-semibold">{t("Table {table}", { table: buzzer.table })}</span> {[buzzer.number && t("No. {number}", { number: buzzer.number }), buzzer.name].filter(Boolean).join(", ")}{" "}
                {!buzzer.is_on ? <Mark tone="quiet">{t("Off")}</Mark> : buzzer.state === "ringing" ? <Mark tone="accent">{t("Ringing")}</Mark> : buzzer.state === "lost" ? <Mark tone={buzzer.seen_at ? "bad" : "quiet"}>{buzzer.seen_at ? t("Does not answer") : t("Not connected yet")}</Mark> : <Mark tone="good">{t("Ready")}</Mark>}
                <span className="block text-base text-quiet">
                  {buzzer.way === "station" ? t("Base station at {address}", { address: buzzer.address }) : t("Asks by itself")}
                  {buzzer.seen_at ? t(", last heard {seen_at}", { seen_at: when(buzzer.seen_at) }) : ""}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                <Button disabled={!buzzer.is_on || test.isPending} aria-label={t("Ring table {table} as a test", { table: buzzer.table })} onClick={() => test.mutate(buzzer.id)}>
                  {t("Test")}
                </Button>
                <Button aria-label={t("Change the buzzer of table {table}", { table: buzzer.table })} onClick={() => setOpen(buzzer.id)}>
                  {t("Change")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {open !== null && (open === "new" || chosen) && <BuzzerForm key={open} buzzer={chosen} tables={data.tables.filter((table) => free.includes(table) || table.id === chosen?.table_id)} onClose={() => setOpen(null)} onAdded={setOpen} />}
    </>
  );
}

function BuzzerForm({ buzzer, tables, onClose, onAdded }: { buzzer: Buzzer | null; tables: Setup["tables"]; onClose: () => void; onAdded: (id: number) => void }) {
  const [way, setWay] = useState(buzzer?.way ?? "asks");
  const save = useAct(
    (values: Record<string, string>) => {
      const body = { table_id: Number(values.table_id), name: values.name, number: values.number, way, address: values.address ?? "", is_on: !buzzer || "is_on" in values };
      return buzzer ? call<Setup>("PUT", `buzzers/${buzzer.id}`, body) : post<Setup>("buzzers", body);
    },
    (found) => (buzzer ? onClose() : onAdded(Math.max(...found.buzzers.map((one) => one.id)))), // a new one has a code to show
  );
  const renew = useAct(() => post(`buzzers/${buzzer!.id}/new-code`));
  const remove = useAct(() => call("DELETE", `buzzers/${buzzer!.id}`), onClose);
  return (
    <Dialog title={buzzer ? t("Buzzer of table {table}", { table: buzzer.table }) : t("Add a buzzer")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        {buzzer?.way === "asks" && way === "asks" && (
          <div className="grid justify-items-center gap-2 text-center">
            <img src={buzzer.qr} alt={t("Code with the address of this buzzer")} className="w-44 rounded-lg bg-white p-2" />
            <p>
              {t("Open this address on the phone or tablet of the table:")}
              <a href={buzzer.link} target="_blank" rel="noreferrer" className="block break-all text-accent underline">
                {buzzer.link}
              </a>
            </p>
          </div>
        )}
        {buzzer && (
          <div className="grid gap-2 rounded-lg border border-line p-3 text-base">
            <p>
              {t("For a device or a base station, its secret code is")} <code className="break-all">{buzzer.code}</code>{t(". The README says what they send and get.")}
            </p>
            <Button className="justify-self-start" disabled={renew.isPending} onClick={() => renew.mutate()}>
              {t("New code, the old one stops")}
            </Button>
          </div>
        )}
        <Choice label={t("Table")} name="table_id" defaultValue={buzzer?.table_id} error={save.error}>
          {tables.map((table) => (
            <option key={table.id} value={table.id}>
              {t("Table {name}", { name: table.name })}
            </option>
          ))}
        </Choice>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Number on it (optional)")} name="number" defaultValue={buzzer?.number} maxLength={10} autoComplete="off" error={save.error} />
          <Field label={t("Name (optional)")} name="name" defaultValue={buzzer?.name} maxLength={40} autoComplete="off" error={save.error} />
        </div>
        <Choice label={t("Kind")} name="way" value={way} onChange={(event) => setWay(event.target.value as "asks" | "station")}>
          <option value="asks">{t("A phone, a tablet or a device with Wi-Fi")}</option>
          <option value="station">{t("A buzzer that hangs on a base station")}</option>
        </Choice>
        {way === "station" && <Field label={t("Address of the base station")} name="address" defaultValue={buzzer?.address} maxLength={30} autoComplete="off" error={save.error} hint={t("Inside your own network, such as 192.168.1.60.")} />}
        {buzzer && <Check name="is_on" label={t("Switched on")} defaultChecked={buzzer.is_on} />}
        <Problem error={save.error ?? renew.error ?? remove.error} />
        <Actions onClose={onClose} busy={save.isPending} label={buzzer ? t("Save") : t("Add")} />
        {buzzer && (
          <Button kind="danger" className="justify-self-start" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Remove this buzzer")}
          </Button>
        )}
      </Form>
    </Dialog>
  );
}

