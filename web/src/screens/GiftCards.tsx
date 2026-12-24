import { useState } from "react";
import { Link } from "react-router";
import { call, type Method, newKey } from "../api";
import { type Customer, Matches } from "../customers";
import { useAct, useLive } from "../live";
import { useDrawer } from "../printing";
import { useMe } from "../session";
import { Actions, Button, BY_HAND, Choice, dayName, Dialog, Field, Form, Loading, Mark, METHODS, MoneyField, PageHead, paise, PdfLink, post, Problem, Rows, rupees } from "../ui";
import { dateOf, said, t } from "../words";
import { type Move, Moves } from "./Customers";

export type GiftCard = { id: number; ending: string; value: number; left: number; is_on: boolean; at: string; by: string; paid_by: Method | ""; note: string; customer: { id: number; name: string } | null };

export function GiftCardsScreen() {
  const me = useMe();
  const manages = me.permissions.includes("manage_offers");
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<"new" | "look" | null>(null);
  const { data, error } = useLive<{ cards: GiftCard[]; more: boolean; left: number }>(`gift-cards?${new URLSearchParams({ text, page: String(page) })}`, { keep: true });
  const turn = useAct((card: GiftCard) => call("PUT", `gift-cards/${card.id}`, { is_on: !card.is_on }));
  const close = () => setOpen(null);
  return (
    <>
      <PageHead title={t("Gift cards")}>
        <span className="flex flex-wrap gap-2">
          <Button onClick={() => setOpen("look")}>{t("Look up a card")}</Button>
          <Button kind="main" onClick={() => setOpen("new")}>
            {t("New gift card")}
          </Button>
        </span>
      </PageHead>
      <div className="mb-6 max-w-sm">
        <Field
          label={t("Last 4 letters, customer or note")}
          name="text"
          value={text}
          maxLength={60}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setPage(1);
          }}
        />
      </div>
      <Problem error={turn.error} />
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <p className="mb-4">
            <strong>{rupees(data.left)}</strong> {t("can still be spent with gift cards.")}
          </p>
          <Rows
            head={[t("Card"), t("Made"), t("For"), t("Value"), t("Left"), ""]}
            right={[3, 4]}
            rows={data.cards.map((card) => [
              <span key="card">
                …{card.ending} {!card.is_on && <Mark tone="bad">{t("Switched off")}</Mark>}
                <span className="block text-base text-quiet">{card.paid_by ? t("Paid by {METHODS}", { METHODS: said(METHODS[card.paid_by]) }) : t("A present")}</span>
              </span>,
              `${dayName(dateOf(card.at))}, ${card.by}`,
              <span key="for">
                {card.customer && (
                  <Link to={`/customers/${card.customer.id}`} className="text-accent underline">
                    {card.customer.name}
                  </Link>
                )}
                {card.note && <span className="block text-base text-quiet">{card.note}</span>}
              </span>,
              rupees(card.value),
              rupees(card.left),
              manages && (
                <span key="do" className="flex flex-wrap justify-end gap-2">
                  <PdfLink path={`gift-cards/${card.id}/slip.pdf`}>{t("Print")}</PdfLink>
                  <Button disabled={turn.isPending} onClick={() => turn.mutate(card)} aria-label={t("Switch card {ending} {on}", { ending: card.ending, on: card.is_on ? t("off") : t("on") })}>
                    {t("Switch {on}", { on: card.is_on ? t("off") : t("on") })}
                  </Button>
                </span>
              ),
            ])}
            empty={t("No gift cards yet.")}
          />
          <div className="mt-4 flex gap-3">
            {page > 1 && <Button onClick={() => setPage(page - 1)}>{t("Back")}</Button>}
            {data.more && <Button onClick={() => setPage(page + 1)}>{t("More")}</Button>}
          </div>
        </>
      )}
      {open === "new" && <NewCard gives={manages} onClose={close} />}
      {open === "look" && <LookUp onClose={close} />}
    </>
  );
}

function NewCard({ gives, onClose }: { gives: boolean; onClose: () => void }) {
  const [key] = useState(newKey);
  const [text, setText] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [made, setMade] = useState<(GiftCard & { code: string }) | null>(null);
  const openDrawer = useDrawer();
  const make = useAct(
    (values: Record<string, string>) =>
      post<GiftCard & { code: string }>("gift-cards", { key, value: paise(values.value), paid_by: values.paid_by, reference: values.reference ?? "", note: values.note, customer_id: customer?.id ?? null }),
    (card) => {
      openDrawer();
      setMade(card);
    },
  );
  if (made) {
    return (
      <Dialog title={t("The gift card is ready")} onClose={onClose}>
        <div className="grid justify-items-center gap-4 text-center">
          <p className="text-3xl font-semibold">{rupees(made.value)}</p>
          <p className="text-2xl font-semibold tracking-wider" aria-label={t("Code")}>
            {made.code}
          </p>
          <p className="text-quiet">{t("Whoever has this code can use it. Print it now: later only a Manager can.")}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <PdfLink path={`gift-cards/${made.id}/slip.pdf`}>{t("Print it")}</PdfLink>
            <Button kind="main" onClick={onClose}>
              {t("Done")}
            </Button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog title={t("New gift card")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => make.mutate(values)}>
        <MoneyField label={t("Value")} name="value" error={make.error} />
        <Choice label={t("Paid by")} name="paid_by" defaultValue="upi" error={make.error} hint={t("Cash goes into your till.")}>
          {BY_HAND.map((value) => (
            <option key={value} value={value}>
              {said(METHODS[value])}
            </option>
          ))}
          {gives && <option value="">{t("Nobody, it is a present")}</option>}
        </Choice>
        <Field label={t("Reference (optional)")} name="reference" autoComplete="off" maxLength={60} error={make.error} />
        {customer ? (
          <p>
            {t("For")} <strong>{customer.name}</strong>{" "}
            <Button onClick={() => setCustomer(null)}>{t("Somebody else")}</Button>
          </p>
        ) : (
          <>
            <Field label={t("For a customer (optional)")} name="text" value={text} autoComplete="off" onChange={(event) => setText(event.target.value)} />
            <Matches text={text} empty onPick={setCustomer} />
          </>
        )}
        <Field label={t("Note (optional)")} name="note" autoComplete="off" maxLength={200} error={make.error} />
        <Problem error={make.error} />
        <Actions onClose={onClose} busy={make.isPending} label={t("Make the card")} />
      </Form>
    </Dialog>
  );
}

function LookUp({ onClose }: { onClose: () => void }) {
  const look = useAct((values: Record<string, string>) => post<GiftCard & { moves: Move[] }>("gift-cards/look", values));
  return (
    <Dialog title={t("Look up a gift card")} onClose={onClose} wide>
      <Form className="grid gap-4" onSubmit={(values) => look.mutate(values)}>
        <Field label={t("Code of the card")} name="code" autoComplete="off" autoCapitalize="characters" maxLength={40} error={look.error} />
        {look.data && (
          <>
            <p role="status" className="text-xl">
              <strong>{rupees(look.data.left)}</strong> {t("of {value} left. {is_on}", { value: rupees(look.data.value), is_on: !look.data.is_on && t("The card is switched off.") })}
            </p>
            <Moves moves={look.data.moves} />
          </>
        )}
        <Actions onClose={onClose} busy={look.isPending} label={t("Look it up")} />
      </Form>
    </Dialog>
  );
}

