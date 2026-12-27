import { useState } from "react";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { say } from "../toast";
import { Actions, Button, Card, Dialog, Form, Loading, Problem, post } from "../ui";
import { t } from "../words";

type Code = { link: string; qr: string };
type Cards = { menu: Code; tables: (Code & { id: number; name: string; section: string })[] };

/** One card for every table, to print. The same link goes on a simple NFC card. */
export function QrScreen() {
  const mayRenew = useMe().permissions.includes("manage_tables");
  const { data, error } = useLive<Cards>("table-cards");
  const [renewing, setRenewing] = useState<Cards["tables"][number] | null>(null);
  const close = () => setRenewing(null);
  const renew = useAct(() => post(`tables/${renewing!.id}/new-code`), close);
  if (!data) return <Loading error={error} />;
  const copy = (link: string) => void navigator.clipboard?.writeText(link).then(() => say(t("Link copied")));
  const card = ({ link, qr }: Code, name: string, place: string, below: string) => (
    <Card className="items-center text-center">
      <p className="text-xl font-semibold">{name}</p>
      <p className="text-xs text-muted-foreground">{place}</p>
      <img src={qr} alt={t("Code for {link}", { link })} className="size-41 rounded-xl bg-white" />
      <p>{below}</p>
      <div className="flex w-full items-center gap-1 print:hidden">
        <input
          readOnly
          value={link}
          aria-label={t("Link for {name}", { name })}
          onFocus={(event) => event.currentTarget.select()}
          className="min-h-0! min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 py-1 text-xs"
        />
        <Button size="small" className="h-6! rounded-md! px-2! text-xs!" onClick={() => copy(link)}>
          {t("Copy")}
        </Button>
      </div>
    </Card>
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-[32px] leading-normal">{t("Table cards")}</h1>
          <p className="text-sm text-muted-foreground">{t("QR code and NFC link for each table")}</p>
        </div>
        <Button kind="main" onClick={() => print()}>
          {t("Print")}
        </Button>
      </div>
      <Card className="block text-muted-foreground print:hidden">
        <p className="font-medium text-foreground">{t("Writing the NFC cards")}</p>
        <ol className="mt-1 list-decimal space-y-1 pl-5">
          <li>
            {t("On an Android phone with NFC, open an NFC tag app (for example “NFC Tools”) and choose")} <b>{t("Write → Add a record → URL / URI")}</b>.
          </li>
          <li>{t("Paste the table’s link from below, then hold the card to the phone. One link per card.")}</li>
          <li>{t("Test it: tap the card with another phone. It should open this table’s menu.")}</li>
        </ol>
        <p className="mt-2">
          {t(
            "The link contains a private token for the table, not the table number. If a card is lost or copied, make a new code for the table and rewrite that card. Card types, chips and any read-range or phone-compatibility claims have not been checked on your actual cards.",
          )}
        </p>
      </Card>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3">
        {data.tables.map((table) => (
          <li key={table.id} className="flex break-inside-avoid flex-col gap-1">
            {card(table, t("Table {name}", { name: table.name }), table.section, t("Scan or tap to order"))}
            {mayRenew && (
              <button type="button" onClick={() => setRenewing(table)} className="text-xs text-muted-foreground underline print:hidden">
                {t("New code for table {name}", { name: table.name })}
              </button>
            )}
          </li>
        ))}
        <li className="break-inside-avoid">{card(data.menu, t("Menu"), t("For a window or a flyer"), t("Scan to see our menu"))}</li>
      </ul>
      {renewing && (
        <Dialog title={t("New code for table {name}?", { name: renewing.name })} onClose={close}>
          <Form className="grid gap-4" onSubmit={() => renew.mutate()}>
            <p>{t("The printed code stops working at once, for example after someone took the card home. Print the new one and put it on the table.")}</p>
            <Problem error={renew.error} />
            <Actions onClose={close} busy={renew.isPending} label={t("Make a new code")} kind="danger" />
          </Form>
        </Dialog>
      )}
    </div>
  );
}
