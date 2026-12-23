import { useMutation, useQuery } from "@tanstack/react-query";
import { type ApiError, call, type RoleSettings } from "../api";
import { queries } from "../session";
import { Loading, PageHead, Problem } from "../ui";
import { said, t } from "../words";

export function Roles() {
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => call<RoleSettings>("GET", "roles") });
  const change = useMutation<RoleSettings, ApiError, { role: string; permissions: string[] }>({
    mutationFn: ({ role, permissions }) => call("PUT", `roles/${role}`, { permissions }),
    onSuccess: (data) => queries.setQueryData(["roles"], data),
  });
  if (!roles.data) return <Loading error={roles.error} />;

  return (
    <>
      <PageHead title={t("Roles")} />
      <p className="mb-6 max-w-2xl text-quiet">
        {t("A change works at once for everyone in that role, and goes in the audit log. More permissions appear here as each stage of RestroFlow is added.")}
      </p>
      <div className="mb-4">
        <Problem error={change.error} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {roles.data.roles.map((role) => {
          const possible = roles.data.permissions.filter((permission) => permission.allowed.includes(role.code));
          return (
            <section key={role.code} aria-labelledby={`role-${role.code}`} className="rounded-lg border border-line bg-panel p-4">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id={`role-${role.code}`}>{said(role.name)}</h2>
                <p className="text-base text-quiet">
                  {role.people} {role.people === 1 ? t("person") : t("people")}
                </p>
              </div>
              <p className="mb-3 text-base text-quiet">{said(role.summary)}</p>
              {possible.length === 0 && <p className="text-base">{t("Only their own account for now.")}</p>}
              {possible.map((permission) => {
                const on = role.permissions.includes(permission.code);
                const locked = permission.locked.includes(role.code);
                return (
                  <label key={permission.code} className="flex gap-3 border-t border-line py-3">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 accent-accent"
                      checked={on}
                      disabled={locked || change.isPending}
                      onChange={() =>
                        change.mutate({
                          role: role.code,
                          permissions: on ? role.permissions.filter((code) => code !== permission.code) : [...role.permissions, permission.code],
                        })
                      }
                    />
                    <span>
                      <span className="block font-medium">
                        {said(permission.label)}
                        {locked && <span className="font-normal text-quiet"> {t("(always on)")}</span>}
                      </span>
                      <span className="block text-base text-quiet">{said(permission.help)}</span>
                    </span>
                  </label>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}

