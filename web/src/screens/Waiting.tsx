import { useState } from "react";
import { useNavigate } from "react-router";
import { call, newKey, type Tables } from "../api";
import { useAct, useLive, useTick } from "../live";
import { useMe } from "../session";
import { Actions, Button, Choice, clock, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem } from "../ui";
import { forHowLong } from "./Tables";

type Party = { id: number; name: string; phone: string; guests: number; promised_minutes: number | null; note: string; came_at: string };

/** Guests who wait for a table, the first to come first. */
export function WaitingScreen() {
  useTick(30_000);
  const me = useMe();
  const { data, error } = useLive<{ waiting: Party[] }>("waiting");
  const [open, setOpen] = useState<Party | "new" | null>(null);
  const [seating, setSeating] = useState<Party | null>(null);
  const left = useAct((id: number) => post(`waiting/${id}/left`));
  if (!data) return <Loading error={error} />;
  const heads = data.waiting.reduce((sum, party) => sum + party.guests, 0);
  return (
    <>
      <PageHead title="Waiting list">
        <Button kind="main" onClick={() => setOpen("new")}>
          Add guests
        </Button>
      </PageHead>
      <p className="mb-5 text-quiet">{data.waiting.length ? `${data.waiting.length} waiting, ${heads} ${heads === 1 ? "guest" : "guests"} together.` : "Nobody is waiting for a table."}</p>
      <Problem error={left.error} />
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
        {data.waiting.map((party) => {
          const over = party.promised_minutes !== null && Date.now() > Date.parse(party.came_at) + party.promised_minutes * 60_000;
          return (
            <li key={party.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-56 flex-1">
                <p>
                  <span className="text-lg font-semibold">{party.name || "Guests"}</span>, {party.guests} {party.guests === 1 ? "guest" : "guests"}
                </p>
                <p className="text-quiet">
                  Came {clock(party.came_at)}, waits {forHowLong(party.came_at)}
                  {party.promised_minutes !== null && `, promised ${party.promised_minutes} min`} {over && <Mark tone="accent">Longer than promised</Mark>}
                </p>
                {party.phone && (
                  <a href={`tel:${party.phone.replace(/[^+\d]/g, "")}`} className="underline">
                    {party.phone}
                  </a>
                )}
                {party.note && <p>“{party.note}”</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {me.permissions.includes("take_orders") && (
                  <Button kind="main" onClick={() => setSeating(party)}>
                    Seat them
                  </Button>
                )}
                <Button onClick={() => setOpen(party)}>Change</Button>
                <Button disabled={left.isPending} onClick={() => left.mutate(party.id)}>
                  They left
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {open && <PartyForm party={open === "new" ? null : open} onClose={() => setOpen(null)} />}
      {seating && <Seat party={seating} onClose={() => setSeating(null)} />}
    </>
  );
}

function PartyForm({ party, onClose }: { party: Party | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { ...values, guests: Number(values.guests), promised_minutes: values.promised_minutes ? Number(values.promised_minutes) : null };
    return party ? call("PUT", `waiting/${party.id}`, body) : post("waiting", body);
  }, onClose);
  return (
    <Dialog title={party ? "Change" : "Guests who wait for a table"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Name" name="name" defaultValue={party?.name} autoComplete="off" error={save.error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Guests" name="guests" type="number" min={1} max={200} inputMode="numeric" defaultValue={party?.guests ?? 2} error={save.error} />
          <Field label="Promised minutes" name="promised_minutes" type="number" min={0} max={600} inputMode="numeric" defaultValue={party?.promised_minutes ?? undefined} placeholder="None" error={save.error} />
        </div>
        <Field label="Phone (optional)" name="phone" type="tel" defaultValue={party?.phone} autoComplete="off" error={save.error} />
        <Field label="Note (optional)" name="note" defaultValue={party?.note} maxLength={200} autoComplete="off" error={save.error} hint="For example: high chair, or would sit outside." />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={party ? "Save" : "Add"} />
      </Form>
    </Dialog>
  );
}

function Seat({ party, onClose }: { party: Party; onClose: () => void }) {
  const go = useNavigate();
  const [key] = useState(newKey);
  const { data } = useLive<Tables>("tables");
  const free = (data?.tables.filter((table) => table.state === "free") ?? []).toSorted((a, b) => Number(a.seats < party.guests) - Number(b.seats < party.guests) || a.seats - b.seats);
  const seat = useAct((table_id: number) => post<{ order_id: number }>(`waiting/${party.id}/seat`, { key, table_id }), ({ order_id }) => go(`/orders/${order_id}/add`));
  return (
    <Dialog title={`Seat ${party.name || "the guests"}`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={({ table_id }) => seat.mutate(Number(table_id))}>
        <Choice label={`Table for ${party.guests}`} name="table_id" key={free.length} error={seat.error} hint={data && !free.length ? "No table is free yet." : "The smallest table that fits comes first."}>
          {free.map((table) => (
            <option key={table.id} value={table.id}>
              {table.name}, {table.seats} seats{table.seats < party.guests && ", too small"}
            </option>
          ))}
        </Choice>
        <Problem error={seat.error} />
        <Actions onClose={onClose} busy={seat.isPending || !free.length} label="Seat and order" />
      </Form>
    </Dialog>
  );
}
