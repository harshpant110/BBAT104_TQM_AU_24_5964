import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { type ApiError, call, type Session } from "../api";
import { setSession, useMe } from "../session";
import { type Beside, besideThis, putBeside } from "../beside";
import { useLive } from "../live";
import { isSoundOn, ring } from "../sound";
import { usePrinters } from "../printing";
import { Button, Check, Choice, Field, Form, PageHead, Problem } from "../ui";
import { CodeField } from "./Entrance";
import { ThisPhone } from "./Phones";
import { Saved } from "./Rules";
import { LANGUAGES } from "../language";
import { language, said, t } from "../words";

type Thing = { id: number; name: string; is_on: boolean };

/** What stands beside this device. Only when the restaurant has such things. */
function Besides() {
  const screens = useLive<{ screens: Thing[] }>("customer-screens").data?.screens ?? [];
  const printers = (usePrinters().data?.printers ?? []).filter((printer) => printer.for_bills);
  const choice = (what: Beside, label: string, none: string, hint: string, things: Thing[]) =>
    things.length > 0 && (
      <Choice label={label} name={what} defaultValue={besideThis(what)} onChange={(event) => putBeside(what, event.target.value)} hint={hint}>
        <option value="">{none}</option>
        {things.filter((thing) => thing.is_on).map((thing) => (
          <option key={thing.id} value={thing.id}>
            {thing.name}
          </option>
        ))}
      </Choice>
    );
  return (
    <>
      {choice("customer-screen", t("Customer screen beside this device"), t("None"), t("It shows your orders and bills to the guest. On this device only."), screens)}
      {choice("printer", t("Printer beside this device"), printers.length === 1 ? t("The only one there is") : t("None: bills open as a PDF"), t("For your bills, receipts and cash drawer. On this device only."), printers)}
    </>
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
      <PageHead title={t("My account")} />
      <div className="grid max-w-md gap-10">
        <section aria-labelledby="details">
          <h2 id="details" className="mb-1">
            {t("Details")}
          </h2>
          <p className="mb-4 text-quiet">
            {t("{role_name} · signs in as {username}", { role_name: said(me.role_name), username: me.username })}
          </p>
          <Form className="grid gap-4" onSubmit={(values) => profile.mutate(values)}>
            <Field label={t("Full name")} name="full_name" defaultValue={me.full_name} autoComplete="name" error={profile.error} />
            <Field label={t("Phone (optional)")} name="phone" type="tel" defaultValue={me.phone} autoComplete="tel" error={profile.error} />
            <Field label={t("Email (optional)")} name="email" type="email" defaultValue={me.email} autoComplete="email" error={profile.error} hint={t("Used only to reset your password.")} />
            <Choice label={language === "en" ? "Language" : `${t("Language")}, Language`} name="language" defaultValue={me.language || language} hint={t("For these screens. Bills, files and emails stay in English.")} error={profile.error}>
              {Object.entries(LANGUAGES).map(([code, name]) => (
                <option key={code} value={code} lang={code}>
                  {name}
                </option>
              ))}
            </Choice>
            <Problem error={profile.error} />
            <Saved label={t("Save details")} busy={profile.isPending} done={profile.isSuccess} />
          </Form>
        </section>

        <section aria-labelledby="password">
          <h2 id="password" className="mb-1">
            {t("Password")}
          </h2>
          <p className="mb-4 text-quiet">{t("Changing it signs you out on every other device.")}</p>
          <Form key={password.submittedAt && password.isSuccess ? password.submittedAt : 0} className="grid gap-4" onSubmit={(values) => password.mutate(values)}>
            <Field label={t("Current password")} name="current" type="password" autoComplete="current-password" error={password.error} />
            <Field label={t("New password")} name="new" type="password" autoComplete="new-password" error={password.error} hint={t("At least 10 characters.")} />
            <Problem error={password.error} />
            <Saved label={t("Change password")} busy={password.isPending} done={password.isSuccess} />
          </Form>
        </section>

        {(me.role !== "owner" || me.permissions.includes("approve_requests")) && <Pin />}
        <CodeApp />

        <ThisPhone />

        <fieldset>
          <legend className="mb-3 text-xl font-semibold">{t("Colours on this device")}</legend>
          <div className="flex gap-6">
            {["dark", "light"].map((option) => (
              <label key={option} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="theme" className="size-5 accent-accent" checked={theme === option} onChange={() => choose(option)} />
                {option === "dark" ? t("Dark") : t("Light")}
              </label>
            ))}
          </div>
        </fieldset>

        {me.permissions.includes("take_payments") && <Besides />}
        <Check
          label={t("Play a sound for new tickets and requests")}
          hint={t("On this device only.")}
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
  const [codes, setCodes] = useState<string[] | null>(null);
  const finish = useMutation<Session & { recovery_codes?: string[] }, ApiError, { code: string; path: string }>({
    mutationFn: ({ code, path }) => call("POST", `me/two-step${path}`, { code: code.replaceAll(" ", "") }),
    onSuccess: ({ recovery_codes, ...session }) => {
      setSession(session);
      setCodes(recovery_codes ?? null);
      setShown(null);
      start.reset();
    },
  });
  const paths = useRef("/off");
  return (
    <section aria-labelledby="two-step">
      <h2 id="two-step" className="mb-1">
        {t("Code app")}
      </h2>
      {codes ? (
        <div className="grid gap-4">
          <p>{t("Write these down or print them, and keep them away from your phone. With one of them you get in when the phone is lost. Each works once, and they are never shown again.")}</p>
          <ul className="grid max-w-sm grid-cols-2 gap-2 font-mono text-lg">
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <Button kind="main" className="justify-self-start" onClick={() => setCodes(null)}>
            {t("I have kept them")}
          </Button>
        </div>
      ) : me.two_step ? (
        <Form className="grid gap-4" onSubmit={({ code }) => finish.mutate({ code: code ?? "", path: paths.current })}>
          <p className="text-quiet">{t("Signing in asks for your password and a code from your app. If you lose the phone, {the}", { the: me.role === "owner" ? t("the code app can be switched off on the server (see the README).") : t("ask {a} to reset it.", { a: me.role === "manager" ? t("the Owner") : t("a Manager") }) })}</p>
          <p className={me.recovery_left < 3 ? "text-accent" : ""}>{t("{n} recovery codes left.", { n: me.recovery_left })}</p>
          <CodeField error={finish.error} />
          <Problem error={finish.error} />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={finish.isPending} onClick={() => (paths.current = "/codes")}>
              {t("New recovery codes")}
            </Button>
            <Button type="submit" disabled={finish.isPending} onClick={() => (paths.current = "/off")}>
              {t("Switch it off")}
            </Button>
          </div>
        </Form>
      ) : shown ? (
        <Form className="grid gap-4" onSubmit={({ code }) => finish.mutate({ code: code ?? "", path: "" })}>
          <p>{t("Scan this with an authenticator app, then type the code that it shows.")}</p>
          <img src={shown.qr} alt={t("QR code for your authenticator app")} className="w-56 rounded-md" />
          <p className="text-quiet">
            {t("On this phone? ")}
            <a href={shown.link} className="text-accent underline">
              {t("Open the app")}
            </a>
            {t(", or type this key:")} <span className="font-mono wrap-anywhere">{shown.secret}</span>
          </p>
          <CodeField autoFocus onlyApp error={finish.error} />
          <Problem error={finish.error} />
          <Button type="submit" kind="main" className="justify-self-start" disabled={finish.isPending}>
            {t("Switch it on")}
          </Button>
        </Form>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => start.mutate(values)}>
          <p className="text-quiet">{t("Then nobody gets in with your password alone: signing in also asks for a code from an app on your phone, such as Google Authenticator.")}</p>
          <Field label={t("Your password")} name="password" type="password" autoComplete="current-password" error={start.error} />
          <Problem error={start.error} />
          <Button type="submit" className="justify-self-start" disabled={start.isPending}>
            {t("Set up a code app")}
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
        {t("PIN")}
      </h2>
      <p className="mb-4 text-quiet">
        {[
          me.has_pin && t("You have a PIN. Choose a new one here."),
          me.role !== "owner" && (me.two_step ? t("Signing in with a PIN is off, because you use a code app.") : t("With it you sign in quickly on the shared devices of the restaurant.")),
          me.permissions.includes("approve_requests") && t("You also approve discounts and refunds with it on a cashier’s screen."),
          t("Never tell it to anyone."),
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      <Form key={save.isSuccess ? save.submittedAt : 0} className="grid gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Your password")} name="password" type="password" autoComplete="current-password" error={save.error} />
        <Field label={t("New PIN")} name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} error={save.error} hint={t("4 to 8 digits.")} />
        <Problem error={save.error} />
        <Saved label={t("Save PIN")} busy={save.isPending} done={save.isSuccess} />
      </Form>
    </section>
  );
}

