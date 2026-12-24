import { useState } from "react";
import type { ApiError } from "./api";
import { useLive } from "./live";
import { useMe } from "./session";
import { Choice, Field } from "./ui";
import { t } from "./words";

/** For anything that may need approval: someone who can approve is standing here and types their PIN, or their password when they have none. */
export function OnTheSpot({ error }: { error?: ApiError | null }) {
  const me = useMe();
  const [who, setWho] = useState("");
  const { data } = useLive<{ approvers: { id: number; name: string; is_owner: boolean; has_pin: boolean }[] }>("approvers");
  if (!data?.approvers.length) return null;
  const pin = data.approvers.find((person) => String(person.id) === who)?.has_pin ?? true;
  return (
    <details className="rounded-md border border-line px-3 py-2">
      <summary className="min-h-7 font-medium">{me.role === "manager" ? t("The Owner is here to approve") : t("A Manager is here to approve")}</summary>
      <div className="mt-3 grid gap-4 pb-2 sm:grid-cols-2">
        <Choice label={t("Who")} name="approver_id" value={who} onChange={(event) => setWho(event.target.value)} error={error}>
          <option value="">{t("Nobody")}</option>
          {data.approvers.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
              {person.is_owner && t(", Owner")}
            </option>
          ))}
        </Choice>
        <Field key={String(pin)} label={pin ? t("Their PIN") : t("Their password")} name="pin" type="password" inputMode={pin ? "numeric" : undefined} autoComplete="off" maxLength={pin ? 8 : 128} error={error} />
      </div>
    </details>
  );
}
export const onTheSpot = (values: Record<string, string>) => (values.approver_id ? { approver_id: Number(values.approver_id), pin: values.pin } : {});

