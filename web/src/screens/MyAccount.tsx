import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Session } from "../api";
import { setSession, useMe } from "../session";
import { besideThis, putBeside } from "../beside";
import { isSoundOn, ring, useLive } from "../live";
import { Button, Check, Choice, Field, Form, PageHead, Problem } from "../ui";
import { CodeField } from "./Entrance";
import { Saved } from "./Rules";

/** Only when the restaurant has screens that face the guests. */
function Beside() {
  const { data } = useLive<{ screens: { id: number; name: string; is_on: boolean }[] }>("customer-screens");
  if (!data?.screens.length) return null;
  return (
    <Choice label="Customer screen beside this device" name="beside" defaultValue={besideThis()} onChange={(event) => putBeside(event.target.value)} hint="It shows your orders and bills to the guest. On this device only.">
      <option value="">None</option>
      {data.screens.filter((screen) => screen.is_on).map((screen) => (
        <option key={screen.id} value={screen.id}>
          {screen.name}
        </option>
      ))}
    </Choice>
  );
}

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

        {(me.role !== "owner" || me.permissions.includes("approve_requests")) && <Pin />}
        <CodeApp />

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

        {me.permissions.includes("take_payments") && <Beside />}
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

/** A second step at sign-in, for whoever wants it. */
function CodeApp() {
  const me = useMe();
  const [shown, setShown] = useState<{ secret: string; link: string; qr: string } | null>(null);
  const start = useMutation<{ secret: string; link: string; qr: string }, ApiError, Record<string, string>>({ mutationFn: (values) => call("POST", "me/two-step/start", values), onSuccess: setShown });
  const finish = useMutation<Session, ApiError, Record<string, string>>({
    mutationFn: ({ code }) => call("POST", me.two_step ? "me/two-step/off" : "me/two-step", { code: code?.replaceAll(" ", "") }),
    onSuccess: (session) => {
      setSession(session);
      setShown(null);
      start.reset();
    },
  });
  return (
    <section aria-labelledby="two-step">
      <h2 id="two-step" className="mb-1">
        Code app
      </h2>
      {me.two_step ? (
        <Form className="grid gap-4" onSubmit={(values) => finish.mutate(values)}>
          <p className="text-quiet">Signing in asks for your password and a code from your app. If you lose the phone, {me.role === "owner" ? "the code app can be switched off on the server (see the README)." : `ask ${me.role === "manager" ? "the Owner" : "a Manager"} to reset it.`}</p>
          <CodeField error={finish.error} />
          <Problem error={finish.error} />
          <Button type="submit" className="justify-self-start" disabled={finish.isPending}>
            Switch it off
          </Button>
        </Form>
      ) : shown ? (
        <Form className="grid gap-4" onSubmit={(values) => finish.mutate(values)}>
          <p>Scan this with an authenticator app, then type the code that it shows.</p>
          <img src={shown.qr} alt="QR code for your authenticator app" className="w-56 rounded-md" />
          <p className="text-quiet">
            On this phone?{" "}
            <a href={shown.link} className="text-accent underline">
              Open the app
            </a>
            , or type this key: <span className="font-mono wrap-anywhere">{shown.secret}</span>
          </p>
          <CodeField autoFocus error={finish.error} />
          <Problem error={finish.error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={finish.isPending}>
            Switch it on
          </Button>
        </Form>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => start.mutate(values)}>
          <p className="text-quiet">Then nobody gets in with your password alone: signing in also asks for a code from an app on your phone, such as Google Authenticator.</p>
          <Field label="Your password" name="password" type="password" autoComplete="current-password" error={start.error} />
          <Problem error={start.error} />
          <Button type="submit" className="justify-self-start" disabled={start.isPending}>
            Set up a code app
          </Button>
        </Form>
      )}
    </section>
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
        PIN
      </h2>
      <p className="mb-4 text-quiet">
        {[
          me.has_pin && "You have a PIN. Choose a new one here.",
          me.role !== "owner" && (me.two_step ? "Signing in with a PIN is off, because you use a code app." : "With it you sign in quickly on the shared devices of the restaurant."),
          me.permissions.includes("approve_requests") && "You also approve discounts and refunds with it on a cashier’s screen.",
          "Never tell it to anyone.",
        ]
          .filter(Boolean)
          .join(" ")}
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
