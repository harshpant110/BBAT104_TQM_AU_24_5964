import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, Check as Tick } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { type ApiError, call, type Session } from "../api";
import { forgetPack } from "../kept";
import { useAct, useLive } from "../live";
import { setSession, useMe } from "../session";
import { THEMES, useTheme } from "../theme";
import { say } from "../toast";
import { Actions, Check, Choice, Dialog, Field, Form, Loading, PasswordField, Problem, post, Switch, TextArea } from "../ui";
import { said, t } from "../words";

/* What everybody can do for themselves, from the menu under their name. */

export function Profile({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const save = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: (values) => call("PUT", "me", values),
    onSuccess: (session) => (setSession(session), say(t("Profile saved")), onClose()),
  });
  return (
    <Dialog
      title={t("My profile")}
      about={t("{role} · signs in as {username}. Your role and limits are changed by a manager.", { role: said(me.role_name), username: me.username })}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Name")} name="full_name" defaultValue={me.full_name} autoComplete="name" error={save.error} />
        <Field label={t("Phone")} name="phone" type="tel" defaultValue={me.phone} autoComplete="tel" error={save.error} />
        <Field
          label={t("Email")}
          name="email"
          type="email"
          defaultValue={me.email}
          autoComplete="email"
          hint={t("You can sign in with it, and it resets your password.")}
          error={save.error}
        />
        <Link to="/me" onClick={onClose} className="text-xs font-medium text-primary hover:underline">
          {t("PIN, code app and what stands beside this device")}
        </Link>
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label={t("Save")} />
      </Form>
    </Dialog>
  );
}

export const ChangePassword = ({ onClose }: { onClose: () => void }) => (
  <Dialog title={t("Change password")} about={t("Your other devices are signed out.")} onClose={onClose}>
    <PasswordForm onSaved={onClose}>{(busy) => <Actions onClose={onClose} busy={busy} label={t("Change password")} />}</PasswordForm>
  </Dialog>
);

/** Also for the first sign-in, when somebody else made the password. */
export function PasswordForm({ onSaved, children }: { onSaved?: () => void; children: (busy: boolean) => ReactNode }) {
  const username = useMe().username;
  const [differ, setDiffer] = useState(false);
  const save = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: ({ current, new: next }) => call("POST", "me/password", { current, new: next }),
    onSuccess: (session) => (setSession(session), say(t("Password changed. Your other devices were signed out.")), onSaved?.()),
  });
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(values) => {
        const same = values.new === values.again;
        setDiffer(!same);
        if (same) save.mutate(values);
      }}
    >
      <input type="hidden" name="username" autoComplete="username" value={username} />
      <PasswordField label={t("Current password")} name="current" autoComplete="current-password" required error={save.error} />
      <PasswordField label={t("New password")} name="new" autoComplete="new-password" required hint={t("At least 10 characters.")} error={save.error} />
      <PasswordField label={t("Repeat the new password")} name="again" autoComplete="new-password" required />
      {differ ? <Problem error={new Error(t("The two new passwords do not match."))} /> : <Problem error={save.error} />}
      {children(save.isPending)}
    </Form>
  );
}

export function DeleteAccount({ onClose }: { onClose: () => void }) {
  const go = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: (values) => call("POST", "me/delete", values),
    onSuccess: (session) => (forgetPack(), setSession(session)),
  });
  return (
    <Dialog
      title={t("Delete my account")}
      about={t(
        "Your name, phone number, email and login are erased and you are signed out everywhere. Orders and bills you handled stay in the restaurant's records, without your name. This cannot be undone.",
      )}
      onClose={onClose}
    >
      <Form className="flex flex-col gap-4" onSubmit={(values) => go.mutate(values)}>
        <PasswordField label={t("Enter your password to confirm")} name="password" autoComplete="current-password" required error={go.error} />
        <Problem error={go.error} />
        <Actions onClose={onClose} busy={go.isPending} label={t("Delete my account")} kind="danger" />
      </Form>
    </Dialog>
  );
}

type Emergency = { can_borrow: { code: string; label: string; help: string }[]; active: unknown };
/** For when a Manager is missing: the Owner borrows a few permissions, which end by themselves. */
export function EmergencyAccess({ onClose }: { onClose: () => void }) {
  const { data, error } = useLive<Emergency>("emergency");
  const start = useAct(
    (values: Record<string, string>) =>
      post("emergency", {
        permissions: data!.can_borrow.map((p) => p.code).filter((code) => code in values),
        minutes: Number(values.minutes),
        reason: values.reason,
      }),
    () => call<Session>("GET", "session").then((session) => (setSession(session), onClose())),
  );
  return (
    <Dialog
      title={t("Emergency access")}
      size="large"
      about={t(
        "Temporarily switch on only the operational permissions you need to cover a shift. Access ends by itself, at most after 4 hours. The permissions, reason, start and end are recorded in the audit log.",
      )}
      onClose={onClose}
    >
      {!data ? (
        <Loading error={error} />
      ) : (
        <Form className="flex flex-col gap-4" onSubmit={(values) => start.mutate(values)}>
          <fieldset>
            <legend className="mb-1 font-medium">{t("Permissions to switch on")}</legend>
            {data.can_borrow.map((p) => (
              <Check key={p.code} name={p.code} label={said(p.label)} />
            ))}
          </fieldset>
          <TextArea
            label={t("Reason (required)")}
            name="reason"
            maxLength={300}
            placeholder={t("For example: cashier is ill, covering the evening counter")}
            error={start.error}
          />
          <Choice label={t("Duration")} name="minutes" defaultValue="60" error={start.error}>
            <option value="30">{t("30 minutes")}</option>
            <option value="60">{t("1 hour")}</option>
            <option value="120">{t("2 hours")}</option>
            <option value="240">{t("4 hours")}</option>
          </Choice>
          <Problem error={start.error} />
          <Actions onClose={onClose} busy={start.isPending} label={t("Start emergency access")} />
        </Form>
      )}
    </Dialog>
  );
}

const LOOKS: Record<(typeof THEMES)[number]["id"], [string, string]> = {
  "default-light": [t("Default Light"), t("Clean neutral surfaces for everyday clarity")],
  "midnight-dark": [t("Midnight Dark"), t("Low-glare dark surfaces with high contrast")],
  "ocean-blue": [t("Ocean Blue"), t("Calm blue accents across navigation and controls")],
  "emerald-green": [t("Emerald Green"), t("Balanced green palette with clear visual focus")],
  violet: [t("Violet"), t("Distinctive violet highlights on soft neutral surfaces")],
};

export function Appearance({ onClose }: { onClose: () => void }) {
  const { active, mode, setMode, choose, save } = useTheme(useMe());
  const pick = (at: number, list: HTMLElement) => {
    const next = (at + THEMES.length) % THEMES.length;
    (list.children[next] as HTMLElement).focus();
    choose(THEMES[next]!.id);
  };
  return (
    <Dialog
      title={t("Appearance")}
      size="large"
      about={t("Choose a colour theme for your account. Your preference follows you across devices and never changes other users' screens.")}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <div role="radiogroup" aria-label={t("Select a colour theme")} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {THEMES.map((theme, i) => {
            const on = theme === active;
            const [back, card, main, accent, line, ink] = theme.colours;
            return (
              <button
                key={theme.id}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => choose(theme.id)}
                onKeyDown={(event) => {
                  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: THEMES.length - 1 }[event.key];
                  if (to === undefined) return;
                  event.preventDefault();
                  pick(to, event.currentTarget.parentElement!);
                }}
                className={`flex flex-col gap-2.5 rounded-xl border bg-card p-3 text-left transition-colors ${on ? "border-primary bg-accent/40 ring-2 ring-primary/25" : "border-border hover:border-input hover:bg-secondary/60"}`}
              >
                <span aria-hidden className="flex h-12 w-full overflow-hidden rounded-lg border" style={{ background: back, borderColor: line }}>
                  <span className="flex w-7 shrink-0 flex-col gap-1.5 border-r p-1.5" style={{ background: card, borderColor: line }}>
                    <span className="h-2 w-full rounded-sm" style={{ background: main }} />
                    <span className="h-1.5 w-3/4 rounded-sm" style={{ background: accent }} />
                    <span className="h-1.5 w-full rounded-sm opacity-60" style={{ background: line }} />
                  </span>
                  <span className="flex flex-1 flex-col justify-between p-1.5">
                    <span className="flex items-center justify-between">
                      <span className="h-2 w-12 rounded-sm opacity-75" style={{ background: ink }} />
                      <span className="h-3 w-7 rounded-sm" style={{ background: main }} />
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-4 flex-1 rounded-sm border" style={{ background: card, borderColor: line }} />
                      <span className="h-4 w-8 rounded-sm" style={{ background: accent }} />
                    </span>
                  </span>
                </span>
                <span>
                  <span className="flex flex-wrap items-center justify-between gap-1 text-sm font-medium">
                    {LOOKS[theme.id][0]}
                    {on && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] text-primary-foreground">
                        <Tick className="size-3" aria-hidden /> {t("Active")}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{LOOKS[theme.id][1]}</span>
                </span>
              </button>
            );
          })}
        </div>
        {active.both && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-secondary/40 px-3.5 py-2.5">
            <div>
              <p className="font-medium">{t("Dark mode")}</p>
              <p className="text-xs text-muted-foreground">{t("Use dark surfaces with the active {theme} colour accent.", { theme: LOOKS[active.id][0] })}</p>
            </div>
            <Switch label={t("Dark mode")} on={mode === "dark"} onChange={(dark) => setMode(dark ? "dark" : "light")} />
          </div>
        )}
        {save.isPending && (
          <p role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> {t("Saving theme…")}
          </p>
        )}
        {save.error && <Problem error={new Error(t("Could not save your theme preference. Your previous theme has been restored."))} />}
      </div>
    </Dialog>
  );
}
