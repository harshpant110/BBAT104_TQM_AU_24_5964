import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Member, type Named, type NewPassword, type Team } from "../api";
import { useAct, useLive } from "../live";
import { queries, useMe } from "../session";
import { Actions, Button, Choice, Dialog, Field, Form, Loading, Mark, PageHead, Problem, when } from "../ui";
import { said, t } from "../words";

type Open = { what: "add" | "departments" | "devices" } | { what: "edit" | "password" | "switch" | "rights"; member: Member } | { what: "slip"; slip: NewPassword } | null;

export function TeamScreen() {
  const team = useQuery({ queryKey: ["team"], queryFn: () => call<Team>("GET", "team") });
  const [open, setOpen] = useState<Open>(null);
  const [group, setGroup] = useState("");
  const setsRights = useMe().permissions.includes("edit_roles");
  if (!team.data) return <Loading error={team.error} />;

  const { members, roles, departments } = team.data;
  const close = () => setOpen(null);
  const canAdd = roles.length > 0;
  return (
    <>
      <PageHead title={t("Team")}>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setOpen({ what: "devices" })}>{t("Shared devices")}</Button>
          <Button onClick={() => setOpen({ what: "departments" })}>{t("Departments")}</Button>
          {canAdd && (
            <Button kind="main" onClick={() => setOpen({ what: "add" })}>
              {roles.length === 1 ? t("Add a {name}", { name: said(roles[0]!.name) }) : t("Add a person")}
            </Button>
          )}
        </div>
      </PageHead>
      {departments.length > 0 && (
        <div className="mb-4 max-w-xs">
          <Choice label={t("Show")} name="department" value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="">{t("Everybody ({n})", { n: members.length })}</option>
            {departments.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name} ({members.filter((member) => member.department === one.id).length})
              </option>
            ))}
            <option value="none">{t("Without a department ({n})", { n: members.filter((member) => !member.department).length })}</option>
          </Choice>
        </div>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {members.filter((member) => !group || String(member.department ?? "none") === group).map((member) => (
          <li key={member.id} className="grid items-center gap-x-6 gap-y-2 px-4 py-3 lg:grid-cols-[1fr_14rem_27rem]">
            <div className="min-w-0">
              <p className={`font-semibold ${member.is_active ? "" : "text-quiet line-through"}`}>{member.full_name}</p>
              <p className="text-base text-quiet">
                {said(member.role_name)}
                {member.department && `, ${departments.find((one) => one.id === member.department)?.name}`}
                {member.username && ` · ${member.username}`}
                {member.phone && ` · ${member.phone}`}
              </p>
            </div>
            <p className="text-base text-quiet">{status(member)}</p>
            <div className="flex flex-wrap gap-2 lg:justify-end">
              {setsRights && member.role !== "owner" && (
                <Button onClick={() => setOpen({ what: "rights", member })} aria-label={t("Rights of {full_name}", { full_name: member.full_name })}>
                  {t("Rights")}
                </Button>
              )}
              {member.can_edit && (
                <>
                  <Button onClick={() => setOpen({ what: "edit", member })} aria-label={t("Edit {full_name}", { full_name: member.full_name })}>
                    {t("Edit")}
                  </Button>
                  {member.is_active && (
                    <Button onClick={() => setOpen({ what: "password", member })} aria-label={t("New password for {full_name}", { full_name: member.full_name })}>
                      {t("New password")}
                    </Button>
                  )}
                  <Button onClick={() => setOpen({ what: "switch", member })} aria-label={t("Switch {on} {full_name}", { on: member.is_active ? t("off") : t("on"), full_name: member.full_name })}>
                    {member.is_active ? t("Switch off") : t("Switch on")}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>

      {open?.what === "add" && <PersonForm roles={roles} departments={departments} onClose={close} onSlip={(slip) => setOpen({ what: "slip", slip })} />}
      {open?.what === "edit" && <PersonForm member={open.member} roles={roles} departments={departments} onClose={close} />}
      {open?.what === "devices" && <Devices onClose={close} />}
      {open?.what === "departments" && <DepartmentsForm departments={departments} onClose={close} />}
      {open?.what === "rights" && <RightsForm member={open.member} onClose={close} />}
      {open?.what === "password" && (
        <NewPasswordForm member={open.member} onClose={close} onSlip={(slip) => setOpen({ what: "slip", slip })} />
      )}
      {open?.what === "switch" && <SwitchForm member={open.member} onClose={close} />}
      {open?.what === "slip" && <Slip slip={open.slip} onClose={close} />}
    </>
  );
}

function status(member: Member) {
  if (!member.is_active) return t("Switched off");
  if (member.waiting_for_password) return t("Has a temporary password");
  return member.last_sign_in ? t("Last in {last_sign_in}", { last_sign_in: when(member.last_sign_in) }) : t("Never signed in");
}

type Device = { id: number; name: string; by: string; at: string; used_at: string | null; is_this: boolean };

/** Tablets and tills that several people use. Only on them people sign in with a PIN. */
function Devices({ onClose }: { onClose: () => void }) {
  const { data, error } = useLive<{ devices: Device[] }>("shared-devices");
  const change = useAct((run: () => Promise<unknown>) => run());
  return (
    <Dialog title={t("Shared devices")} onClose={onClose}>
      <div className="grid gap-4">
        <p className="text-quiet">{t("On a shared device people tap their name and type their PIN. Everyone chooses their PIN under their own name in the menu. The Owner, and people with a code app, always use their password.")}</p>
        {!data ? (
          <Loading error={error} />
        ) : (
          <>
            <ul className="divide-y divide-line empty:hidden">
              {data.devices.map((device) => (
                <li key={device.id} className="flex items-center justify-between gap-4 py-2">
                  <span>
                    <span className="font-medium">{device.name}</span> {device.is_this && <Mark tone="good">{t("This device")}</Mark>}
                    <span className="block text-base text-quiet">
                      {t("Since {at}, by {by}. {not}", { at: when(device.at), by: device.by, not: device.used_at ? t("Last used {used_at}.", { used_at: when(device.used_at) }) : t("Not used yet.") })}
                    </span>
                  </span>
                  <Button disabled={change.isPending} onClick={() => change.mutate(() => call("POST", `shared-devices/${device.id}/stop`))} aria-label={t("Stop sharing {name}", { name: device.name })}>
                    {t("Stop")}
                  </Button>
                </li>
              ))}
            </ul>
            {!data.devices.some((device) => device.is_this) && (
              <Form className="grid gap-4" onSubmit={(values) => change.mutate(() => call("POST", "shared-devices", values))}>
                <Field label={t("Name for this device")} name="name" maxLength={60} autoComplete="off" error={change.error} hint={t("Such as Tablet at the bar. It is only for the device you are using now.")} />
                <Button type="submit" kind="main" className="justify-self-start" disabled={change.isPending}>
                  {t("Share this device")}
                </Button>
              </Form>
            )}
            <Problem error={change.error} />
          </>
        )}
        <Button className="justify-self-end" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </Dialog>
  );
}

const refresh = () => queries.invalidateQueries({ queryKey: ["team"] });

function DepartmentsForm({ departments, onClose }: { departments: Named[]; onClose: () => void }) {
  const [rows, setRows] = useState<{ key: number; id?: number; name: string }[]>(departments.map((one) => ({ key: one.id, ...one })));
  const save = useMutation<Team, ApiError>({
    mutationFn: () => call("PUT", "departments", { names: rows.filter((row) => row.name.trim()).map(({ id, name }) => ({ id: id ?? null, name })) }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog title={t("Departments")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => save.mutate()}>
        <p className="text-quiet">{t("Such as Floor, Kitchen or Bar. Put people in them with Edit.")}</p>
        {rows.map((row, i) => (
          <div key={row.key} className="flex gap-2">
            <input className="control" aria-label={t("Department {i}", { i: i + 1 })} value={row.name} onChange={(event) => setRows(rows.map((one) => (one === row ? { ...row, name: event.target.value } : one)))} />
            <Button onClick={() => setRows(rows.filter((one) => one !== row))} aria-label={t("Remove {name}", { name: row.name || t("this one") })}>
              {t("Remove")}
            </Button>
          </div>
        ))}
        <Button className="justify-self-start" onClick={() => setRows([...rows, { key: -Date.now(), name: "" }])}>
          {t("Add a department")}
        </Button>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

type Right = { code: string; label: string; help: string; by_role: boolean; own: boolean | null; until: string | null };

/** What one person has more or less than their role. */
function RightsForm({ member, onClose }: { member: Member; onClose: () => void }) {
  const path = `team/${member.id}/rights`;
  const { data, error } = useQuery<{ rights: Right[] }, ApiError>({ queryKey: ["team", path], queryFn: () => call("GET", path), staleTime: 0 });
  const [changed, setChanged] = useState<Record<string, Pick<Right, "own" | "until">>>({});
  const rights = data?.rights.map((right) => ({ ...right, ...changed[right.code] }));
  const save = useMutation<unknown, ApiError>({
    mutationFn: () => call("PUT", path, { rights: rights!.filter((right) => right.own !== null).map(({ code, own, until }) => ({ code, gives: own, until: until || null })) }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog title={t("Rights of {full_name}", { full_name: member.full_name })} onClose={onClose} wide>
      {!rights ? (
        <Loading error={error} />
      ) : (
        <Form className="grid gap-4" onSubmit={() => save.mutate()}>
          <p className="text-quiet">{t("Everything here comes from the role {role_name}. Change a line only when this one person should differ.", { role_name: said(member.role_name) })}</p>
          <ul className="divide-y divide-line">
            {rights.map((right) => (
              <li key={right.code} className="grid items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[1fr_12rem]">
                <span>
                  <span className="block font-medium">{said(right.label)}</span>
                  <span className="block text-base text-quiet">{said(right.help)}</span>
                </span>
                <span className="grid gap-2">
                  <select
                    className="control"
                    aria-label={said(right.label)}
                    value={right.own === null ? "" : String(right.own)}
                    onChange={(event) => setChanged({ ...changed, [right.code]: { own: event.target.value === "" ? null : event.target.value === "true", until: right.until } })}
                  >
                    <option value="">{right.by_role ? t("Yes, by role") : t("No, by role")}</option>
                    {right.by_role ? <option value="false">{t("No, only this person")}</option> : <option value="true">{t("Yes, only this person")}</option>}
                    {right.own === right.by_role && <option value={String(right.own)}>{t("{no}, always", { no: right.own ? t("Yes") : t("No") })}</option>}
                  </select>
                  {right.own !== null && (
                    <label className="flex items-center gap-2 text-base text-quiet">
                      {t("Until")}
                      <input type="date" className="control" aria-label={t("{label}, last day", { label: said(right.label) })} value={right.until ?? ""} onChange={(event) => setChanged({ ...changed, [right.code]: { own: right.own, until: event.target.value } })} />
                    </label>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <Problem error={save.error} />
          <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
        </Form>
      )}
    </Dialog>
  );
}

function PersonForm({
  member,
  departments,
  roles,
  onClose,
  onSlip,
}: {
  member?: Member;
  departments: Named[];
  roles: Team["roles"];
  onClose: () => void;
  onSlip?: (slip: NewPassword) => void;
}) {
  const save = useMutation<Member | NewPassword, ApiError, Record<string, string>>({
    mutationFn: ({ department, ...rest }) => {
      const values = { ...rest, department: department ? Number(department) : null };
      return member ? call("PUT", `team/${member.id}`, values) : call("POST", "team", values);
    },
    onSuccess: (result) => {
      refresh();
      if ("temporary_password" in result) onSlip?.(result);
      else onClose();
    },
  });
  return (
    <Dialog title={member ? t("Edit {full_name}", { full_name: member.full_name }) : t("Add a person")} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Full name")} name="full_name" defaultValue={member?.full_name} autoComplete="off" error={save.error} />
        {!member && (
          <Field label={t("Username")} name="username" autoComplete="off" autoCapitalize="none" error={save.error} hint={t("They sign in with this. It cannot change later.")} />
        )}
        <Choice label={t("Role")} name="role" defaultValue={member?.role ?? roles[0]?.code} error={save.error}>
          {roles.map((role) => (
            <option key={role.code} value={role.code}>
              {said(role.name)}
            </option>
          ))}
        </Choice>
        {departments.length > 0 && (
          <Choice label={t("Department")} name="department" defaultValue={member?.department ?? ""} error={save.error}>
            <option value="">{t("None")}</option>
            {departments.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Choice>
        )}
        <Field label={t("Phone (optional)")} name="phone" type="tel" defaultValue={member?.phone ?? ""} autoComplete="off" error={save.error} />
        <Field label={t("Email (optional)")} name="email" type="email" defaultValue={member?.email ?? ""} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={member ? t("Save") : t("Add and show password")} />
      </Form>
    </Dialog>
  );
}

function NewPasswordForm({ member, onClose, onSlip }: { member: Member; onClose: () => void; onSlip: (slip: NewPassword) => void }) {
  const give = useMutation<NewPassword, ApiError>({
    mutationFn: () => call("POST", `team/${member.id}/password`),
    onSuccess: (slip) => {
      refresh();
      onSlip(slip);
    },
  });
  const reset = useMutation<Member, ApiError>({
    mutationFn: () => call("POST", `team/${member.id}/two-step/reset`),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog title={t("New password for {full_name}?", { full_name: member.full_name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => give.mutate()}>
        <p className="text-quiet">{t("Their old password and PIN stop working and they are signed out everywhere.")}</p>
        {member.two_step && (
          <p>
            {t("They also need the code from their app. ")}
            <button type="button" className="min-h-11 text-accent underline" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t("Their phone is lost: switch the code app off")}
            </button>
          </p>
        )}
        <Problem error={give.error ?? reset.error} />
        <Actions onClose={onClose} busy={give.isPending} label={t("Make a new password")} />
      </Form>
    </Dialog>
  );
}

function SwitchForm({ member, onClose }: { member: Member; onClose: () => void }) {
  const off = member.is_active;
  const change = useMutation<Member, ApiError, Record<string, string>>({
    mutationFn: (values) => call("POST", `team/${member.id}/switch-${off ? "off" : "on"}`, values),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog title={t("Switch {on} {full_name}?", { on: off ? t("off") : t("on"), full_name: member.full_name })} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => change.mutate(values)}>
        <p className="text-quiet">
          {off ? t("They are signed out at once and cannot sign in. Their past work stays in the records.") : t("They can sign in again with their old password.")}
        </p>
        <Field label={t("Reason")} name="reason" autoComplete="off" error={change.error} hint={t("This goes in the audit log.")} />
        <Problem error={change.error} />
        <Actions onClose={onClose} busy={change.isPending} label={off ? t("Switch off") : t("Switch on")} kind={off ? "danger" : "main"} />
      </Form>
    </Dialog>
  );
}

function Slip({ slip, onClose }: { slip: NewPassword; onClose: () => void }) {
  return (
    <Dialog title={t("Give this to {full_name}", { full_name: slip.member.full_name })} onClose={onClose}>
      <dl className="ticket mb-4">
        <dt>{t("Username")}</dt>
        <dd className="mb-3 text-xl font-semibold">{slip.member.username}</dd>
        <dt>{t("Temporary password")}</dt>
        <dd className="text-xl font-semibold break-all select-all">{slip.temporary_password}</dd>
      </dl>
      <p className="mb-4 text-quiet">{t("You will not see it again. They choose their own password when they first sign in.")}</p>
      <div className="flex justify-end">
        <Button kind="main" onClick={onClose}>
          {t("Done")}
        </Button>
      </div>
    </Dialog>
  );
}

