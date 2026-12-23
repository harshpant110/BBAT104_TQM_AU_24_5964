import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { Actions, Button, Check, Choice, Dialog, Field, Form, Loading, Mark, PageHead, post, Problem, Rows, Section, when } from "../ui";
import { Saved } from "./Rules";

type Copy = { file: string; at: string; size: number; is_checked: boolean; by_hand: boolean; outside_at: string | null };
type Outside = { address: string; region: string; bucket: string; folder: string; key_id: string; is_on: boolean; tried_at: string | null; problem: string };
type State = {
  rules: { backup_every: number; backup_hour: number; backup_keep: number };
  copies: Copy[];
  last_good: string | null;
  last_failed: string | null;
  is_late: boolean;
  job: { what: "make" | "restore"; file: string; is_running: boolean; is_stuck: boolean } | null;
  problem: string;
  restored: { file: string; at: string; by: string } | null;
  outside: Outside | null;
};

const large = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} MB`);
const hour = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? "am" : "pm"}`;

/** Copies of all data. The backup service makes them; this screen tells it when, and shows what came of it. */
export function BackupsScreen() {
  const { data, error } = useLive<State>("backups", { every: 5 });
  const [open, setOpen] = useState<{ what: "take" | "restore"; copy: Copy } | { what: "outside" } | null>(null);
  const make = useAct(() => post("backups/now"));
  const save = useAct((values: Record<string, string>) => call("PUT", "backups", values));
  if (!data) return <Loading error={error} />;
  const close = () => setOpen(null);
  const { job, outside, rules } = data;
  return (
    <>
      <PageHead title="Backups">
        <Button kind="main" disabled={make.isPending || job !== null} onClick={() => make.mutate()}>
          Make a copy now
        </Button>
      </PageHead>
      <div className="mb-8 max-w-2xl" role="status">
        <p className={data.is_late || (data.last_failed && !job) ? "text-bad" : ""}>
          {data.last_good ? `The last good copy is from ${when(data.last_good)}. It was restored and compared to be sure.` : "There is no good copy of your data yet."}
          {data.last_failed && ` The newest try failed on ${when(data.last_failed)}.`}
        </p>
        {job &&
          (job.is_stuck ? (
            <p className="text-bad">The backup service does not answer. Ask whoever looks after the computer to start it.</p>
          ) : (
            <p className="text-accent">
              {job.what === "make" ? "A copy is being made. That takes a minute or two." : `${job.file} is being put back. Everybody is signed out when it is done.`}
            </p>
          ))}
        {!job && data.problem && <p className="text-bad">{data.problem}</p>}
        {data.restored && (
          <p className="text-quiet">
            {data.restored.file} was put back on {when(data.restored.at)}, by {data.restored.by}.
          </p>
        )}
      </div>
      <Problem error={make.error} />

      <Section title="Copies on this computer">
        <Rows
          head={["Made", "Size", "Outside", ""]}
          right={[1]}
          rows={data.copies.map((copy) => [
            <span key="at">
              {when(copy.at)} {!copy.is_checked && <Mark>Not checked yet</Mark>}
              <span className="block text-base text-quiet wrap-anywhere">
                {copy.file}
                {copy.by_hand && ", made by hand"}
              </span>
            </span>,
            large(copy.size),
            copy.outside_at ? when(copy.outside_at) : "",
            <span key="do" className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => setOpen({ what: "take", copy })} aria-label={`Download the copy of ${when(copy.at)}`}>
                Download
              </Button>
              <Button disabled={job !== null} onClick={() => setOpen({ what: "restore", copy })} aria-label={`Put back the copy of ${when(copy.at)}`}>
                Put back
              </Button>
            </span>,
          ])}
          empty="No copies yet."
        />
      </Section>

      <div className="grid gap-x-12 md:grid-cols-2">
        <Section title="When">
          <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
            <div className="grid grid-cols-2 gap-4">
              <Choice label="How often" name="backup_every" defaultValue={rules.backup_every} error={save.error}>
                {Array.from({ length: 31 }, (_, i) => i + 1).map((days) => (
                  <option key={days} value={days}>
                    {days === 1 ? "Every day" : days === 7 ? "Every week" : days === 30 ? "Every month (30 days)" : `Every ${days} days`}
                  </option>
                ))}
              </Choice>
              <Choice label="At" name="backup_hour" defaultValue={rules.backup_hour} error={save.error} hint="Best at night.">
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hour(h)}
                  </option>
                ))}
              </Choice>
            </div>
            <Field label="How many to keep" name="backup_keep" type="number" min={1} max={60} defaultValue={rules.backup_keep} error={save.error} hint="The oldest one goes when a new one is made." />
            <Problem error={save.error} />
            <Saved label="Save" busy={save.isPending} done={save.isSuccess} />
          </Form>
        </Section>

        <Section title="Outside this computer" side={<Button onClick={() => setOpen({ what: "outside" })}>{outside ? "Change" : "Set it up"}</Button>}>
          {!outside ? (
            <p className="text-bad">Copies are only on this computer. If its disk breaks or it is stolen, they are gone too. Send them to storage on the internet, or download one often.</p>
          ) : !outside.is_on ? (
            <p className="text-bad">Switched off. Copies are only on this computer.</p>
          ) : (
            <>
              <p>
                Every new copy goes to <strong className="wrap-anywhere">{[outside.bucket, outside.folder].filter(Boolean).join("/")}</strong> at {outside.address.replace("https://", "")}.
              </p>
              {outside.problem ? <p className="text-bad">{outside.problem} RestroFlow tries again every hour.</p> : outside.tried_at && <p className="text-quiet">The last one went there on {when(outside.tried_at)}.</p>}
            </>
          )}
          <p className="mt-3 text-quiet">Also keep a copy of the file .env somewhere safe. Without the SECRET_KEY in it, payment keys and code apps have to be set up again.</p>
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
    <Dialog title="Download this copy" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => take.mutate(values)}>
        <p>Everything is in it: guests, wages, bills and accounts. Keep the file where nobody else can open it.</p>
        <Field label="Your password" name="password" type="password" autoComplete="current-password" error={take.error} />
        <Problem error={take.error} />
        <Actions onClose={onClose} busy={take.isPending} label="Download" />
      </Form>
    </Dialog>
  );
}

function RestoreForm({ copy, onClose }: { copy: Copy; onClose: () => void }) {
  const restore = useAct((values: Record<string, string>) => post("backups/restore", { file: copy.file, ...values }), onClose);
  return (
    <Dialog title="Put this copy back?" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => restore.mutate(values)}>
        <p>
          RestroFlow goes back to how it was on <strong>{when(copy.at)}</strong>. Every order, bill, payment and change since then disappears from the screens, and new bills take the same numbers again. Everybody is signed out.
        </p>
        <p className="text-quiet">The copy is checked first; if it is damaged, nothing changes. The data of today stays on the server under another name, so a technician can still get it.</p>
        <Field label="Type RESTORE" name="word" autoComplete="off" autoCapitalize="characters" error={restore.error} />
        <Field label="Your password" name="password" type="password" autoComplete="current-password" error={restore.error} />
        <Problem error={restore.error} />
        <Actions onClose={onClose} busy={restore.isPending} label="Put it back" kind="danger" />
      </Form>
    </Dialog>
  );
}

function OutsideForm({ outside, onClose }: { outside: Outside | null; onClose: () => void }) {
  const save = useAct((values: Record<string, string>) => call("PUT", "backups/outside", { ...values, is_on: "is_on" in values }), onClose);
  const { error } = save;
  return (
    <Dialog title="Copies outside this computer" onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <p className="text-quiet">Any storage that speaks the S3 language works, such as Amazon S3, Cloudflare R2 or Backblaze B2. Make a private bucket there, and a key for only that bucket. The provider shows you these six things.</p>
        <Field label="Address" name="address" type="url" defaultValue={outside?.address} autoComplete="off" placeholder="https://s3.ap-south-1.amazonaws.com" error={error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Region" name="region" defaultValue={outside?.region} autoComplete="off" autoCapitalize="none" placeholder="ap-south-1" error={error} />
          <Field label="Bucket" name="bucket" defaultValue={outside?.bucket} autoComplete="off" autoCapitalize="none" error={error} />
        </div>
        <Field label="Folder (optional)" name="folder" defaultValue={outside?.folder} autoComplete="off" autoCapitalize="none" error={error} />
        <Field label="Key ID" name="key_id" defaultValue={outside?.key_id} autoComplete="off" autoCapitalize="none" error={error} />
        <Field label="Secret key" name="secret_key" type="password" autoComplete="off" error={error} hint={outside ? "Leave it empty to keep the one you entered." : "It is stored locked and never shown again."} />
        <Check name="is_on" label="Send every new copy there" defaultChecked={outside?.is_on ?? true} />
        <Problem error={error} />
        <Actions onClose={onClose} busy={save.isPending} label={save.isPending ? "Trying it…" : "Try it and save"} />
      </Form>
    </Dialog>
  );
}
