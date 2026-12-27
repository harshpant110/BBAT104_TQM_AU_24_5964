import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { type ApiError, call, type Session } from "../api";
import { setSession, useMe } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Card, Field, Form, PasswordField } from "../ui";
import { many, t } from "../words";

type Shown = { secret: string; qr: string };
type Step = "" | "password" | "scan" | "off";

/** A second step at sign-in: a code from an app on the phone. */
export function TwoStep() {
  const me = useMe();
  const [step, setStep] = useState<Step>("");
  const [shown, setShown] = useState<Shown>();
  const [codes, setCodes] = useState<string[]>();
  const start = useMutation<Shown, ApiError, Record<string, string>>({
    mutationFn: (values) => call("POST", "me/two-step/start", values),
    onSuccess: (found) => {
      setShown(found);
      setStep("scan");
    },
  });
  const change = useMutation<Session & { recovery_codes?: string[] }, ApiError, { path: string; body: Record<string, string> }>({
    mutationFn: ({ path, body }) => call("POST", `me/two-step${path}`, body),
    onSuccess: ({ recovery_codes, ...session }) => {
      setSession(session);
      setCodes(recovery_codes);
      setStep("");
      if (!recovery_codes) say(t("Two-factor authentication turned off"));
    },
    onError: sayWhy,
  });
  const cancel = <Button onClick={() => setStep("")}>{t("Cancel")}</Button>;
  return (
    <Card className="max-w-xl gap-4! px-6!">
      <div>
        <h2 className="text-lg font-semibold">{t("Two-factor authentication")}</h2>
        <p className="text-muted-foreground">
          {t(
            "Ask for a code from an authenticator app (Google Authenticator, Authy, 1Password…) every time you sign in with your password. PIN quick-login is turned off for your account while this is on.",
          )}
        </p>
      </div>
      {codes ? (
        <div className="flex flex-col gap-3">
          <p className="font-medium">{t("Two-factor authentication is on.")}</p>
          <p className="text-muted-foreground">
            {t("Save these recovery codes somewhere safe. Each works once if you lose your phone. They won’t be shown again.")}
          </p>
          <ul className="grid grid-cols-2 gap-2 rounded-xl bg-secondary p-4 font-mono">
            {codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button size="small" onClick={() => void navigator.clipboard?.writeText(codes.join("\n")).then(() => say(t("Copied")))}>
              {t("Copy")}
            </Button>
            <Button size="small" kind="main" onClick={() => setCodes(undefined)}>
              {t("I’ve saved them")}
            </Button>
          </div>
        </div>
      ) : me.two_step ? (
        <div className="flex flex-col gap-3">
          <p>{many(me.recovery_left, "On · {n} recovery code left", "On · {n} recovery codes left")}</p>
          {step !== "off" ? (
            <Button className="self-start" onClick={() => setStep("off")}>
              {t("Turn off")}
            </Button>
          ) : (
            <Form className="flex flex-col gap-3" onSubmit={(body) => change.mutate({ path: "/off", body })}>
              <PasswordField label={t("Your password")} name="password" autoComplete="current-password" error={change.error} />
              <Field
                label={t("Current code or a recovery code")}
                name="code"
                autoComplete="one-time-code"
                autoCapitalize="none"
                maxLength={20}
                error={change.error}
              />
              <div className="flex gap-2">
                <Button type="submit" kind="main" disabled={change.isPending}>
                  {t("Turn off")}
                </Button>
                {cancel}
              </div>
            </Form>
          )}
        </div>
      ) : step === "scan" && shown ? (
        <Form className="flex flex-col gap-4" onSubmit={({ code = "" }) => change.mutate({ path: "", body: { code: code.replaceAll(" ", "") } })}>
          <p className="text-muted-foreground">{t("Scan this with your authenticator app, then enter the 6-digit code it shows.")}</p>
          <img src={shown.qr} alt={t("QR code for your authenticator app")} className="w-48 self-start rounded-xl bg-white p-3" />
          <p className="text-xs text-muted-foreground">
            {t("Can’t scan? Enter this key manually:")} <span className="font-mono text-foreground select-all">{shown.secret}</span>
          </p>
          <div className="flex gap-2">
            <input
              name="code"
              aria-label={t("Code from your app")}
              className="control w-40"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="123456"
              maxLength={7}
              required
              autoFocus
            />
            <Button type="submit" kind="main" disabled={change.isPending}>
              {t("Turn on")}
            </Button>
            {cancel}
          </div>
        </Form>
      ) : step === "password" ? (
        <Form className="flex flex-col gap-3" onSubmit={(values) => start.mutate(values)}>
          <PasswordField label={t("Your password")} name="password" autoComplete="current-password" error={start.error} autoFocus />
          <div className="flex gap-2">
            <Button type="submit" kind="main" disabled={start.isPending}>
              {t("Continue")}
            </Button>
            {cancel}
          </div>
        </Form>
      ) : (
        <Button kind="main" className="self-start" onClick={() => setStep("password")}>
          {t("Set up")}
        </Button>
      )}
    </Card>
  );
}
