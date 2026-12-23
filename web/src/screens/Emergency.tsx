import type { Session } from "../api";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { setSession } from "../session";
import { Button, Check, Choice, Field, Form, Loading, PageHead, post, Problem, when } from "../ui";

type State = {
  can_borrow: { code: string; label: string; help: string }[];
  active: { permissions: string[]; reason: string; starts_at: string; ends_at: string } | null;
};

/** For when a Manager is missing: the Owner borrows a few permissions, which end by themselves. */
export function EmergencyScreen() {
  const { data, error } = useLive<State>("emergency");
  const learn = () => call<Session>("GET", "session").then(setSession); // the menu shows what is allowed now
  const start = useAct(
    (values: Record<string, string>) => post("emergency", { permissions: data!.can_borrow.map((p) => p.code).filter((code) => code in values), minutes: Number(values.minutes), reason: values.reason }),
    learn,
  );
  const end = useAct(() => post("emergency/end"), learn);
  if (!data) return <Loading error={error} />;
  const { active } = data;
  return (
    <>
      <PageHead title="Emergency access" />
      {active ? (
        <div className="grid max-w-xl gap-4 rounded-lg border border-accent bg-panel p-5">
          <p className="text-lg">
            On until <strong>{when(active.ends_at)}</strong>, then it ends by itself.
          </p>
          <ul className="list-disc pl-5">
            {data.can_borrow.filter((p) => active.permissions.includes(p.code)).map((p) => (
              <li key={p.code}>{p.label}</li>
            ))}
          </ul>
          <p className="text-quiet">“{active.reason}”</p>
          <Problem error={end.error} />
          <div>
            <Button kind="main" disabled={end.isPending} onClick={() => end.mutate()}>
              End it now
            </Button>
          </div>
        </div>
      ) : (
        <Form className="grid max-w-xl gap-4" onSubmit={(values) => start.mutate(values)}>
          <p className="text-quiet">If no Manager is there, you can do their work for a while. Everything you do is in the audit log. Discounts, refunds and roles cannot be borrowed.</p>
          <fieldset>
            <legend className="mb-1 font-medium">What you need</legend>
            {data.can_borrow.map((p) => (
              <Check key={p.code} name={p.code} label={p.label} hint={p.help} />
            ))}
          </fieldset>
          <Choice label="For how long" name="minutes" defaultValue="60" error={start.error}>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="120">2 hours</option>
            <option value="240">4 hours</option>
          </Choice>
          <Field label="Reason" name="reason" autoComplete="off" error={start.error} />
          <Problem error={start.error} />
          <div>
            <Button type="submit" kind="main" disabled={start.isPending}>
              Start emergency access
            </Button>
          </div>
        </Form>
      )}
    </>
  );
}
