import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { type ApiError, call, type Session } from "../api";
import { forgetPack } from "../kept";
import { setSession, useMe, useSession } from "../session";
import { Button, Field, Form, Problem } from "../ui";
import { chooseForDevice, LANGUAGES } from "../language";
import { language, said, t } from "../words";

function Door({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  const restaurant = useSession().data?.restaurant;
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-md content-center gap-6 p-6">
      <div>
        <p className="mb-1 font-medium text-accent">{restaurant ?? "RestroFlow"}</p>
        <h1>{title}</h1>
        {lead && <p className="mt-2 text-quiet">{lead}</p>}
      </div>
      {children}
      <div className="flex gap-4">
        {Object.entries(LANGUAGES).map(([code, name]) => code !== language && (
          <button key={code} type="button" lang={code} className="min-h-11 text-accent underline" onClick={() => chooseForDevice(code)}>
            {name}
          </button>
        ))}
      </div>
    </main>
  );
}

function useEntry<T>(path: string, onSuccess: (result: T) => void) {
  return useMutation<T, ApiError, Record<string, string>>({ mutationFn: (values) => call<T>("POST", path, values), onSuccess });
}

export function SetUp() {
  const setUp = useEntry<Session>("setup", setSession);
  return (
    <Door title={t("Set up your restaurant")} lead={t("This happens once. It creates the Owner account.")}>
      <Form className="grid gap-4" onSubmit={(values) => setUp.mutate(values)}>
        <Field label={t("Setup code")} name="code" autoComplete="off" error={setUp.error} hint={t("The server prints it when it starts.")} />
        <Field label={t("Restaurant name")} name="restaurant_name" autoComplete="organization" error={setUp.error} />
        <Field label={t("Your full name")} name="full_name" autoComplete="name" error={setUp.error} />
        <Field label={t("Username")} name="username" autoComplete="username" autoCapitalize="none" error={setUp.error} hint={t("You sign in with this.")} />
        <Field label={t("Password")} name="password" type="password" autoComplete="new-password" error={setUp.error} hint={t("At least 10 characters.")} />
        <Problem error={setUp.error} />
        <Button kind="main" type="submit" disabled={setUp.isPending}>
          {t("Create the Owner account")}
        </Button>
      </Form>
    </Door>
  );
}

export function SignIn() {
  const session = useSession().data;
  const [byPassword, setByPassword] = useState(false);
  const signIn = useEntry<Session>("sign-in", setSession);
  // The password was right: the second step asks for the code, and keeps what was typed.
  const [needsCode, setNeedsCode] = useState(false);
  useEffect(() => {
    if (session?.blocked) forgetPack();
  }, [session?.blocked]);
  if (session?.blocked) {
    return (
      <Door title={t("This device is blocked")}>
        <p>{t("A Manager blocked it. Nobody can sign in here until a Manager allows it again.")}</p>
      </Door>
    );
  }
  if (session?.shared_device?.people.length && !byPassword) return <PinDoor device={session.shared_device} onPassword={() => setByPassword(true)} />;
  const problem = signIn.error?.code === "code_needed" ? null : signIn.error;
  return (
    <Door title={t("Staff sign-in")}>
      <Form className="grid gap-4" onSubmit={(values) => signIn.mutate(values, { onError: (error) => error.code === "code_needed" && setNeedsCode(true) })}>
        <Field label={t("Username, email or phone")} name="username" autoComplete="username" autoCapitalize="none" autoFocus readOnly={needsCode} error={problem} />
        <Field label={t("Password")} name="password" type="password" autoComplete="current-password" readOnly={needsCode} error={problem} />
        {needsCode && <CodeField autoFocus error={problem} />}
        <Problem error={problem} />
        <Button kind="main" type="submit" disabled={signIn.isPending}>
          {t("Sign in")}
        </Button>
        {needsCode && (
          <Button
            onClick={() => {
              setNeedsCode(false);
              signIn.reset();
            }}
          >
            {t("Somebody else")}
          </Button>
        )}
      </Form>
      {session?.email_reset ? (
        <Link to="/forgot" className="text-accent underline">
          {t("Forgot your password?")}
        </Link>
      ) : (
        <p className="text-quiet">{t("Forgot your password? Ask your Manager, or the Owner if you are a Manager.")}</p>
      )}
    </Door>
  );
}

/** The code from the app or, when the phone is gone, one from paper. */
export function CodeField({ onlyApp, ...props }: { autoFocus?: boolean; onlyApp?: boolean; error: ApiError | null }) {
  const [onPaper, setOnPaper] = useState(false);
  return (
    <div>
      {onPaper ? (
        <Field key="paper" label={t("Recovery code")} name="code" autoComplete="off" autoCapitalize="none" maxLength={14} hint={t("One of the ten you wrote down. Each works once.")} {...props} autoFocus />
      ) : (
        <Field key="app" label={t("Code from your app")} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} hint={t("6 digits. They change every 30 seconds.")} {...props} />
      )}
      {!onlyApp && (
        <button type="button" className="min-h-11 text-accent underline" onClick={() => setOnPaper(!onPaper)}>
          {onPaper ? t("Use the code from the app") : t("Without the phone: use a recovery code")}
        </button>
      )}
    </div>
  );
}

/** On a device that several people use: tap your name, type your PIN. */
function PinDoor({ device, onPassword }: { device: NonNullable<Session["shared_device"]>; onPassword: () => void }) {
  const [who, setWho] = useState<(typeof device.people)[number] | null>(null);
  const enter = useEntry<Session>("sign-in/pin", setSession);
  if (!who) {
    return (
      <Door title={t("Who are you?")} lead={device.name}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {device.people.map((one) => (
            <li key={one.id}>
              <Button className="w-full text-left" onClick={() => setWho(one)}>
                <span className="block">{one.name}</span>
                <span className="block text-base font-normal text-quiet">{said(one.role_name)}</span>
              </Button>
            </li>
          ))}
        </ul>
        <button type="button" className="min-h-11 justify-self-start text-accent underline" onClick={onPassword}>
          {t("Sign in with a password")}
        </button>
      </Door>
    );
  }
  return (
    <Door title={who.name} lead={device.name}>
      <Form key={enter.failureCount} className="grid gap-4" onSubmit={({ pin }) => enter.mutate({ person_id: String(who.id), pin: pin ?? "" })}>
        <Field label={t("Your PIN")} name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus error={enter.error} />
        {enter.error && !enter.error.fields.pin && <Problem error={enter.error} />}
        <Button kind="main" type="submit" disabled={enter.isPending}>
          {t("Sign in")}
        </Button>
        <Button
          onClick={() => {
            enter.reset();
            setWho(null);
          }}
        >
          {t("Not {name}", { name: who.name })}
        </Button>
      </Form>
    </Door>
  );
}

export function ForgotPassword() {
  const forgot = useEntry("password/forgot", () => {});
  return (
    <Door title={t("Reset your password")}>
      {forgot.isSuccess ? (
        <p role="status">{t("If that account has an email address, a link is on its way. It works for one hour.")}</p>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => forgot.mutate(values)}>
          <Field label={t("Username, email or phone")} name="username" autoComplete="username" autoCapitalize="none" error={forgot.error} />
          <Problem error={forgot.error} />
          <Button kind="main" type="submit" disabled={forgot.isPending}>
            {t("Email me a link")}
          </Button>
        </Form>
      )}
      <Link to="/" className="text-accent underline">
        {t("Back to sign-in")}
      </Link>
    </Door>
  );
}

export function ResetPassword() {
  const { who = "", token = "" } = useParams();
  const navigate = useNavigate();
  const reset = useEntry("password/reset", () => navigate("/", { replace: true }));
  return (
    <Door title={t("Choose a new password")}>
      <Form className="grid gap-4" onSubmit={(values) => reset.mutate({ ...values, who, token })}>
        <Field label={t("New password")} name="new" type="password" autoComplete="new-password" error={reset.error} hint={t("At least 10 characters.")} />
        <Problem error={reset.error} />
        <Button kind="main" type="submit" disabled={reset.isPending}>
          {t("Save and go to sign-in")}
        </Button>
      </Form>
    </Door>
  );
}

export function ChoosePassword() {
  const me = useMe();
  const change = useEntry<Session>("me/password", setSession);
  const leave = useEntry<Session>("sign-out", setSession);
  return (
    <Door title={t("Choose your own password")} lead={t("Welcome, {full_name}. Only you should know it.", { full_name: me.full_name })}>
      <Form className="grid gap-4" onSubmit={(values) => change.mutate(values)}>
        <input type="hidden" name="username" autoComplete="username" value={me.username} />
        <Field label={t("Password you were given")} name="current" type="password" autoComplete="current-password" error={change.error} />
        <Field label={t("New password")} name="new" type="password" autoComplete="new-password" error={change.error} hint={t("At least 10 characters.")} />
        <Problem error={change.error} />
        <Button kind="main" type="submit" disabled={change.isPending}>
          {t("Save and continue")}
        </Button>
        <Button onClick={() => leave.mutate({})}>{t("Sign out")}</Button>
      </Form>
    </Door>
  );
}

