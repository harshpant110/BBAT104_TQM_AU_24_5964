import { useState } from "react";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Actions, Button, Dialog, Form, Loading, PageHead, post, Problem, Segments } from "../ui";

type Card = { id: number; name: string; section: string; link: string; qr: string };
type Cards = { restaurant: string; table_ordering: boolean; menu: { link: string; qr: string }; tables: Card[] };

/** To print and put on the tables. */
export function QrScreen() {
  const me = useMe();
  const { data, error } = useLive<Cards>("table-cards");
  const [which, setWhich] = useState<"tables" | "menu">("tables");
  const [renewing, setRenewing] = useState<Card | null>(null);
  const close = () => setRenewing(null);
  const renew = useAct(() => post(`tables/${renewing!.id}/new-code`), close);
  if (!data) return <Loading error={error} />;
  const paper = "break-inside-avoid rounded-lg bg-white p-5 text-center text-black print:border print:border-dashed print:border-neutral-400";
  return (
    <>
      <div className="print:hidden">
        <PageHead title="QR codes">
          <Button kind="main" onClick={() => print()}>
            Print
          </Button>
        </PageHead>
        <div className="mb-4 max-w-md">
          <Segments
            label="Which codes"
            value={which}
            onChange={setWhich}
            options={[
              { value: "tables", name: "For each table", count: data.tables.length },
              { value: "menu", name: "Only the menu" },
            ]}
          />
        </div>
        <p className="mb-6 max-w-2xl text-quiet">
          {which === "menu"
            ? "Opens the menu. It is the same everywhere, for example for a window or a flyer."
            : data.table_ordering
              ? "Every table has its own code. After your waiter opens the table, guests scan it to order and pay on their phone."
              : `Every table has its own code. Guests read the menu with it. ${me.permissions.includes("edit_restaurant") ? "Switch on ordering at the table under Online ordering." : "The Owner can switch on ordering at the table."}`}
        </p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-4 print:grid-cols-3">
        {which === "menu" ? (
          <li className={paper}>
            <p className="text-lg font-semibold">{data.restaurant}</p>
            <img src={data.menu.qr} alt={`Code for ${data.menu.link}`} className="my-3 w-full" />
            <p className="font-medium">Scan to see our menu</p>
          </li>
        ) : (
          data.tables.map((table) => (
            <li key={table.id} className="grid content-start gap-2">
              <div className={paper}>
                <p className="font-semibold">{data.restaurant}</p>
                <img src={table.qr} alt={`Code for table ${table.name}`} className="my-3 w-full" />
                <p className="text-2xl font-bold">Table {table.name}</p>
                <p>{data.table_ordering ? "Scan to order and pay" : "Scan to see our menu"}</p>
              </div>
              {me.permissions.includes("manage_tables") && (
                <button type="button" onClick={() => setRenewing(table)} className="min-h-11 text-quiet underline print:hidden">
                  New code for table {table.name}
                </button>
              )}
            </li>
          ))
        )}
      </ul>
      {data.tables.length === 0 && which === "tables" && <p className="text-quiet print:hidden">Add tables first, under Tables.</p>}
      {renewing && (
        <Dialog title={`New code for table ${renewing.name}?`} onClose={close}>
          <Form className="grid gap-4" onSubmit={() => renew.mutate()}>
            <p>The printed code stops working at once, for example after someone took the card home. Print the new one and put it on the table.</p>
            <Problem error={renew.error} />
            <Actions onClose={close} busy={renew.isPending} label="Make a new code" kind="danger" />
          </Form>
        </Dialog>
      )}
    </>
  );
}
