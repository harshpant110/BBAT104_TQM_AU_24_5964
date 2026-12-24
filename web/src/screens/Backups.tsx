import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { Saved } from "./Rules";
import { locale, said, t } from "../words";

type Copy = { file: string; at: string; size: number; is_checked: boolean; by_hand: boolean; outside_at: string | null };
type Outside = { address: string; region: string; bucket: string; folder: string; key_id: string; is_on: boolean; tried_at: string | null; problem: string };
type State = {
  rules: { backup_every: number; backup_weekday: number | null; backup_monthday: number | null; backup_hour: number; backup_keep: number };
  copies: Copy[];
  last_good: string | null;
  last_failed: string | null;
  is_late: boolean;
  job: { what: "make" | "restore"; file: string; is_running: boolean; is_stuck: boolean } | null;
  problem: string;
  restored: { file: string; at: string; by: string } | null;
  outside: Outside | null;
};

const large = (bytes: number) => (bytes < 1_000_000 ? t("{x} KB", { x: Math.max(1, Math.round(bytes / 1000)) }) : t("{bytes} MB", { bytes: (bytes / 1_000_000).toLocaleString("en-IN", { maximumFractionDigits: 1 }) }));
const hour = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/** Copies of all data. The backup service makes them; this screen tells it when, and shows what came of it. */
export function BackupsScreen() {
  const { data, error } = useLive<State>("backups", { every: 5 });
  const [open, setOpen] = useState<{ what: "take" | "restore"; copy: Copy } | { what: "outside" } | null>(null);
  const make = useAct(() => post("backups/now"));
  const [how, setHow] = useState<"days" | "weekday" | "monthday" | null>(null);
  const save = useAct((values: Record<string, string>) => call("PUT", "backups", values));
  if (!data) return <Loading error={error} />;
  const close = () => setOpen(null);
  const { job, outside, rules } = data;
  const kind = how ?? (rules.backup_weekday ? "weekday" : rules.backup_monthday ? "monthday" : "days");
  return (
    <>
      <PageHead title={t("Backups")}>
        <Button kind="main" disabled={make.isPending || job !== null} onClick={() => make.mutate()}>
          {t("Make a copy now")}
        </Button>
      </PageHead>
      <div className="mb-8 max-w-2xl" role="status">
        <p className={data.is_late || (data.last_failed && !job) ? "text-bad" : ""}>
          {data.last_good ? t("The last good copy is from {last_good}. It was restored and compared to be sure.", { last_good: when(data.last_good) }) : t("There is no good copy of your data yet.")}
          {data.last_failed && t(" The newest try failed on {last_failed}.", { last_failed: when(data.last_failed) })}
        </p>
        {job &&
          (job.is_stuck ? (
            <p className="text-bad">{t("The backup service does not answer. Ask whoever looks after the computer to start it.")}</p>
          ) : (
            <p className="text-accent">
              {job.what === "make" ? t("A copy is being made. That takes a minute or two.") : t("{file} is being put back. Everybody is signed out when it is done.", { file: job.file })}
            </p>
          ))}
        {!job && data.problem && <p className="text-bad">{said(data.problem)}</p>}
        {data.restored && (
          <p className="text-quiet">
            {t("{file} was put back on {at}, by {by}.", { file: data.restored.file, at: when(data.restored.at), by: data.restored.by })}
          </p>
        )}
      </div>
      <Problem error={make.error} />

      <Section title={t("Copies on this computer")}>
        <Rows
          head={[t("Made"), t("Size"), t("Outside"), ""]}
          right={[1]}
          rows={data.copies.map((copy) => [
            <span key="at">
              {when(copy.at)} {!copy.is_checked && <Mark>{t("Not checked yet")}</Mark>}
              <span className="block text-base text-quiet wrap-anywhere">
                {copy.file}
                {copy.by_hand && t(", made by hand")}
              </span>
            </span>,
            large(copy.size),
            copy.outside_at ? when(copy.outside_at) : "",
            <span key="do" className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setOpen({ what: "take", copy })} aria-label={t("Download the copy of {at}", { at: when(copy.at) })}>
                {t("Download")}
              </Button>
              <Button disabled={job !== null} onClick={() => setOpen({ what: "restore", copy })} aria-label={t("Put back the copy of {at}", { at: when(copy.at) })}>
                {t("Put back")}
              </Button>
            </span>,
          ])}
          empty={t("No copies yet.")}
        />
      </Section>

      <div className="grid gap-x-12 md:grid-cols-2">
        <Section title={t("When")}>
          <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
            <div className="grid grid-cols-2 gap-4">
              <Choice label={t("How often")} name="how" value={kind} onChange={(event) => setHow(event.target.value as "days" | "weekday" | "monthday")}>
                <option value="days">{t("Every so many days")}</option>
                <option value="weekday">{t("On a day of the week")}</option>
                <option value="monthday">{t("On a day of the month")}</option>
              </Choice>
              {kind === "days" && (
                <Choice label={t("Days")} name="backup_every" defaultValue={rules.backup_every} error={save.error}>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((days) => (
                    <option key={days} value={days}>
                      {days === 1 ? t("Every day") : t("Every {days} days", { days })}
                    </option>
                  ))}
                </Choice>
              )}
              {kind === "weekday" && (
                <Choice label={t("Day")} name="backup_weekday" defaultValue={rules.backup_weekday ?? 1} error={save.error}>
                  {Array.from({ length: 7 }, (_, i) => i + 1).map((day) => (
                    <option key={day} value={day}>
                      {new Date(2026, 0, 4 + day).toLocaleDateString(locale, { weekday: "long" })}
                    </option>
                  ))}
                </Choice>
              )}
              {kind === "monthday" && (
                <Choice label={t("Day")} name="backup_monthday" defaultValue={rules.backup_monthday ?? 1} error={save.error} hint={t("In a shorter month, its last day.")}>
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ))}
                </Choice>
              )}
              <Choice label={t("At")} name="backup_hour" defaultValue={rules.backup_hour} error={save.error} hint={t("Best at night.")}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hour(h)}
                  </option>
                ))}
              </Choice>
            </div>
            <Field label={t("How many to keep")} name="backup_keep" type="number" min={1} max={60} defaultValue={rules.backup_keep} error={save.error} hint={t("The oldest one goes when a new one is made.")} />
            <Problem error={save.error} />
            <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
          </Form>
        </Section>

        <Section title={t("Outside this computer")} side={<Button onClick={() => setOpen({ what: "outside" })}>{outside ? t("Change") : t("Set it up")}</Button>}>
          {!outside ? (
            <p className="text-bad">{t("Copies are only on this computer. If its disk breaks or it is stolen, they are gone too. Send them to storage on the internet, or download one often.")}</p>
          ) : !outside.is_on ? (
            <p className="text-bad">{t("Switched off. Copies are only on this computer.")}</p>
          ) : (
            <>
              <p>
                {t("Every new copy goes to")} <strong className="wrap-anywhere">{[outside.bucket, outside.folder].filter(Boolean).join("/")}</strong> {t("at {address}.", { address: outside.address.replace("https://", "") })}
              </p>
              {outside.problem ? <p className="text-bad">{t("{problem} RestroFlow tries again every hour.", { problem: said(outside.problem) })}</p> : outside.tried_at && <p className="text-quiet">{t("The last one went there on {tried_at}.", { tried_at: when(outside.tried_at) })}</p>}
            </>
          )}
          <p className="mt-3 text-quiet">{t("Also keep a copy of the file .env somewhere safe. Without the SECRET_KEY in it, payment keys and code apps have to be set up again.")}</p>
        </Section>
      </div>

      {open?.what === "take" && <TakeForm copy={open.copy} onClose={close} />}
      {open?.what === "restore" && <RestoreForm copy={open.copy} onClose={close} />}
      {open?.what === "outside" && <OutsideForm outside={outside} onClose={close} />}
    </>
  );
}

function TakeForm({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const take = useAct(
    (values: Record<string, string>) => post<{ link: string }>("backups/link", { file: copy.file, ...values }),
    ({ link }) => {
      location.assign(link);
      onClose();
    },
  );
  return (
    <Dialog title={t("Download this copy")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => take.mutate(values)}>
        <p>{t("Everything is in it: guests, wages, bills and accounts. Keep the file where nobody else can open it.")}</p>
        <Field label={t("Your password")} name="password" type="password" autoComplete="current-password" error={take.error} />
        <Problem error={take.error} />
        <Actions onClose={onClose} busy={take.isPending} label={t("Download")} />
      </Form>
    </Dialog>
  );
}

function RestoreForm({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const restore = useAct((values: Record<string, string>) => post("backups/restore", { file: copy.file, ...values }), onClose);
  return (
    <Dialog title={t("Put this copy back?")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => restore.mutate(values)}>
        <p>
          {t("RestroFlow goes back to how it was on")} <strong>{when(copy.at)}</strong>{t(". Every order, bill, payment and change since then disappears from the screens, and new bills take the same numbers again. Everybody is signed out.")}
        </p>
        <p className="text-quiet">{t("The copy is checked first; if it is damaged, nothing changes. The data of today stays on the server under another name, so a technician can still get it.")}</p>
        <Field label={t("Type RESTORE")} name="word" autoComplete="off" autoCapitalize="characters" error={restore.error} />
        <Field label={t("Your password")} name="password" type="password" autoComplete="current-password" error={restore.error} />
        <Problem error={restore.error} />
        <Actions onClose={onClose} busy={restore.isPending} label={t("Put it back")} kind="danger" />
      </Form>
    </Dialog>
  );
}

function OutsideForm({ outside, onClose }: { outside: Outside | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => call("PUT", "backups/outside", { ...values, is_on: "is_on" in values }), onClose);
  const { error } = save;
  return (
    <Dialog title={t("Copies outside this computer")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">{t("Any storage that speaks the S3 language works, such as Amazon S3, Cloudflare R2 or Backblaze B2. Make a private bucket there, and a key for only that bucket. The provider shows you these six things.")}</p>
        <Field label={t("Address")} name="address" type="url" defaultValue={outside?.address} autoComplete="off" placeholder="https://s3.ap-south-1.amazonaws.com" error={error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Region")} name="region" defaultValue={outside?.region} autoComplete="off" autoCapitalize="none" placeholder="ap-south-1" error={error} />
          <Field label={t("Bucket")} name="bucket" defaultValue={outside?.bucket} autoComplete="off" autoCapitalize="none" error={error} />
        </div>
        <Field label={t("Folder (optional)")} name="folder" defaultValue={outside?.folder} autoComplete="off" autoCapitalize="none" error={error} />
        <Field label={t("Key ID")} name="key_id" defaultValue={outside?.key_id} autoComplete="off" autoCapitalize="none" error={error} />
        <Field label={t("Secret key")} name="secret_key" type="password" autoComplete="off" error={error} hint={outside ? t("Leave it empty to keep the one you entered.") : t("It is stored locked and never shown again.")} />
        <Check name="is_on" label={t("Send every new copy there")} defaultChecked={outside?.is_on ?? true} />
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label={save.isPending ? t("Trying it…") : t("Try it and save")} />
      </Form>
    </Dialog>
  );
}

