import { CalendarClock, Clock3, Eye, Globe2, Pencil } from "lucide-react";
import { useEffect, useState } from "react";
import { api, call } from "../api";
import { useAct, useLive } from "../live";
import { say, sayWhy } from "../toast";
import { Actions, Button, Card, Check, Choice, Dialog, exactly, Field, Form, Mark, Note, PasswordField, Problem, post, Rows, Skeleton } from "../ui";
import { locale, many, said, t, zone } from "../words";
import { Box } from "./Settings";

type Copy = { file: string; at: string; size: number; is_checked: boolean; by_hand: boolean; outside_at: string | null };
type Before = { file: string; at: string; size: number };
type Outside = { address: string; region: string; bucket: string; folder: string; key_id: string; is_on: boolean; tried_at: string | null; problem: string };
type Rules = { backup_every: number; backup_weekday: number | null; backup_monthday: number | null; backup_hour: number; backup_keep: number };
type State = {
  rules: Rules;
  copies: Copy[];
  /** What was there before a copy was put back. */
  from_before: Before[];
  last_good: string | null;
  next_at: string | null;
  last_failed: string | null;
  is_late: boolean;
  job: { what: "make" | "restore" | "forget"; file: string; is_running: boolean; is_stuck: boolean } | null;
  problem: string;
  restored: { file: string; at: string; by: string } | null;
  outside: Outside | null;
};

const large = (bytes: number) => {
  const [size, unit] = bytes < 1 << 20 ? [bytes / 1024, "KB"] : [bytes / (1 << 20), "MB"];
  return `${size.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${unit}`;
};
const hour = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
const weekday = (day: number) => new Date(2026, 0, 4 + day).toLocaleDateString(locale, { weekday: "long" });
const upTo = (last: number) => Array.from({ length: last }, (_, i) => i + 1);

/** Copies of all data. The backup service makes them; this page tells it when, and shows what came of it. */
export function BackupsScreen() {
  const { data } = useLive<State>("backups", { every: 5 });
  const [open, setOpen] = useState<{ what: "take" | "restore"; copy: Copy } | null>(null);
  /** The newest copy when "Download backup now" was pressed: the next one is the one to download. */
  const [before, setBefore] = useState<string | null | undefined>();
  const [old, setOld] = useState<Before | null>(null);
  const [forCloud, setForCloud] = useState(false);
  const make = useAct(() => post("backups/now"));
  const fresh = before !== undefined && data && data.last_good !== before ? data.copies.find((copy) => copy.is_checked) : undefined;
  useEffect(() => {
    if (!fresh) return;
    setBefore(undefined);
    setOpen({ what: "take", copy: fresh });
  }, [fresh]);
  useEffect(() => {
    if (data?.problem && !data.job) setBefore(undefined);
  }, [data]);
  if (!data) return <Skeleton className="h-32" />;
  const { job, outside } = data;
  const isMaking = make.isPending || job?.what === "make";
  const bad = job?.is_stuck
    ? t("The backup service does not answer. Ask whoever looks after the computer to start it.")
    : !job && data.problem
      ? said(data.problem)
      : data.is_late
        ? t("No backup was made for days although one was due.")
        : "";

  const download = (
    <Card className="px-6!">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-[18px] font-medium">{t("Download a backup")}</h2>
          <p className="text-muted-foreground">
            {t(
              "Save the database and uploaded files to this computer as one file, even without cloud storage. It contains customer and sales data. Keep it somewhere secure.",
            )}
          </p>
        </div>
        <Button
          kind="main"
          disabled={isMaking || job !== null}
          onClick={() => make.mutate(undefined, { onSuccess: () => setBefore(data.last_good), onError: sayWhy })}
        >
          {isMaking && before !== undefined ? t("Making the backup…") : t("Download backup now")}
        </Button>
      </div>
    </Card>
  );
  return (
    <>
      {bad && <Note kind="error">{bad}</Note>}
      {job?.what === "restore" && !job.is_stuck && (
        <Note kind="warning">{t("{file} is being put back. Everybody is signed out when it is done.", { file: job.file })}</Note>
      )}
      {data.restored && (
        <Note>{t("{file} was put back on {at}, by {by}.", { file: data.restored.file, at: exactly(data.restored.at), by: data.restored.by })}</Note>
      )}

      <Schedule rules={data.rules} next={data.next_at} />
      {!outside && download}

      <Box
        title={t("Cloud storage")}
        about={t("This S3-compatible bucket stores the database and uploaded files of this restaurant.")}
        side={<Mark tone={outside ? "plain" : "quiet"}>{outside ? t("Connected") : t("Not connected")}</Mark>}
      >
        {!outside || forCloud ? (
          <CloudForm outside={outside} onDone={() => setForCloud(false)} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
              <div>
                <p className="break-all">
                  {[outside.bucket, outside.folder].filter(Boolean).join("/")} <span className="text-muted-foreground">· {outside.address}</span>
                </p>
                <p className="text-xs text-muted-foreground">{t("Key {key} · Set in this dashboard", { key: `••••${outside.key_id.slice(-4)}` })}</p>
              </div>
              <div className="flex gap-2">
                <Button size="small" onClick={() => setForCloud(true)}>
                  {t("Change connection")}
                </Button>
                <Disconnect />
              </div>
            </div>
            {!outside.is_on && <p className="text-destructive">{t("Switched off. Copies are only on this computer.")}</p>}
            {outside.problem && <p className="text-destructive">{t("{problem} RestroFlow tries again every hour.", { problem: said(outside.problem) })}</p>}
            <div>
              <p className="text-xs font-medium text-muted-foreground">{t("Last backup")}</p>
              <p className="mt-1 font-semibold">{data.last_good ? exactly(data.last_good) : t("Never")}</p>
            </div>
            <div>
              <Button
                kind="main"
                disabled={isMaking || job !== null}
                onClick={() => make.mutate(undefined, { onSuccess: () => say(t("Backup started")), onError: sayWhy })}
              >
                {isMaking ? t("Starting…") : t("Back up now")}
              </Button>
            </div>
          </>
        )}
      </Box>
      {outside && download}

      <Box title={t("Backup history")}>
        {data.copies.length || isMaking ? (
          <Rows
            bare
            head={[t("Started"), t("Status"), t("Size"), t("Actions")]}
            right={[3]}
            rows={[
              ...(isMaking
                ? [
                    [
                      <span key="now" className="font-medium">
                        {t("Now")}
                      </span>,
                      <Mark key="state" tone="quiet">
                        {t("Pending")}
                      </Mark>,
                      "—",
                      "",
                    ],
                  ]
                : []),
              ...(data.last_failed && !job
                ? [
                    [
                      <span key="bad" className="font-medium">
                        {exactly(data.last_failed)}
                      </span>,
                      <Mark key="state" tone="bad">
                        {t("Failed")}
                      </Mark>,
                      "—",
                      "",
                    ],
                  ]
                : []),
              ...data.copies.map((copy) => [
                <div key="at" className="font-medium" title={copy.file}>
                  {exactly(copy.at)}
                  <div className="text-xs font-normal text-muted-foreground">
                    {copy.by_hand ? t("Manual") : t("Scheduled")}
                    {copy.outside_at && ` · ${t("also in the cloud")}`}
                  </div>
                </div>,
                <Mark key="state" tone={copy.is_checked ? "plain" : "quiet"}>
                  {copy.is_checked ? t("Verified") : t("Not checked yet")}
                </Mark>,
                <span key="size" className="text-muted-foreground">
                  {large(copy.size)}
                </span>,
                <div key="do" className="flex items-center justify-end gap-1">
                  <Button
                    size="small"
                    kind="ghost"
                    onClick={() => setOpen({ what: "take", copy })}
                    aria-label={t("Download the copy of {at}", { at: exactly(copy.at) })}
                  >
                    {t("Download")}
                  </Button>
                  <Button
                    size="small"
                    kind="danger"
                    disabled={job !== null}
                    onClick={() => setOpen({ what: "restore", copy })}
                    aria-label={t("Restore the copy of {at}", { at: exactly(copy.at) })}
                  >
                    {t("Restore")}
                  </Button>
                </div>,
              ]),
            ]}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <p className="font-medium">{t("No backups yet")}</p>
            <p className="text-muted-foreground">{t("Create a backup now or wait for the next scheduled run.")}</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {t("Also keep a copy of the file .env somewhere safe. Without the SECRET_KEY in it, payment keys and code apps have to be set up again.")}
        </p>
      </Box>
      {data.from_before.length > 0 && (
        <Box
          title={t("Data from before a restore")}
          about={t("Each restore keeps the data it replaced on the server. Delete it once you are sure that nothing from it is missing.")}
        >
          <Rows
            bare
            head={[t("Replaced on"), t("Size"), t("Actions")]}
            right={[2]}
            rows={data.from_before.map((one) => [
              <span key="at" className="font-medium" title={one.file}>
                {exactly(one.at)}
              </span>,
              <span key="size" className="text-muted-foreground">
                {large(one.size)}
              </span>,
              <Button
                key="do"
                size="small"
                kind="danger"
                disabled={job !== null}
                onClick={() => setOld(one)}
                aria-label={t("Delete the data from before {at}", { at: exactly(one.at) })}
              >
                {t("Delete")}
              </Button>,
            ])}
          />
        </Box>
      )}
      {old && <ForgetForm old={old} onClose={() => setOld(null)} />}
      {open?.what === "take" && <TakeForm copy={open.copy} onClose={() => setOpen(null)} />}
      {open?.what === "restore" && <RestoreForm copy={open.copy} onClose={() => setOpen(null)} />}
    </>
  );
}

const MODES = { daily: t("Daily"), weekly: t("Weekly"), monthly: t("Monthly"), interval: t("Every few days") };
type Mode = keyof typeof MODES;
const modeOf = (rules: Rules): Mode => (rules.backup_weekday ? "weekly" : rules.backup_monthday ? "monthly" : rules.backup_every > 1 ? "interval" : "daily");

function Schedule({ rules, next }: { rules: Rules; next: string | null }) {
  const [draft, setDraft] = useState<Rules | null>(null);
  return (
    <Card className="gap-5! sm:px-6!">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground">
            <CalendarClock className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{t("Automatic backups")}</h2>
            <p className="text-muted-foreground">{t("Choose when backups run and how many copies to keep.")}</p>
          </div>
        </div>
        {!draft && (
          <Button onClick={() => setDraft(rules)}>
            <Pencil aria-hidden />
            {t("Edit schedule")}
          </Button>
        )}
      </div>
      {draft ? (
        <ScheduleForm draft={draft} setDraft={setDraft} />
      ) : (
        <div className="grid items-start gap-5 rounded-xl border border-border bg-muted/35 p-5 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium text-muted-foreground">{t("Current schedule")}</p>
            <InWords rules={rules} />
          </div>
          <div className="flex flex-col gap-2 border-border sm:border-s sm:ps-5">
            <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Clock3 className="size-3.5" aria-hidden />
              {t("Next scheduled backup")}
            </p>
            {next ? (
              <time dateTime={next} className="font-medium">
                {new Date(next).toLocaleString(locale, { dateStyle: "full", timeStyle: "short", timeZone: zone })}
              </time>
            ) : (
              "—"
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function InWords({ rules }: { rules: Rules }) {
  const time = hour(rules.backup_hour);
  const says = {
    daily: () => t("Every day at {time}.", { time }),
    weekly: () => t("Every {day} at {time}.", { day: weekday(rules.backup_weekday!), time }),
    monthly: () => t("On day {day} of every month at {time}.", { day: rules.backup_monthday!, time }),
    interval: () => t("Every {days} days at {time}.", { days: rules.backup_every, time }),
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-base font-medium">{says[modeOf(rules)]()}</p>
      <p className="flex items-center gap-1.5 text-muted-foreground" title={zone}>
        <Globe2 className="size-3.5 shrink-0" aria-hidden />
        {t("India Standard Time")}
      </p>
      <p>{many(rules.backup_keep, "Keep the most recent copy.", "Keep the {n} most recent copies.")}</p>
      {(rules.backup_monthday ?? 0) > 28 && <p className="text-muted-foreground">{t("In shorter months, the backup runs on the last day of the month.")}</p>}
    </div>
  );
}

function ScheduleForm({ draft, setDraft }: { draft: Rules; setDraft: (draft: Rules | null) => void }) {
  const save = useAct(
    () => call("PUT", "backups", draft),
    () => {
      say(t("Backup schedule saved"));
      setDraft(null);
    },
  );
  const mode = modeOf(draft);
  const change = (some: Partial<Rules>) => setDraft({ ...draft, ...some });
  const clean = { backup_every: 1, backup_weekday: null, backup_monthday: null };
  const start: Record<Mode, Partial<Rules>> = { daily: {}, weekly: { backup_weekday: 1 }, monthly: { backup_monthday: 1 }, interval: { backup_every: 2 } };
  const pick = (label: string, name: keyof Rules, values: number[], text: (value: number) => string | number) => (
    <Choice
      className="control h-10! bg-card! px-3!"
      label={label}
      name={name}
      value={draft[name]!}
      error={save.error}
      onChange={(event) => change({ [name]: Number(event.target.value) })}
    >
      {values.map((value) => (
        <option key={value} value={value}>
          {text(value)}
        </option>
      ))}
    </Choice>
  );
  return (
    <Form className="flex flex-col gap-5" onSubmit={() => save.mutate()}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(15rem,1fr)]">
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <Choice
            className="control h-10! bg-card! px-3!"
            label={t("Frequency")}
            name="mode"
            value={mode}
            onChange={(event) => change({ ...clean, ...start[event.target.value as Mode] })}
          >
            {Object.entries(MODES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Choice>
          {mode === "weekly" && pick(t("Day of the week"), "backup_weekday", upTo(7), weekday)}
          {mode === "monthly" && pick(t("Day of the month"), "backup_monthday", upTo(31), Number)}
          {mode === "interval" && pick(t("Interval (days)"), "backup_every", upTo(31).slice(1), Number)}
          {pick(
            t("Time"),
            "backup_hour",
            upTo(24).map((h) => h - 1),
            hour,
          )}
          {pick(t("Copies to keep"), "backup_keep", upTo(60), (n) => many(n, "{n} copy", "{n} copies"))}
        </div>
        <div aria-live="polite" className="flex flex-col gap-3 rounded-xl border border-primary/20 bg-accent/55 p-5">
          <p className="flex items-center gap-2 font-medium text-accent-foreground">
            <Eye className="size-4" aria-hidden />
            {t("Schedule preview")}
          </p>
          <InWords rules={draft} />
        </div>
      </div>
      <Problem error={save.error} />
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <Button kind="ghost" onClick={() => setDraft(null)}>
          {t("Cancel")}
        </Button>
        <Button kind="main" type="submit" disabled={save.isPending}>
          {save.isPending ? t("Saving…") : t("Save schedule")}
        </Button>
      </div>
    </Form>
  );
}

function CloudForm({ outside, onDone }: { outside: Outside | null; onDone: () => void }) {
  const save = useAct(
    (values: Record<string, string>) => call("PUT", "backups/outside", { ...values, is_on: "is_on" in values }),
    () => {
      say(t("Backup storage connected"));
      onDone();
    },
  );
  const { error } = save;
  const plain = { autoComplete: "off", autoCapitalize: "none", spellCheck: false, error };
  return (
    <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate({ ...values, region: values.region || "auto" })}>
      <p className="text-muted-foreground">
        {t(
          "Connect an S3-compatible bucket to keep every backup outside this computer too. If its disk breaks or it is stolen, the backups on it are gone as well.",
        )}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("Endpoint URL")} name="address" type="url" placeholder="https://s3.example.com" defaultValue={outside?.address} {...plain} />
        <Field label={t("Bucket")} name="bucket" defaultValue={outside?.bucket} {...plain} />
        <Field label={t("Access key ID")} name="key_id" defaultValue={outside?.key_id} {...plain} />
        <PasswordField
          label={t("Secret access key")}
          name="secret_key"
          autoComplete="off"
          error={error}
          hint={outside && t("Leave it empty to keep the one you entered.")}
        />
        <Field label={t("Region")} name="region" placeholder="auto" defaultValue={outside?.region ?? "auto"} {...plain} />
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">{t("More details")}</summary>
        <div className="mt-4 grid items-end gap-4 md:grid-cols-2">
          <Field label={t("Folder (optional)")} name="folder" defaultValue={outside?.folder} {...plain} />
          <Check name="is_on" label={t("Send every new copy there")} defaultChecked={outside?.is_on ?? true} />
        </div>
      </details>
      <Problem error={error} />
      <div className="flex items-center gap-2">
        <Button kind="main" type="submit" disabled={save.isPending}>
          {save.isPending ? t("Testing connection…") : t("Connect and save")}
        </Button>
        {outside && (
          <Button kind="ghost" onClick={onDone}>
            {t("Cancel")}
          </Button>
        )}
      </div>
    </Form>
  );
}

function Disconnect() {
  const forget = useAct(
    () => call("DELETE", "backups/outside"),
    () => say(t("Backup storage disconnected")),
  );
  return (
    <Button
      size="small"
      kind="danger"
      disabled={forget.isPending}
      onClick={() => confirm(t("Remove this S3 connection? Backups are then only on this computer.")) && forget.mutate(undefined, { onError: sayWhy })}
    >
      {t("Disconnect")}
    </Button>
  );
}

function TakeForm({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const take = useAct(
    (values: Record<string, string>) => post<{ link: string }>("backups/link", { file: copy.file, ...values }),
    ({ link }) => {
      location.assign(link.replace("/api/", api)); // the session of this tab is valid only there
      onClose();
    },
  );
  return (
    <Dialog title={t("Download this backup")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => take.mutate(values)}>
        <p className="text-muted-foreground">{t("Everything is in it: guests, wages, bills and accounts. Keep the file where nobody else can open it.")}</p>
        <PasswordField label={t("Your password")} name="password" autoComplete="current-password" error={take.error} />
        <Problem error={take.error} />
        <Actions onClose={onClose} busy={take.isPending} label={t("Download")} />
      </Form>
    </Dialog>
  );
}

function ForgetForm({ old, onClose }: { old: Before; onClose: () => void }) {
  const forget = useAct((values: Record<string, string>) => post("backups/forget", { file: old.file, ...values }), onClose);
  return (
    <Dialog title={t("Delete this old data?")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => forget.mutate(values)}>
        <p>{t("The data that was replaced on {at} is deleted for good. The running data and your backups stay.", { at: exactly(old.at) })}</p>
        <PasswordField label={t("Your password")} name="password" autoFocus autoComplete="current-password" error={forget.error} />
        <Problem error={forget.error} />
        <Actions onClose={onClose} busy={forget.isPending} label={t("Delete")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function RestoreForm({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const [word, setWord] = useState("");
  const restore = useAct((values: Record<string, string>) => post("backups/restore", { file: copy.file, ...values }), onClose);
  return (
    <Dialog title={t("Restore this backup?")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => restore.mutate(values)}>
        <div className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-destructive">
          <p>
            {t(
              "This overwrites all data with the backup taken on {at}. Every order, bill, payment and change since then disappears from the screens, and everybody is signed out.",
              { at: exactly(copy.at) },
            )}
          </p>
          <p>
            {t(
              "The copy is checked first; if it is damaged, nothing changes. The data of today stays on the server under another name, so a technician can still get it.",
            )}
          </p>
          <p>{t("Type RESTORE to confirm.")}</p>
        </div>
        <Field
          label={t("Confirmation")}
          name="word"
          placeholder="RESTORE"
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          value={word}
          onChange={(event) => setWord(event.target.value)}
          error={restore.error}
        />
        <PasswordField label={t("Your password")} name="password" autoComplete="current-password" error={restore.error} />
        <Problem error={restore.error} />
        <Actions
          onClose={onClose}
          busy={restore.isPending || word.trim().toUpperCase() !== "RESTORE"}
          label={restore.isPending ? t("Restoring…") : t("Confirm restore")}
          kind="danger"
        />
      </Form>
    </Dialog>
  );
}
