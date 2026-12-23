import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Session } from "../api";
import { setSession, useMe } from "../session";
import { isSoundOn, ring } from "../live";
import { Check, Field, Form, PageHead, Problem } from "../ui";
import { Saved } from "./Rules";

export function MyAccount() {
  const me = useMe();
  const profile = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: (values) => call("PUT", "me", values),
    onSuccess: setSession,
  });
  const password = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: (values) => call("POST", "me/password", values),
    onSuccess: setSession,
  });
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "dark");

  function choose(next: string) {
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
    setTheme(next);
  }

  return (
    <>
      <PageHead title="My account" />
      <div className="grid max-w-md gap-10">
        <section aria-labelledby="details">
          <h2 id="details" className="mb-1">
            Details
          </h2>
          <p className="mb-4 text-quiet">
            {me.role_name} · signs in as {me.username}
          </p>
          <Form className="grid gap-4" onSubmit={(values) => profile.mutate(values)}>
            <Field label="Full name" name="full_name" defaultValue={me.full_name} autoComplete="name" error={profile.error} />
            <Field label="Phone (optional)" name="phone" type="tel" defaultValue={me.phone} autoComplete="tel" error={profile.error} />
            <Field label="Email (optional)" name="email" type="email" defaultValue={me.email} autoComplete="email" error={profile.error} hint="Used only to reset your password." />
            <Problem error={profile.error} />
            <Saved label="Save details" busy={profile.isPending} done={profile.isSuccess} />
          </Form>
        </section>

        <section aria-labelledby="password">
          <h2 id="password" className="mb-1">
            Password
          </h2>
          <p className="mb-4 text-quiet">Changing it signs you out on every other device.</p>
          <Form key={password.submittedAt && password.isSuccess ? password.submittedAt : 0} className="grid gap-4" onSubmit={(values) => password.mutate(values)}>
            <Field label="Current password" name="current" type="password" autoComplete="current-password" error={password.error} />
            <Field label="New password" name="new" type="password" autoComplete="new-password" error={password.error} hint="At least 10 characters." />
            <Problem error={password.error} />
            <Saved label="Change password" busy={password.isPending} done={password.isSuccess} />
          </Form>
        </section>

        {me.permissions.includes("approve_requests") && <Pin />}

        <fieldset>
          <legend className="mb-3 text-xl font-semibold">Colours on this device</legend>
          <div className="flex gap-6">
            {["dark", "light"].map((option) => (
              <label key={option} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="theme" className="size-5 accent-accent" checked={theme === option} onChange={() => choose(option)} />
                {option === "dark" ? "Dark" : "Light"}
              </label>
            ))}
          </div>
        </fieldset>

        <Check
          label="Play a sound for new tickets and requests"
          hint="On this device only."
          defaultChecked={isSoundOn()}
          onChange={(event) => {
            localStorage.setItem("sound", event.target.checked ? "on" : "off");
            ring();
          }}
        />
      </div>
    </>
  );
}

function Pin() {
  const me = useMe();
  const save = useMutation<unknown, ApiError, Record<string, string>>({
    mutationFn: (values) => call("POST", "me/pin", values),
    onSuccess: () => call<Session>("GET", "session").then(setSession),
  });
  return (
    <section aria-labelledby="pin">
      <h2 id="pin" className="mb-1">
        Approval PIN
      </h2>
      <p className="mb-4 text-quiet">
        {me.has_pin ? "You have a PIN. Choose a new one here." : "With a PIN you can approve a discount or refund on a cashier’s screen."} Never tell it to anyone.
      </p>
      <Form key={save.isSuccess ? save.submittedAt : 0} className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label="Your password" name="password" type="password" autoComplete="current-password" error={save.error} />
        <Field label="New PIN" name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} error={save.error} hint="4 to 8 digits." />
        <Problem error={save.error} />
        <Saved label="Save PIN" busy={save.isPending} done={save.isSuccess} />
      </Form>
    </section>
  );
}
