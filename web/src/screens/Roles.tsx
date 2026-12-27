import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { call, type RoleSettings } from "../api";
import { useAct } from "../live";
import { queries } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Card, Dialog, Field, Foot, Form, Loading, Rows, Skeleton } from "../ui";
import { said, t } from "../words";

type Role = RoleSettings["roles"][number];

export function RolesScreen() {
  const { data, error } = useQuery({ queryKey: ["roles"], queryFn: () => call<RoleSettings>("GET", "roles") });
  const [open, setOpen] = useState<Role | null>(null);
  return (
    <Card className="px-6!">
      <div>
        <h2 className="text-[18px] font-medium">{t("Roles & permissions")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "RestroFlow has six staff roles. Everyone on a role gets the same permissions; give one person an exception from Staff. Customers and dine-in guests use the website and table QR codes and are not staff accounts.",
          )}
        </p>
      </div>
      {!data ? (
        error ? (
          <Loading error={error} />
        ) : (
          <Skeleton className="h-64" />
        )
      ) : (
        <Rows
          bare
          head={[t("Role"), <span className="max-md:hidden">{t("Responsibility")}</span>, t("Staff"), t("Permissions"), t("Actions")]}
          right={[4]}
          rows={data.roles.map((role) => [
            <span className="font-medium">{said(role.name)}</span>,
            <span className="text-muted-foreground max-md:hidden">{said(role.summary)}</span>,
            <span className="text-muted-foreground tabular-nums">{role.people}</span>,
            <span className="text-muted-foreground">{t("{n} granted", { n: role.permissions.length })}</span>,
            role.code === "owner" ? (
              <span className="text-xs text-muted-foreground">—</span>
            ) : (
              <Button kind="ghost" size="small" aria-label={t("Edit permissions of {role}", { role: said(role.name) })} onClick={() => setOpen(role)}>
                {t("Edit permissions")}
              </Button>
            ),
          ])}
        />
      )}
      {open && data && <EditRole role={open} permissions={data.permissions} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** What belongs together stands under one heading. */
export function grouped<T extends { group: string }>(list: T[]) {
  const groups = new Map<string, T[]>();
  for (const one of list) groups.set(one.group, [...(groups.get(one.group) ?? []), one]);
  return [...groups];
}

function EditRole({ role, permissions, onClose }: { role: Role; permissions: RoleSettings["permissions"]; onClose: () => void }) {
  const [held, setHeld] = useState(() => new Set(role.permissions));
  const save = useAct(
    () => call<RoleSettings>("PUT", `roles/${role.code}`, { permissions: [...held] }),
    (now) => {
      queries.setQueryData(["roles"], now);
      say(t("{name} updated", { name: said(role.name) }));
      onClose();
    },
  );
  const turn = (code: string) => {
    const next = new Set(held);
    if (!next.delete(code)) next.add(code);
    setHeld(next);
  };
  return (
    <Dialog size="large" title={t("Edit role")} onClose={onClose}>
      <Form className="flex flex-col gap-4" onSubmit={() => save.mutate(undefined, { onError: sayWhy })}>
        <Field label={t("Name")} name="name" value={role.code.toUpperCase()} disabled readOnly />
        <Field label={t("Display label")} name="label" value={said(role.name)} disabled readOnly />
        <div className="flex flex-col gap-2">
          <p className="text-sm leading-none font-medium">{t("Permissions")}</p>
          <div className="flex max-h-72 flex-col gap-4 overflow-y-auto rounded-lg border border-border p-3">
            {grouped(permissions.filter((one) => one.allowed.includes(role.code))).map(([group, list]) => (
              <fieldset key={group} className="flex flex-col gap-2">
                <legend className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{said(group)}</legend>
                {list.map((one) => (
                  <label key={one.code} title={said(one.help)} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={held.has(one.code)}
                      disabled={one.locked.includes(role.code)}
                      onChange={() => turn(one.code)}
                    />
                    {said(one.label)}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
        <Foot>
          <Button type="submit" kind="main" disabled={save.isPending}>
            {save.isPending ? t("Saving…") : t("Save changes")}
          </Button>
        </Foot>
      </Form>
    </Dialog>
  );
}
