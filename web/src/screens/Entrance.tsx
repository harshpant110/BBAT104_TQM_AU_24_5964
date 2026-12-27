import { useMutation } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { type ApiError, call, type Session } from "../api";
import { forgetPacks } from "../kept";
import { chooseForDevice } from "../language";
import { LanguagePicker } from "../Shell";
import { endedByItself, setSession, useSession } from "../session";
import { Actions, Button, Field, Form, PasswordField, Skeleton } from "../ui";
import { language, said, t } from "../words";
import { PasswordForm } from "./Mine";

const small = "text-center text-xs text-muted-foreground";
const link = "font-medium text-foreground hover:underline";
const boxes = "flex flex-col gap-5 [&_.control]:h-11";

/** What people see before they are signed in. */
function Door({ title = "RestroFlow", lead, wide, children }: { title?: string; lead?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <main className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-background px-4 py-10">
      <div className="absolute end-4 top-4">
        <LanguagePicker value={language} onPick={chooseForDevice} />
      </div>
      <div
        className={`w-full transition duration-350 ease-out motion-reduce:transition-none starting:translate-y-3.5 starting:opacity-0 ${wide ? "max-w-lg" : "max-w-sm"}`}
      >
        <header className={`flex flex-col items-center gap-2 text-center ${wide ? "mb-6" : "mb-10"}`}>
          <a href="/" aria-label={t("Restaurant website")}>
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-11 rounded-lg" />
          </a>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {lead && <p className="text-sm text-muted-foreground">{lead}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}

/** What went wrong with the whole form. What is wrong with one field stands under it. */
const Wrong = ({ error }: { error: ApiError | null }) =>
  error &&
  !Object.keys(error.fields).length && (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {error.message}
    </p>
  );

const Go = ({ busy, children }: { busy: boolean; children: ReactNode }) => (
  <Button kind="main" type="submit" className="mt-2 h-12! text-base!" disabled={busy}>
    {children}
  </Button>
);

function useEntry<T>(path: string, onSuccess: (result: T) => void) {
  return useMutation<T, ApiError, Record<string, string>>({ mutationFn: (values) => call<T>("POST", path, values), onSuccess });
}

export function SetUp() {
  const { error, isPending, mutate } = useEntry<Session>("setup", setSession);
  return (
    <Door lead={t("Set up your restaurant")} wide>
      <Form method="post" noValidate className={boxes} onSubmit={(values) => mutate(values)}>
        <Field label={t("Restaurant name")} name="restaurant_name" autoComplete="organization" error={error} />
        <Field label={t("Your name")} name="full_name" autoComplete="name" error={error} />
        <Field label={t("Email")} name="email" type="email" autoComplete="username" placeholder={t("you@restaurant.com")} error={error} />
        <PasswordField label={t("Password")} name="password" autoComplete="new-password" placeholder={t("At least 10 characters")} error={error} />
        <PasswordField
          label={t("Setup token")}
          name="code"
          autoComplete="off"
          hint={t("Shown in the server's log when it starts. Only whoever runs the server can see it.")}
          error={error}
        />
        <Wrong error={error} />
        <Go busy={isPending}>{isPending ? t("Creating your account…") : t("Create account")}</Go>
      </Form>
    </Door>
  );
}

export function SignIn() {
  const session = useSession().data;
  const [byPassword, setByPassword] = useState(false);
  const { error, isPending, mutate, reset } = useEntry<Session>("sign-in", setSession);
  // The password was right: the second step asks for the code, and keeps what was typed.
  const [needsCode, setNeedsCode] = useState(false);
  useEffect(() => {
    if (session?.blocked) forgetPacks();
  }, [session?.blocked]);
  if (session?.blocked) {
    return (
      <Door title={t("This device is blocked")}>
        <p className={small}>{t("A Manager blocked it. Nobody can sign in here until a Manager allows it again.")}</p>
      </Door>
    );
  }
  if (session?.shared_device?.people.length && !byPassword) return <PinDoor device={session.shared_device} onPassword={() => setByPassword(true)} />;
  const problem = error?.code === "code_needed" ? null : error;
  return (
    <Door lead={t("Sign in to manage your restaurant")}>
      <Form method="post" className={boxes} onSubmit={(values) => mutate(values, { onError: ({ code }) => code === "code_needed" && setNeedsCode(true) })}>
        {endedByItself && !problem && (
          <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2.5 text-sm">
            {t("Your session has ended. Please sign in again.")}
          </p>
        )}
        <Field
          label={t("Email or phone number")}
          name="username"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          autoFocus
          readOnly={needsCode}
          placeholder={t("Email, phone number or username")}
          error={problem}
        />
        <PasswordField
          label={t("Password")}
          name="password"
          autoComplete="current-password"
          enterKeyHint="go"
          readOnly={needsCode}
          placeholder={t("Your password")}
          error={problem}
        />
        {needsCode && (
          <Field
            label={t("Verification code")}
            name="code"
            autoComplete="one-time-code"
            autoCapitalize="none"
            maxLength={12}
            autoFocus
            placeholder={t("6-digit code or recovery code")}
            hint={t("Open your authenticator app, or use one of your recovery codes.")}
            error={problem}
          />
        )}
        <Wrong error={problem} />
        <Go busy={isPending}>{isPending ? t("Signing in…") : t("Sign in")}</Go>
      </Form>
      <p className={`mt-6 [@media(min-height:44rem)]:absolute [@media(min-height:44rem)]:inset-x-4 [@media(min-height:44rem)]:bottom-6 ${small}`}>
        {needsCode ? (
          <button type="button" className={link} onClick={() => (setNeedsCode(false), reset())}>
            {t("Somebody else")}
          </button>
        ) : session?.email_reset ? (
          <Link to="/forgot" className={link}>
            {t("Forgot your password?")}
          </Link>
        ) : (
          t("Forgot your password? Ask your Manager, or the Owner if you are a Manager.")
        )}
      </p>
    </Door>
  );
}

/** On a device that several people use: tap your name, type your PIN. */
function PinDoor({ device, onPassword }: { device: NonNullable<Session["shared_device"]>; onPassword: () => void }) {
  const [who, setWho] = useState<(typeof device.people)[number] | null>(null);
  const enter = useEntry<Session>("sign-in/pin", setSession);
  if (!who) {
    return (
      <Door title={t("Who are you?")} lead={device.name} wide>
        <ul className="grid gap-2 sm:grid-cols-2">
          {device.people.map((one) => (
            <li key={one.id}>
              <Button className="h-auto! w-full flex-col items-start! gap-0! px-4! py-2.5!" onClick={() => setWho(one)}>
                {one.name} <span className="text-xs font-normal text-muted-foreground">{said(one.role_name)}</span>
              </Button>
            </li>
          ))}
        </ul>
        <p className={`mt-8 ${small}`}>
          <button type="button" className={link} onClick={onPassword}>
            {t("Sign in with a password")}
          </button>
        </p>
      </Door>
    );
  }
  return (
    <Door title={who.name} lead={device.name}>
      <Form key={enter.failureCount} className={boxes} onSubmit={({ pin }) => enter.mutate({ person_id: String(who.id), pin: pin ?? "" })}>
        <Field label={t("Your PIN")} name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} autoFocus error={enter.error} />
        <Wrong error={enter.error} />
        <Go busy={enter.isPending}>{enter.isPending ? t("Signing in…") : t("Sign in")}</Go>
      </Form>
      <p className={`mt-8 ${small}`}>
        <button type="button" className={link} onClick={() => (enter.reset(), setWho(null))}>
          {t("Not {name}", { name: who.name })}
        </button>
      </p>
    </Door>
  );
}

const back = () => (
  <p className={`mt-8 ${small}`}>
    <Link to="/" className={link}>
      {t("Back to sign-in")}
    </Link>
  </p>
);

export function ForgotPassword() {
  const forgot = useEntry("password/forgot", () => {});
  return (
    <Door lead={t("Reset your password")}>
      {forgot.isSuccess ? (
        <p role="status" className="text-center text-sm">
          {t("If that account has an email address, a link is on its way. It works for one hour.")}
        </p>
      ) : (
        <Form className={boxes} onSubmit={(values) => forgot.mutate(values)}>
          <Field label={t("Email or phone number")} name="username" autoComplete="username" autoCapitalize="none" error={forgot.error} />
          <Wrong error={forgot.error} />
          <Go busy={forgot.isPending}>{t("Email me a link")}</Go>
        </Form>
      )}
      {back()}
    </Door>
  );
}

export function ResetPassword() {
  const { who = "", token = "" } = useParams();
  const navigate = useNavigate();
  const reset = useEntry("password/reset", () => navigate("/", { replace: true }));
  return (
    <Door lead={t("Choose a new password")}>
      <Form className={boxes} onSubmit={(values) => reset.mutate({ ...values, who, token })}>
        <PasswordField label={t("New password")} name="new" autoComplete="new-password" placeholder={t("At least 10 characters")} error={reset.error} />
        <Wrong error={reset.error} />
        <Go busy={reset.isPending}>{t("Save and go to sign-in")}</Go>
      </Form>
      {back()}
    </Door>
  );
}

/** Nothing else opens before they have a password that nobody else knows, so behind it stands an empty page. */
export function ChoosePassword() {
  const leave = useEntry<Session>("sign-out", setSession);
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-background p-4">
      <div aria-hidden className="absolute inset-0 grid content-start gap-4 p-8 opacity-50 blur-xs">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
      <section aria-labelledby="choose" className="relative flex w-full max-w-md flex-col gap-4 rounded-xl bg-popover p-4 text-sm ring-1 ring-foreground/10">
        <h1 id="choose" className="text-base leading-none font-medium">
          {t("Change password")}
        </h1>
        <p className="text-muted-foreground">{t("You signed in with a temporary password. Choose your own password to start using RestroFlow.")}</p>
        <PasswordForm>{(busy) => <Actions onClose={() => leave.mutate({})} back={t("Sign out")} busy={busy} label={t("Change password")} />}</PasswordForm>
      </section>
    </main>
  );
}
