import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Member, type NewPassword, type Team } from "../api";
import { queries } from "../session";
import { Actions, Button, Choice, Dialog, Field, Form, Loading, PageHead, Problem, when } from "../ui";

type Open = { what: "add" } | { what: "edit" | "password" | "switch"; member: Member } | { what: "slip"; slip: NewPassword } | null;

export function TeamScreen() {
  const team = useQuery({ queryKey: ["team"], queryFn: () => call<Team>("GET", "team") });
  const [open, setOpen] = useState<Open>(null);
  if (!team.data) return <Loading error={team.error} />;

  const { members, roles } = team.data;
  const close = () => setOpen(null);
  const canAdd = roles.length > 0;
  return (
    <>
      <PageHead title="Team">
        {canAdd && (
          <Button kind="main" onClick={() => setOpen({ what: "add" })}>
            {roles.length === 1 ? `Add a ${roles[0]!.name}` : "Add a person"}
          </Button>
        )}
      </PageHead>
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {members.map((member) => (
          <li key={member.id} className="grid items-center gap-x-6 gap-y-2 px-4 py-3 lg:grid-cols-[1fr_15rem_21rem]">
            <div className="min-w-0">
              <p className={`font-semibold ${member.is_active ? "" : "text-quiet line-through"}`}>{member.full_name}</p>
              <p className="text-base text-quiet">
                {member.role_name}
                {member.username && ` · ${member.username}`}
                {member.phone && ` · ${member.phone}`}
              </p>
            </div>
            <p className="text-base text-quiet">{status(member)}</p>
            {member.can_edit && (
              <div className="flex flex-wrap gap-2 lg:justify-end">
                <Button onClick={() => setOpen({ what: "edit", member })} aria-label={`Edit ${member.full_name}`}>
                  Edit
                </Button>
                {member.is_active && (
                  <Button onClick={() => setOpen({ what: "password", member })} aria-label={`New password for ${member.full_name}`}>
                    New password
                  </Button>
                )}
                <Button onClick={() => setOpen({ what: "switch", member })} aria-label={`Switch ${member.is_active ? "off" : "on"} ${member.full_name}`}>
                  {member.is_active ? "Switch off" : "Switch on"}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {open?.what === "add" && <PersonForm roles={roles} onClose={close} onSlip={(slip) => setOpen({ what: "slip", slip })} />}
      {open?.what === "edit" && <PersonForm member={open.member} roles={roles} onClose={close} />}
      {open?.what === "password" && (
        <NewPasswordForm member={open.member} onClose={close} onSlip={(slip) => setOpen({ what: "slip", slip })} />
      )}
      {open?.what === "switch" && <SwitchForm member={open.member} onClose={close} />}
      {open?.what === "slip" && <Slip slip={open.slip} onClose={close} />}
    </>
  );
}

function status(member: Member) {
  if (!member.is_active) return "Switched off";
  if (member.waiting_for_password) return "Has a temporary password";
  return member.last_sign_in ? `Last in ${when(member.last_sign_in)}` : "Never signed in";
}

const refresh = () => queries.invalidateQueries({ queryKey: ["team"] });

function PersonForm({
  member,
  roles,
  onClose,
  onSlip,
}: {
  member?: Member;
  roles: Team["roles"];
  onClose: () => void;
  onSlip?: (slip: NewPassword) => void;
}) {
  const save = useMutation<Member | NewPassword, ApiError, Record<string, string>>({
    mutationFn: (values) => (member ? call("PUT", `team/${member.id}`, values) : call("POST", "team", values)),
    onSuccess: (result) => {
      refresh();
      if ("temporary_password" in result) onSlip?.(result);
      else onClose();
    },
  });
  return (
    <Dialog title={member ? `Edit ${member.full_name}` : "Add a person"} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Full name" name="full_name" defaultValue={member?.full_name} autoComplete="off" error={save.error} />
        {!member && (
          <Field label="Username" name="username" autoComplete="off" autoCapitalize="none" error={save.error} hint="They sign in with this. It cannot change later." />
        )}
        <Choice label="Role" name="role" defaultValue={member?.role ?? roles[0]?.code} error={save.error}>
          {roles.map((role) => (
            <option key={role.code} value={role.code}>
              {role.name}
            </option>
          ))}
        </Choice>
        <Field label="Phone (optional)" name="phone" type="tel" defaultValue={member?.phone ?? ""} autoComplete="off" error={save.error} />
        <Field label="Email (optional)" name="email" type="email" defaultValue={member?.email ?? ""} autoComplete="off" error={save.error} />
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={member ? "Save" : "Add and show password"} />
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
  return (
    <Dialog title={`New password for ${member.full_name}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={() => give.mutate()}>
        <p className="text-quiet">Their old password stops working and they are signed out everywhere.</p>
        <Problem error={give.error} />
        <Actions onClose={onClose} busy={give.isPending} label="Make a new password" />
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
    <Dialog title={`Switch ${off ? "off" : "on"} ${member.full_name}?`} onClose={onClose}>
      <Form className="grid gap-4" onSubmit={(values) => change.mutate(values)}>
        <p className="text-quiet">
          {off ? "They are signed out at once and cannot sign in. Their past work stays in the records." : "They can sign in again with their old password."}
        </p>
        <Field label="Reason" name="reason" autoComplete="off" error={change.error} hint="This goes in the audit log." />
        <Problem error={change.error} />
        <Actions onClose={onClose} busy={change.isPending} label={off ? "Switch off" : "Switch on"} kind={off ? "danger" : "main"} />
      </Form>
    </Dialog>
  );
}

function Slip({ slip, onClose }: { slip: NewPassword; onClose: () => void }) {
  return (
    <Dialog title={`Give this to ${slip.member.full_name}`} onClose={onClose}>
      <dl className="ticket mb-4">
        <dt>Username</dt>
        <dd className="mb-3 text-xl font-semibold">{slip.member.username}</dd>
        <dt>Temporary password</dt>
        <dd className="text-xl font-semibold break-all select-all">{slip.temporary_password}</dd>
      </dl>
      <p className="mb-4 text-quiet">You will not see it again. They choose their own password when they first sign in.</p>
      <div className="flex justify-end">
        <Button kind="main" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}
