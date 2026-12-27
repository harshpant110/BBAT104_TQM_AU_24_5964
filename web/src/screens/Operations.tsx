import { Paperclip, X } from "lucide-react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api, call } from "../api";
import { useAct, useLive } from "../live";
import { iso } from "../period";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, Dialog, dayName, Field, Form, Mark, MoneyField, PageHead, Problem, paise, post, rupees, Skeleton, Tabs, TextArea } from "../ui";
import { said, t } from "../words";
import { ReasonDialog } from "./OrderDialog";

type Service = { id: number; day: string; cost: number; remark: string; by: string };
type Machine = {
  id: number;
  name: string;
  place: string;
  service_days: number | null;
  notes: string;
  typed_service: string | null;
  last_service: string | null;
  next_service: string | null;
  state: "late" | "soon" | "fine";
  services: Service[];
};
type StoredFile = { id: number; name: string; size: number };
type Paper = { id: number; title: string; kind: string; kind_name: string; text: string; at: string; files: StoredFile[] };
type Papers = { kinds: { code: string; name: string }[]; documents: Pick<Paper, "id" | "title" | "kind_name">[] };

const day = (value: string) => dayName(value, {});
const wrong = { onError: sayWhy };
const kilobytes = (size: number) =>
  size < 1024 * 1024 ? t("{count} KB", { count: Math.max(1, Math.round(size / 1024)) }) : t("{count} MB", { count: (size / 1024 / 1024).toFixed(1) });

export function OperationsScreen() {
  const [asked, setAsked] = useSearchParams();
  const part = asked.get("tab") === "documents" ? "documents" : "equipment";
  return (
    <>
      <PageHead title={t("Operations")} about={t("Equipment servicing and your digital documents")} />
      <div className="flex flex-col gap-6">
        <Tabs
          small
          label={t("Operations")}
          value={part}
          options={[
            { value: "equipment", name: t("Equipment") },
            { value: "documents", name: t("Documents") },
          ]}
          onChange={(tab) => setAsked({ tab })}
        />
        {part === "equipment" ? <Equipment /> : <Documents />}
      </div>
    </>
  );
}

function Equipment() {
  const { data } = useLive<{ today: string; machines: Machine[] }>("equipment");
  const [form, setForm] = useState({ name: "", place: "", service_days: "", last_service: "" });
  const [open, setOpen] = useState<number | null>(null);
  const add = useAct(
    () => post("equipment", { ...form, service_days: form.service_days || null, last_service: form.last_service || null }),
    () => {
      say(t("Equipment added"));
      setForm({ name: "", place: "", service_days: "", last_service: "" });
    },
  );
  const serviced = useAct(
    (id: number) => post(`equipment/${id}/services`, { day: data!.today }),
    () => say(t("Service logged")),
  );
  const retire = useAct(({ id, name, place, service_days, notes, typed_service }: Machine) =>
    call("PUT", `equipment/${id}`, { name, place, service_days, notes, last_service: typed_service, is_active: false }),
  );
  const box = (name: keyof typeof form, label: string, more: { type?: string; inputMode?: "numeric" } = {}) => (
    <input
      className="control"
      aria-label={label}
      placeholder={label}
      autoComplete="off"
      value={form[name]}
      onChange={(event) => setForm({ ...form, [name]: event.target.value })}
      {...more}
    />
  );
  const machine = data?.machines.find((one) => one.id === open);
  return (
    <div className="flex flex-col gap-4">
      <Form onSubmit={() => add.mutate(undefined, wrong)}>
        <Card className="grid! gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {box("name", t("Equipment name"))}
          {box("place", t("Location"))}
          {box("service_days", t("Service every (days)"), { inputMode: "numeric" })}
          {box("last_service", t("Last serviced"), { type: "date" })}
          <Button type="submit" kind="main" disabled={add.isPending}>
            {t("Add")}
          </Button>
        </Card>
      </Form>
      <Card className="gap-0! px-2!">
        {!data ? (
          <Skeleton className="m-4 h-12" />
        ) : data.machines.length ? (
          <ul className="flex flex-col gap-4 divide-y divide-border">
            {data.machines.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="flex items-center gap-2">
                    <button type="button" className="font-medium hover:underline" onClick={() => setOpen(one.id)}>
                      {one.name}
                    </button>
                    {one.state === "late" && <Mark tone="bad">{t("Overdue")}</Mark>}
                    {one.state === "soon" && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{t("Due soon")}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      said(one.place),
                      one.next_service ? t("next service {day}", { day: day(one.next_service) }) : t("no schedule"),
                      one.last_service && t("last {day}", { day: day(one.last_service) }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button kind="main" size="small" disabled={serviced.isPending} onClick={() => serviced.mutate(one.id, wrong)}>
                    {t("Serviced today")}
                  </Button>
                  <Button size="small" onClick={() => confirm(t("Retire {name}?", { name: one.name })) && retire.mutate(one, wrong)}>
                    {t("Retire")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-6 text-center text-muted-foreground">{t("No equipment tracked yet.")}</p>
        )}
      </Card>
      {machine && <MachineDialog machine={machine} today={data!.today} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** What the list has no room for: notes, and every service with its cost. */
function MachineDialog({ machine, today, onClose }: { machine: Machine; today: string; onClose: () => void }) {
  const save = useAct(
    (values: Record<string, string>) =>
      call("PUT", `equipment/${machine.id}`, { ...values, service_days: values.service_days || null, last_service: values.last_service || null }),
    onClose,
  );
  const log = useAct(
    ({ day, cost, remark }: Record<string, string>) => post(`equipment/${machine.id}/services`, { day, cost: paise(cost ?? "") ?? 0, remark }),
    () => say(t("Service logged")),
  );
  const [gone, setGone] = useState<Service | null>(null);
  if (gone)
    return (
      <ReasonDialog
        title={machine.name}
        about={t("Remove the service of {day}", { day: day(gone.day) })}
        label={t("Remove")}
        onSend={({ reason }) => post(`equipment/services/${gone.id}/remove`, { reason })}
        onClose={() => setGone(null)}
      />
    );
  return (
    <Dialog title={machine.name} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <div className="grid grid-cols-2 items-end gap-4">
          <Field label={t("Equipment name")} name="name" defaultValue={machine.name} maxLength={120} autoComplete="off" error={save.error} />
          <Field label={t("Location")} name="place" defaultValue={machine.place} maxLength={80} autoComplete="off" error={save.error} />
          <Field label={t("Service every (days)")} name="service_days" inputMode="numeric" defaultValue={machine.service_days ?? ""} error={save.error} />
          <Field label={t("Last serviced")} name="last_service" type="date" max={today} defaultValue={machine.typed_service ?? ""} error={save.error} />
        </div>
        <TextArea label={t("Notes")} name="notes" defaultValue={machine.notes} maxLength={500} error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
      <h3 className="mt-6 mb-2 text-sm font-medium">{t("Services")}</h3>
      <Form className="grid grid-cols-2 items-end gap-4" onSubmit={(values) => log.mutate(values)}>
        <Field label={t("Day")} name="day" type="date" max={today} defaultValue={today} error={log.error} />
        <MoneyField label={t("Cost (optional)")} name="cost" error={log.error} />
        <Field label={t("Note (optional)")} name="remark" maxLength={300} autoComplete="off" error={log.error} />
        <Button type="submit" disabled={log.isPending}>
          {t("Log a service")}
        </Button>
      </Form>
      <ul className="mt-3 divide-y divide-border text-sm">
        {machine.services.map((one) => (
          <li key={one.id} className="flex items-center justify-between gap-3 py-2">
            <span>{[day(one.day), one.cost > 0 && rupees(one.cost), one.remark, one.by].filter(Boolean).join(" · ")}</span>
            <button
              type="button"
              aria-label={t("Remove the service of {day}", { day: day(one.day) })}
              className="hover:text-destructive"
              onClick={() => setGone(one)}
            >
              <X aria-hidden className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function Documents() {
  const { data } = useLive<Papers>("documents");
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<Pick<Paper, "title" | "kind" | "text"> | null>(null);
  const { data: paper } = useLive<Paper>(`documents/${open}`, { on: open !== null });
  const save = useAct(
    () => (open ? call<Paper>("PUT", `documents/${open}`, draft) : post<Paper>("documents", draft)),
    () => {
      say(t("Saved"));
      setDraft(null);
    },
  );
  const remove = useAct(
    (id: number) => call("DELETE", `documents/${id}`),
    () => setOpen(null),
  );
  const pick = (id: number | null, fresh: typeof draft = null) => {
    setOpen(id);
    setDraft(fresh);
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <Card className="gap-1! px-2!">
        <Button kind="main" size="small" className="m-2" onClick={() => pick(null, { title: "", kind: "instructions", text: "" })}>
          {t("New document")}
        </Button>
        {!data && <Skeleton className="m-2 h-10" />}
        {data?.documents.map((one) => (
          <button
            key={one.id}
            type="button"
            aria-current={one.id === open}
            className="rounded-lg px-3 py-2 text-left hover:bg-secondary aria-[current=true]:bg-secondary"
            onClick={() => pick(one.id)}
          >
            <span className="block font-medium">{one.title}</span>
            <span className="text-xs text-muted-foreground">{said(one.kind_name)}</span>
          </button>
        ))}
        {data?.documents.length === 0 && <p className="p-3 text-xs text-muted-foreground">{t("No documents yet.")}</p>}
      </Card>
      <Card className="min-h-64 gap-3">
        {draft ? (
          <Form className="flex flex-col gap-3" onSubmit={() => save.mutate(undefined, wrong)}>
            <input
              className="control"
              aria-label={t("Title")}
              placeholder={t("Title")}
              maxLength={160}
              autoComplete="off"
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            />
            <select
              aria-label={t("Category")}
              className="w-fit rounded-lg border border-border bg-background p-2 text-sm"
              value={draft.kind}
              onChange={(event) => setDraft({ ...draft, kind: event.target.value })}
            >
              {data?.kinds.map((one) => (
                <option key={one.code} value={one.code}>
                  {said(one.name)}
                </option>
              ))}
            </select>
            <textarea
              aria-label={t("Text")}
              maxLength={50000}
              className="min-h-56 rounded-lg border border-border bg-background px-3 py-2 text-sm"
              value={draft.text}
              onChange={(event) => setDraft({ ...draft, text: event.target.value })}
            />
            <div className="flex gap-2">
              <Button type="submit" kind="main" disabled={save.isPending || !draft.title.trim() || !draft.text.trim()}>
                {t("Save")}
              </Button>
              <Button onClick={() => setDraft(null)}>{t("Cancel")}</Button>
            </div>
          </Form>
        ) : open && paper?.id === open ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{paper.title}</h2>
                <p className="text-xs text-muted-foreground">
                  {t("{kind} · updated {day}", { kind: said(paper.kind_name), day: day(iso(new Date(paper.at))) })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="small" onClick={() => setDraft({ title: paper.title, kind: paper.kind, text: paper.text })}>
                  {t("Edit")}
                </Button>
                <Button size="small" onClick={() => confirm(t("Delete “{title}”?", { title: paper.title })) && remove.mutate(open, wrong)}>
                  {t("Delete")}
                </Button>
              </div>
            </div>
            <p className="whitespace-pre-wrap">{paper.text}</p>
            <Files paper={paper} />
          </>
        ) : (
          <p className="py-16 text-center text-muted-foreground">{t("Select a document, or create one — SOPs, contracts, recipes, purchase paperwork.")}</p>
        )}
      </Card>
    </div>
  );
}

function Files({ paper }: { paper: Paper }) {
  const chooser = useRef<HTMLInputElement>(null);
  const attach = useAct(
    (file: File) => call("POST", `documents/${paper.id}/files?name=${encodeURIComponent(file.name)}`, file),
    () => say(t("File attached")),
  );
  const remove = useAct((id: number) => call("DELETE", `documents/files/${id}`));
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{t("Attachments")}</h3>
        <input
          ref={chooser}
          type="file"
          tabIndex={-1}
          className="sr-only"
          aria-label={t("Attach a file")}
          accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
          onChange={({ target }) => {
            const file = target.files?.[0];
            if (file && file.size > 5 * 1024 * 1024) say(t("Files can be at most 5 MB"), true);
            else if (file) attach.mutate(file, wrong);
            target.value = "";
          }}
        />
        <Button size="small" disabled={attach.isPending} onClick={() => chooser.current?.click()}>
          <Paperclip aria-hidden className="size-3.5" /> {attach.isPending ? t("Uploading…") : t("Attach file")}
        </Button>
      </div>
      {paper.files.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("PDF, image, text, Word or Excel · up to 5 MB each, 10 per document.")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {paper.files.map((file) => (
            <li key={file.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5">
              <a href={`${api}documents/files/${file.id}`} download={file.name} className="truncate text-primary hover:underline">
                {file.name}
              </a>
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                {kilobytes(file.size)}
                <button
                  type="button"
                  aria-label={t("Remove {name}", { name: file.name })}
                  className="hover:text-destructive"
                  onClick={() => remove.mutate(file.id, wrong)}
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
