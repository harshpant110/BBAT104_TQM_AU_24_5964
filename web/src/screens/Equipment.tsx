import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, dayName, Dialog, Field, Form, Loading, Mark, MoneyField, PageHead, paise, post, Problem, rupees } from "../ui";
import { said, t } from "../words";

type Service = { id: number; day: string; cost: number; remark: string; by: string };
type Machine = {
  id: number;
  name: string;
  place: string;
  service_days: number | null;
  notes: string;
  is_active: boolean;
  typed_service: string | null;
  last_service: string | null;
  next_service: string | null;
  state: "late" | "soon" | "fine";
  services: Service[];
};

/** The machines, and when each needs somebody to look at it. */
export function EquipmentScreen() {
  const { data, error } = useLive<{ today: string; machines: Machine[] }>("equipment");
  const [open, setOpen] = useState<[number | "new", "edit" | "service" | "history"] | null>(null);
  const today = useAct((id: number) => post(`equipment/${id}/services`, { day: data!.today, cost: 0, remark: "" }));
  if (!data) return <Loading error={error} />;
  const machine = open ? data.machines.find((one) => one.id === open[0]) : undefined;
  const close = () => setOpen(null);
  return (
    <>
      <PageHead title={t("Equipment")}>
        <Button kind="main" onClick={() => setOpen(["new", "edit"])}>
          {t("Add a machine")}
        </Button>
      </PageHead>
      {data.machines.length === 0 ? (
        <p className="text-quiet">{t("No machine yet. Write down the oven, the fridges and the coffee machine, and how often they need a service.")}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
          {data.machines.map((one) => (
            <li key={one.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${one.is_active ? "" : "text-quiet"}`}>
              <span>
                <span className="font-semibold">{one.name}</span> {one.place && <span className="text-quiet">{said(one.place)}</span>}{" "}
                {!one.is_active ? <Mark tone="quiet">{t("Not in use")}</Mark> : one.state === "late" ? <Mark tone="bad">{one.last_service ? t("Service overdue") : t("No service noted")}</Mark> : one.state === "soon" && <Mark tone="accent">{t("Service soon")}</Mark>}
                <span className="block text-base text-quiet">
                  {one.last_service && t("Last service {last_service}", { last_service: dayName(one.last_service) })}
                  {one.next_service && t(", next one by {next_service}", { next_service: dayName(one.next_service) })}
                  {!one.service_days && (one.last_service ? t(", no fixed service") : t("No fixed service"))}
                </span>
                {one.notes && <span className="block text-base">{one.notes}</span>}
              </span>
              <span className="flex flex-wrap gap-2">
                {one.services.length > 0 && (
                  <Button aria-label={t("Services of {name}", { name: one.name })} onClick={() => setOpen([one.id, "history"])}>
                    {t("History")}
                  </Button>
                )}
                <Button aria-label={t("Change {name}", { name: one.name })} onClick={() => setOpen([one.id, "edit"])}>
                  {t("Change")}
                </Button>
                {one.is_active && one.services.every((service) => service.day !== data.today) && (
                  <Button disabled={today.isPending} aria-label={t("{name} was serviced today", { name: one.name })} onClick={() => today.mutate(one.id)}>
                    {t("Serviced today")}
                  </Button>
                )}
                <Button kind={one.state === "late" && one.is_active ? "main" : "plain"} aria-label={t("Note a service of {name}", { name: one.name })} onClick={() => setOpen([one.id, "service"])}>
                  {t("Note a service")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {open?.[1] === "edit" && <MachineForm machine={machine} today={data.today} onClose={close} />}
      {open?.[1] === "service" && machine && <ServiceForm machine={machine} today={data.today} onClose={close} />}
      {open?.[1] === "history" && machine && <History machine={machine} onClose={close} />}
    </>
  );
}

function MachineForm({ machine, today, onClose }: { machine?: Machine; today: string; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => {
    const body = { name: values.name, place: values.place, service_days: values.service_days || null, last_service: values.last_service || null, notes: values.notes, is_active: !machine || "is_active" in values };
    return machine ? call("PUT", `equipment/${machine.id}`, body) : post("equipment", body);
  }, onClose);
  return (
    <Dialog title={machine ? machine.name : t("Add a machine")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="name" defaultValue={machine?.name} maxLength={120} autoComplete="off" error={save.error} />
        <Field label={t("Where it stands (optional)")} name="place" defaultValue={machine?.place} maxLength={80} autoComplete="off" error={save.error} />
        <Field label={t("A service every so many days (optional)")} name="service_days" type="number" min={1} max={3650} defaultValue={machine?.service_days ?? ""} error={save.error} hint={t("90 for every three months, 365 for every year.")} />
        <Field label={t("Last service, if you know it (optional)")} name="last_service" type="date" max={today} defaultValue={machine?.typed_service ?? ""} error={save.error} />
        <Field label={t("Notes (optional)")} name="notes" defaultValue={machine?.notes} maxLength={500} autoComplete="off" error={save.error} hint={t("Such as the model, the serial number, and whom to call.")} />
        {machine && <Check name="is_active" label={t("In use")} defaultChecked={machine.is_active} />}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={machine ? t("Save") : t("Add")} />
      </Form>
    </Dialog>
  );
}

function ServiceForm({ machine, today, onClose }: { machine: Machine; today: string; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => post(`equipment/${machine.id}/services`, { day: values.day, cost: paise(values.cost) ?? 0, remark: values.remark }), onClose);
  return (
    <Dialog title={t("A service of {name}", { name: machine.name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Day")} name="day" type="date" max={today} defaultValue={today} error={save.error} />
        <MoneyField label={t("What it cost (optional)")} name="cost" error={save.error} hint={t("For looking back only. Write the bill down under Expenses.")} />
        <Field label={t("What was done (optional)")} name="remark" maxLength={300} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

function History({ machine, onClose }: { machine: Machine; onClose: () => void }) {
  const [wrong, setWrong] = useState<Service | null>(null);
  const remove = useAct((reason: string) => post(`equipment/services/${wrong!.id}/remove`, { reason }), () => setWrong(null));
  return (
    <Dialog title={t("Services of {name}", { name: machine.name })} onClose={onClose}>
      <ul className="mb-5 divide-y divide-line">
        {machine.services.map((service) => (
          <li key={service.id} className="py-3">
            <div className="flex items-start justify-between gap-3">
              <span>
                <span className="font-semibold">{dayName(service.day)}</span>
                {service.cost > 0 && `, ${rupees(service.cost)}`}
                <span className="block">{service.remark}</span>
                <span className="block text-base text-quiet">{t("Noted by {by}", { by: service.by })}</span>
              </span>
              <Button aria-label={t("Remove the service of {day}", { day: dayName(service.day) })} onClick={() => setWrong(service)}>
                {t("Remove")}
              </Button>
            </div>
            {wrong?.id === service.id && (
              <Form className="mt-3 grid gap-3" onSubmit={(values) => remove.mutate(values.reason!)}>
                <Field label={t("Why is it wrong?")} name="reason" autoComplete="off" error={remove.error} />
                <Actions onClose={() => setWrong(null)} busy={remove.isPending} label={t("Remove it")} kind="danger" />
              </Form>
            )}
          </li>
        ))}
      </ul>
      <div className="grid justify-items-end">
        <Button onClick={onClose}>{t("Close")}</Button>
      </div>
    </Dialog>
  );
}

