import { useState } from "react";
import { useSearchParams } from "react-router";
import { Finder } from "../Finder";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { Asks, CsvAsk, DayAsk, itemsToFind, query, Slot, type Stock, signed, unitName, useStock } from "../stock";
import { say } from "../toast";
import { Button, Card, Dialog, Foot, Form, Mark, Problem, post, Rows, when } from "../ui";
import { t } from "../words";
import { Waiting } from "./StockLists";

type Move = {
  id: number;
  at: string;
  item: string;
  unit: string;
  kind: string;
  amount: string;
  why: string;
  by: string;
  places: { name: string; amount: string }[];
  source: { text: string } | null;
};
const KINDS: Record<string, string> = {
  opening: t("Opening balance"),
  delivery: t("Received"),
  used: t("Used in production"),
  made: t("Produced"),
  sale: t("Sold"),
  back: t("Put back"),
  waste: t("Waste"),
  correction: t("Adjustment"),
  count: t("Stock take"),
  move: t("Transfer"),
  return: t("Returned to supplier"),
};

/** Every single change of stock, newest first, and the two quick ones. */
export function Movements() {
  const [params] = useSearchParams();
  const { data: stock } = useStock();
  const { permissions } = useMe();
  const manages = permissions.includes("manage_stock");
  const [ask, setAsk] = useState({ item_id: params.get("item") ?? "", kind: "", place_id: "", since: "", until: "" });
  const [open, setOpen] = useState<"adjust" | "receive" | null>(null);
  const set = (name: keyof typeof ask) => (value: string) => setAsk({ ...ask, [name]: value });
  const { data, error } = useLive<{ rows: Move[]; more: boolean }>(`stock/moves?${query(ask)}`, { keep: true });
  const rows = data?.rows.map((move) => [
    <span className="text-muted-foreground">{when(move.at)}</span>,
    <b className="font-medium">{move.item}</b>,
    <Mark tone="quiet">{KINDS[move.kind] ?? move.kind}</Mark>,
    <span className={Number(move.amount) < 0 ? "text-destructive" : ""}>
      {signed(move.amount)} {unitName(move.unit)}
    </span>,
    <span className="text-muted-foreground">{move.places.map((place) => place.name).join(" → ") || "–"}</span>,
    <span className="text-muted-foreground">{move.by}</span>,
    <span className="block max-w-64 truncate text-muted-foreground" title={[move.source?.text, move.why].filter(Boolean).join(" · ")}>
      {[move.source?.text, move.why].filter(Boolean).join(" · ")}
    </span>,
  ]);
  return (
    <div className="flex flex-col gap-6">
      {manages && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button onClick={() => setOpen("adjust")}>{t("Adjust stock")}</Button>
          <Button kind="main" onClick={() => setOpen("receive")}>
            {t("Receive stock")}
          </Button>
        </div>
      )}
      <Asks>
        <Slot label={t("Item")}>
          <Finder
            value={ask.item_id}
            empty={t("All items")}
            options={[{ value: "", name: t("All items") }, ...itemsToFind(stock?.items ?? [])]}
            onChange={set("item_id")}
          />
        </Slot>
        <Slot label={t("Type")}>
          <Finder
            value={ask.kind}
            empty={t("All")}
            options={[{ value: "", name: t("All") }, ...Object.entries(KINDS).map(([value, name]) => ({ value, name }))]}
            onChange={set("kind")}
          />
        </Slot>
        <Slot label={t("Place")}>
          <Finder
            value={ask.place_id}
            empty={t("All places")}
            options={[{ value: "", name: t("All places") }, ...(stock?.places ?? []).map((place) => ({ value: String(place.id), name: place.name }))]}
            onChange={set("place_id")}
          />
        </Slot>
        <DayAsk label={t("From")} value={ask.since} onChange={set("since")} />
        <DayAsk label={t("To")} value={ask.until} onChange={set("until")} />
        {manages && (
          <CsvAsk
            path={`stock/files/moves.csv?${query({ item_id: ask.item_id, move_kind: ask.kind, place_id: ask.place_id, since: ask.since, until: ask.until })}`}
          />
        )}
      </Asks>
      <Card className="gap-4! overflow-hidden px-0!">
        {!rows ? (
          <Waiting rows={5} className="h-10" error={error} />
        ) : (
          <Rows
            bare
            right={[3]}
            empty={t("No stock movements match these filters.")}
            head={[t("When"), t("Item"), t("Type"), t("Quantity"), t("Place"), t("By"), t("Note")]}
            rows={rows}
          />
        )}
      </Card>
      <p className="text-xs text-muted-foreground">
        {data?.more && `${t("Showing the first {n}; narrow the dates to see more.", { n: data.rows.length })} `}
        {t("Every movement is kept. A mistake is fixed by a reversal or an adjustment, never by editing or deleting a line.")}
      </p>
      {open && stock && <QuickMove stock={stock} what={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function QuickMove({ stock, what, onClose }: { stock: Stock; what: "adjust" | "receive"; onClose: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [row, setRow] = useState({ item: "", unit: "", adds: "", amount: "", text: "", use_by: "" });
  const set = (more: Partial<typeof row>) => setRow({ ...row, ...more });
  const item = stock.items.find((one) => String(one.id) === row.item);
  const isIn = what === "receive";
  const save = useAct(
    () => {
      const line = { item_id: item!.id, unit: row.unit || item!.unit };
      return isIn
        ? post("stock/deliveries", { key, note: row.text, lines: [{ ...line, amount: row.amount, place_id: item!.place_id, use_by: row.use_by || null }] })
        : post("stock/entries", {
            key,
            kind: "correction",
            note: row.text,
            post: true,
            lines: [{ ...line, amount: row.adds ? row.amount : `-${row.amount}` }],
          });
    },
    () => (say(isIn ? t("Stock received") : t("Adjustment recorded")), onClose()),
  );
  return (
    <Dialog
      title={isIn ? t("Receive stock") : t("Adjust stock")}
      about={isIn ? t("Record raw material that arrived.") : t("Correct a count. A reason is required and stock cannot go below zero.")}
      onClose={onClose}
    >
      <Form onSubmit={() => save.mutate()}>
        <div className="mb-4 flex flex-col gap-3">
          <Finder
            label={t("Item")}
            value={row.item}
            empty={t("Search items…")}
            none={t("No item matches")}
            options={itemsToFind(stock.items)}
            onChange={(item) => set({ item, unit: "" })}
          />
          {!isIn && (
            <Finder
              label={t("Direction")}
              value={row.adds}
              options={[
                { value: "", name: t("Remove from stock") },
                { value: "yes", name: t("Add to stock") },
              ]}
              onChange={(adds) => set({ adds })}
            />
          )}
          <div className="grid grid-cols-[1fr_6rem] gap-2">
            <input
              inputMode="decimal"
              className="control h-9!"
              aria-label={t("Quantity")}
              placeholder={t("Quantity")}
              value={row.amount}
              onChange={(event) => set({ amount: event.target.value })}
            />
            <Finder
              label={t("Unit")}
              empty={t("Unit")}
              off={!item}
              value={row.unit || item?.unit || ""}
              options={(item?.units ?? []).map((unit) => ({ value: unit.name, name: unitName(unit.name) }))}
              onChange={(unit) => set({ unit })}
            />
          </div>
          <input
            className="control"
            aria-label={isIn ? t("Supplier or invoice reference") : t("Reason")}
            placeholder={isIn ? t("Supplier / invoice reference (optional)") : t("Reason (required)")}
            value={row.text}
            onChange={(event) => set({ text: event.target.value })}
          />
          {isIn && (
            <Slot label={t("Use by / expiry date (optional)")}>
              <input type="date" className="control" value={row.use_by} onChange={(event) => set({ use_by: event.target.value })} />
            </Slot>
          )}
          <Problem error={save.error} />
        </div>
        <Foot>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" kind="main" disabled={!item || !row.amount || (!isIn && row.text.trim().length < 3) || save.isPending}>
            {t("Save")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
