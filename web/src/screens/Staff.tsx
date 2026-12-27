import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Pencil, Percent, ShieldCheck, Trash2, X } from "lucide-react";
import { useState } from "react";
import { type ApiError, call, type Member, type Named, type NewPassword, type Team } from "../api";
import { useAct, useLive } from "../live";
import { useMe } from "../session";
import { dayBefore } from "../stock";
import { say, sayWhy } from "../toast";
import {
  Button,
  Card,
  Choice,
  Dialog,
  Field,
  Foot,
  Form,
  inRupees,
  Loading,
  Mark,
  MoneyField,
  PasswordField,
  Problem,
  paise,
  post,
  Rows,
  Skeleton,
  Switch,
} from "../ui";
import { many, said, t } from "../words";
import { grouped } from "./Roles";

type Open = { what: "add" } | { what: "access" | "limit" | "edit"; member: Member } | null;

export function StaffScreen() {
  const me = useMe();
  const { data, error } = useLive<Team>("team");
  const [open, setOpen] = useState<Open>(null);
  const [group, setGroup] = useState("all");
  const act = useAct((run: () => Promise<unknown>) => run());
  if (!data) return error ? <Loading error={error} /> : <Skeleton className="h-64 rounded-xl!" />;

  const { members, departments, roles } = data;
  const close = () => setOpen(null);
  const does = (run: () => Promise<unknown>, done: string) => act.mutate(run, { onSuccess: () => say(done), onError: sayWhy });
  const shown = members.filter((one) => group === "all" || String(one.department ?? "none") === group);
  const filters = [
    { value: "all", name: t("Everyone") },
    ...departments.map((one) => ({ value: String(one.id), name: one.name })),
    { value: "none", name: t("No department") },
  ];
  const small = "h-8! gap-1! px-2! text-xs!";
  const actions = (member: Member) => {
    const name = member.full_name;
    if (member.id === me.id || !member.can_edit) return null;
    return (
      <div className="flex items-center justify-end gap-1">
        {me.permissions.includes("edit_roles") && (
          <Button
            kind="ghost"
            size="small"
            className={small}
            aria-label={t("Access exceptions for {name}", { name })}
            onClick={() => setOpen({ what: "access", member })}
          >
            <ShieldCheck /> <span className="max-sm:hidden">{t("Access")}</span>{" "}
            {member.exceptions > 0 && <span className="tabular-nums">{member.exceptions}</span>}
          </Button>
        )}
        <Button
          kind="ghost"
          size="small"
          className={small}
          aria-label={t("Discount limit for {name}", { name })}
          onClick={() => setOpen({ what: "limit", member })}
        >
          <Percent /> <span className="max-sm:hidden">{t("Discount limit")}</span>
        </Button>
        <Button
          kind="ghost"
          size="small"
          className={`${small} text-muted-foreground`}
          title={t("Reset two-factor authentication (lost device)")}
          onClick={() =>
            confirm(t("Turn off two-factor authentication for {name}? They will sign in with just their password until they set it up again.", { name })) &&
            does(() => post(`team/${member.id}/two-step/reset`), t("Two-factor authentication reset for {name}", { name }))
          }
        >
          {t("Reset 2FA")}
        </Button>
        <Button
          kind="ghost"
          size="icon"
          className="text-muted-foreground hover:text-destructive"
          title={t("Delete staff account")}
          aria-label={t("Delete {name}", { name })}
          onClick={() =>
            confirm(t("Delete {name}? This cannot be undone.", { name })) && does(() => call("DELETE", `team/${member.id}`), t("{name} deleted", { name }))
          }
        >
          <Trash2 />
        </Button>
      </div>
    );
  };
  return (
    <>
      <Card className="px-6!">
        <div className="flex items-center justify-between">
          <h2 className="text-[18px] font-medium">{t("Staff accounts")}</h2>
          <Button kind="main" size="small" onClick={() => setOpen({ what: "add" })}>
            {t("Add staff")}
          </Button>
        </div>
        {departments.length > 0 && (
          <div role="group" aria-label={t("Filter by department")} className="flex flex-wrap gap-1.5">
            {filters.map((one) => (
              <button
                key={one.value}
                type="button"
                aria-pressed={group === one.value}
                onClick={() => setGroup(one.value)}
                className="min-h-8 rounded-full border border-border px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
              >
                {one.name}
              </button>
            ))}
          </div>
        )}
        {shown.length ? (
          <Rows
            bare
            head={[
              t("Name"),
              <span className="max-md:hidden">{t("Contact")}</span>,
              t("Role"),
              <span className="max-md:hidden">{t("Department")}</span>,
              <span className="max-lg:hidden">{t("Branches")}</span>,
              t("Active"),
              "",
            ]}
            right={[5, 6]}
            narrow={6}
            rows={shown.map((member) => [
              member.can_edit ? (
                <button
                  type="button"
                  title={t("Edit {full_name}", { full_name: member.full_name })}
                  className="font-medium"
                  onClick={() => setOpen({ what: "edit", member })}
                >
                  {member.full_name}
                </button>
              ) : (
                <span className="font-medium">{member.full_name}</span>
              ),
              <span className="text-muted-foreground max-md:hidden">{member.email || member.phone || "—"}</span>,
              <Mark>
                <span className="font-normal">{said(member.role_name)}</span>
              </Mark>,
              <span className="text-muted-foreground max-md:hidden">{departments.find((one) => one.id === member.department)?.name ?? "—"}</span>,
              <span className="text-muted-foreground max-lg:hidden">{t("Main Branch")}</span>,
              <Switch
                label={t("{name} active", { name: member.full_name })}
                on={member.is_active}
                disabled={act.isPending}
                onChange={(on) =>
                  does(
                    () => post(`team/${member.id}/switch-${on ? "on" : "off"}`, {}),
                    on ? t("{name} enabled", { name: member.full_name }) : t("{name} disabled", { name: member.full_name }),
                  )
                }
              />,
              actions(member),
            ])}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-sm">
            <p className="font-medium">{t("No staff in this department")}</p>
            <p className="text-muted-foreground">{t("Choose another filter above.")}</p>
          </div>
        )}
      </Card>
      <Departments departments={departments} members={members} />
      {open?.what === "add" && <NewAccount roles={roles} departments={departments} onClose={close} />}
      {open?.what === "edit" && <EditAccount member={open.member} roles={roles} departments={departments} onClose={close} />}
      {open?.what === "access" && <Access member={open.member} onClose={close} />}
      {open?.what === "limit" && <Limit member={open.member} onClose={close} />}
    </>
  );
}

/** The server takes the whole list each time; here one name changes at a time. */
function Departments({ departments, members }: { departments: Named[]; members: Member[] }) {
  const [renamed, setRenamed] = useState<number | null>(null);
  const [fresh, setFresh] = useState("");
  const save = useAct((names: { id: number | null; name: string }[]) => call<Team>("PUT", "departments", { names }));
  const change = (names: { id: number | null; name: string }[], onSuccess?: () => void) => save.mutate(names, { onSuccess, onError: sayWhy });
  const icon = "text-muted-foreground [&_svg]:size-3.5!";
  return (
    <Card className="px-6!">
      <div>
        <h2 className="text-[18px] font-medium">{t("Departments")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Group staff by team (Kitchen, Front of house, Accounts). Departments are labels only; what someone can do comes from their role.")}
        </p>
      </div>
      <form
        noValidate
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const name = fresh.trim();
          if (name) change([...departments, { id: null, name }], () => (setFresh(""), say(t("{n} added", { n: name }))));
        }}
      >
        <input
          value={fresh}
          onChange={(event) => setFresh(event.target.value)}
          aria-label={t("New department name")}
          placeholder={t("New department")}
          maxLength={60}
          autoComplete="off"
          className="control"
        />
        <Button type="submit" kind="main" size="small" disabled={!fresh.trim() || save.isPending}>
          {t("Add")}
        </Button>
      </form>
      {departments.length ? (
        <ul className="flex flex-wrap gap-2">
          {departments.map((one) => (
            <li key={one.id} className="flex items-center gap-1 rounded-lg border border-border bg-background py-1 pr-1 pl-3 text-sm">
              {renamed === one.id ? (
                <form
                  noValidate
                  className="flex items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const name = String(new FormData(event.currentTarget).get("name")).trim();
                    change(
                      departments.map((other) => (other === one ? { id: one.id, name } : other)),
                      () => setRenamed(null),
                    );
                  }}
                >
                  <input
                    name="name"
                    autoFocus
                    aria-label={t("Rename {name}", { name: one.name })}
                    defaultValue={one.name}
                    maxLength={60}
                    className="control h-7 w-36"
                  />
                  <Button type="submit" kind="ghost" size="icon" aria-label={t("Save name")}>
                    <Check />
                  </Button>
                  <Button kind="ghost" size="icon" aria-label={t("Cancel")} onClick={() => setRenamed(null)}>
                    <X />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="font-medium">{one.name}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">{members.filter((member) => member.department === one.id).length}</span>
                  <Button kind="ghost" size="icon" className={icon} aria-label={t("Rename {name}", { name: one.name })} onClick={() => setRenamed(one.id)}>
                    <Pencil />
                  </Button>
                  <Button
                    kind="ghost"
                    size="icon"
                    className={`${icon} hover:text-destructive`}
                    aria-label={t("Delete {name}", { name: one.name })}
                    onClick={() =>
                      confirm(
                        t("Delete the {name} department? Its {users} staff will be kept, just unassigned.", {
                          name: one.name,
                          users: members.filter((member) => member.department === one.id).length,
                        }),
                      ) && change(departments.filter((other) => other !== one))
                    }
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t("No departments yet. Add your first one above.")}</p>
      )}
    </Card>
  );
}

const DepartmentChoice = ({ departments, value }: { departments: Named[]; value?: number | null }) =>
  departments.length > 0 && (
    <Choice label={t("Department (optional)")} name="department" defaultValue={value ?? ""}>
      <option value="">{t("No department")}</option>
      {departments.map((one) => (
        <option key={one.id} value={one.id}>
          {one.name}
        </option>
      ))}
    </Choice>
  );

function NewAccount({ roles, departments, onClose }: { roles: Team["roles"]; departments: Named[]; onClose: () => void }) {
  const add = useAct(
    ({ department, branch: _, ...rest }: Record<string, string>) => post<NewPassword>("team", { ...rest, department: department ? Number(department) : null }),
    ({ member }) => {
      say(t("{name} added", { name: member.full_name }));
      onClose();
    },
  );
  const submit = (values: Record<string, string>) => {
    if (!values.role) return say(t("Choose a role"), true);
    if (!values.branch) return say(t("Select at least one branch"), true);
    if (!values.password) return say(t("Enter a password"), true); // without one the server makes a temporary one, and nobody would see it
    add.mutate(values);
  };
  return (
    <Dialog title={t("New staff account")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={submit}>
        <Field label={t("Name")} name="full_name" autoFocus autoComplete="off" error={add.error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Email")} name="email" type="email" autoComplete="off" error={add.error} />
          <Field label={t("Phone")} name="phone" type="tel" autoComplete="off" error={add.error} />
        </div>
        <PasswordField label={t("Password")} name="password" autoComplete="new-password" error={add.error} />
        <Choice label={t("Role")} name="role" defaultValue="" className="control w-fit" error={add.error}>
          <option value="" disabled>
            {t("Select role")}
          </option>
          {roles.map((role) => (
            <option key={role.code} value={role.code}>
              {said(role.name)}
            </option>
          ))}
        </Choice>
        <DepartmentChoice departments={departments} />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm leading-none font-medium">{t("Branches")}</legend>
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="branch" className="size-4 accent-primary" /> {t("Main Branch")}
            </label>
          </div>
        </fieldset>
        <Problem error={add.error} />
        <Foot>
          <Button type="submit" kind="main" disabled={add.isPending}>
            {add.isPending ? t("Adding…") : t("Add staff")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

/** Opens from the name: who they are, and a new password when they forgot theirs. */
function EditAccount({ member, roles, departments, onClose }: { member: Member; roles: Team["roles"]; departments: Named[]; onClose: () => void }) {
  const [slip, setSlip] = useState<NewPassword | null>(null);
  const save = useAct(
    ({ department, ...rest }: Record<string, string>) =>
      call<Member>("PUT", `team/${member.id}`, { ...rest, department: department ? Number(department) : null }),
    onClose,
  );
  const give = useAct(() => post<NewPassword>(`team/${member.id}/password`), setSlip);
  if (slip)
    return (
      <Dialog
        title={t("Give this to {full_name}", { full_name: member.full_name })}
        about={t("You will not see it again. They choose their own password when they first sign in.")}
        onClose={onClose}
      >
        <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg border border-border p-3">
          <dt className="text-muted-foreground">{t("Username")}</dt>
          <dd className="font-medium">{slip.member.username}</dd>
          <dt className="text-muted-foreground">{t("Temporary password")}</dt>
          <dd className="font-medium break-all select-all">{slip.temporary_password}</dd>
        </dl>
        <Foot>
          <Button kind="main" onClick={onClose}>
            {t("Done")}
          </Button>
        </Foot>
      </Dialog>
    );
  return (
    <Dialog
      title={t("Edit {full_name}", { full_name: member.full_name })}
      about={member.username && t("Signs in as {username}", { username: member.username })}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="full_name" defaultValue={member.full_name} autoComplete="off" error={save.error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("Email")} name="email" type="email" defaultValue={member.email ?? ""} autoComplete="off" error={save.error} />
          <Field label={t("Phone")} name="phone" type="tel" defaultValue={member.phone ?? ""} autoComplete="off" error={save.error} />
        </div>
        <Choice label={t("Role")} name="role" defaultValue={member.role} error={save.error}>
          {roles.map((role) => (
            <option key={role.code} value={role.code}>
              {said(role.name)}
            </option>
          ))}
        </Choice>
        <DepartmentChoice departments={departments} value={member.department} />
        {member.is_active && (
          <Button
            kind="link"
            className="self-start px-0!"
            disabled={give.isPending}
            onClick={() =>
              confirm(
                t("Give {name} a new password? The old one and their PIN stop working and they are signed out everywhere.", { name: member.full_name }),
              ) && give.mutate()
            }
          >
            {t("Make a new password")}
          </Button>
        )}
        <Problem error={save.error ?? give.error} />
        <Foot>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}

type Right = { code: string; group: string; label: string; help: string; by_role: boolean; may_have: boolean; own: boolean | null; until: string | null };
const WAYS = [
  { gives: null, name: t("Role"), on: "aria-checked:bg-muted aria-checked:text-foreground" },
  { gives: true, name: t("Allow"), on: "aria-checked:bg-success/15 aria-checked:text-success" },
  { gives: false, name: t("Block"), on: "aria-checked:bg-destructive/15 aria-checked:text-destructive" },
];

/** What one person may more or less than their role. */
function Access({ member, onClose }: { member: Member; onClose: () => void }) {
  const path = `team/${member.id}/rights`;
  const { data, error } = useQuery<{ rights: Right[]; reason: string }, ApiError>({
    queryKey: ["team", path],
    queryFn: () => call("GET", path),
    staleTime: 0,
    gcTime: 0,
    enabled: member.role !== "owner",
  });
  const [changed, setChanged] = useState<Record<string, boolean | null>>({});
  const rights = data?.rights.map((right) => ({ ...right, own: right.code in changed ? changed[right.code]! : right.own }));
  const own = rights?.filter((right) => right.own !== null) ?? [];
  const save = useAct(
    ({ until, reason }: Record<string, string>) =>
      call("PUT", path, { rights: own.map((right) => ({ code: right.code, gives: right.own, until: until || null })), reason }),
    () => {
      say(t("{name}'s access updated", { name: member.full_name }));
      onClose();
    },
  );
  const [before, after] = t("Starts from the {role} role. Allow or block single permissions for this person only. Block always wins.", { role: "|" }).split(
    "|",
  );
  return (
    <Dialog
      size="access"
      title={t("Access for {name}", { name: member.full_name })}
      about={
        <>
          {before}
          <strong>{said(member.role_name)}</strong>
          {after}
        </>
      }
      onClose={onClose}
    >
      {member.role === "owner" ? (
        <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          {t("The owner always has full access, so exceptions are not available.")}
        </p>
      ) : !rights ? (
        error ? (
          <Loading error={error} />
        ) : (
          <Skeleton className="h-64" />
        )
      ) : (
        <Form
          className="flex flex-col gap-4"
          onSubmit={(values) =>
            values.until && values.until <= dayBefore(0) ? say(t("Pick an end date in the future"), true) : save.mutate(values, { onError: sayWhy })
          }
        >
          <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-border">
            {grouped(rights).map(([group, list]) => (
              <section key={group} aria-label={said(group)}>
                <h3 className="sticky top-0 z-10 border-b border-border bg-card px-3 py-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {said(group)}
                </h3>
                {list.map((right) => (
                  <div key={right.code} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2 last:border-b-0">
                    <div className="min-w-0 flex-1" title={said(right.help)}>
                      <p className="text-sm">{said(right.label)}</p>
                      <p className="text-xs text-muted-foreground">{right.by_role ? t("Included in role") : t("Not in role")}</p>
                    </div>
                    <div role="radiogroup" aria-label={said(right.label)} className="inline-flex rounded-lg border border-border p-0.5">
                      {WAYS.map(({ gives, name, on }) => (
                        <button
                          key={name}
                          type="button"
                          role="radio"
                          aria-checked={right.own === gives}
                          disabled={gives === true && !right.may_have}
                          title={gives === true && !right.may_have ? t("This role can never have this permission") : undefined}
                          onClick={() => setChanged({ ...changed, [right.code]: gives })}
                          className={`min-h-8 min-w-14 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 ${on}`}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={t("Exceptions end on (optional)")}
              name="until"
              type="date"
              min={dayBefore(-1)}
              defaultValue={data!.rights.find((right) => right.until)?.until ?? ""}
            />
            <Field
              label={t("Reason (optional)")}
              name="reason"
              maxLength={200}
              autoComplete="off"
              defaultValue={data!.reason}
              placeholder={t("e.g. covering for the manager")}
            />
          </div>
          <div className="-mx-4 -mb-4 flex flex-col-reverse items-center gap-2 rounded-b-xl border-t border-border bg-muted/50 p-4 sm:flex-row sm:justify-between">
            <Mark>
              <span className="font-normal">{own.length ? many(own.length, "{n} exception", "{n} exceptions") : t("No exceptions")}</span>
            </Mark>
            <Button type="submit" kind="main" disabled={save.isPending}>
              {save.isPending ? t("Saving…") : t("Save access")}
            </Button>
          </div>
        </Form>
      )}
    </Dialog>
  );
}

function Limit({ member, onClose }: { member: Member; onClose: () => void }) {
  const save = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: ({ percent, amount }) =>
      call("PUT", `money-rules/people/${member.id}`, { discount_percent_limit: percent || null, discount_amount_limit: amount ? (paise(amount) ?? -1) : null }),
    onSuccess: () => {
      say(t("Discount limit saved"));
      onClose();
    },
  });
  return (
    <Dialog
      size="small"
      title={t("Discount limit for {name}", { name: member.full_name })}
      about={t("Above this limit (item and bill discounts together) a manager must approve, with a reason. Leave empty to use the restaurant limit.")}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={t("Up to (%)")}
            name="percent"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="any"
            defaultValue={member.discount_percent_limit === null ? "" : Number(member.discount_percent_limit)}
          />
          <MoneyField label={t("Up to (amount)")} name="amount" placeholder="" defaultValue={inRupees(member.discount_amount_limit)} />
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {t("Save")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
