import { useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { type ApiError, call, type Session } from "../api";
import { setSession, useMe, useSession } from "../session";
import { Button, Field, Form, Problem } from "../ui";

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
    </main>
  );
}

function useEntry<T>(path: string, onSuccess: (result: T) => void) {
  return useMutation<T, ApiError, Record<string, string>>({ mutationFn: (values) => call<T>("POST", path, values), onSuccess });
}

export function SetUp() {
  const setUp = useEntry<Session>("setup", setSession);
  return (
    <Door title="Set up your restaurant" lead="This happens once. It creates the Owner account.">
      <Form className="grid gap-4" onSubmit={(values) => setUp.mutate(values)}>
        <Field label="Setup code" name="code" autoComplete="off" error={setUp.error} hint="The server prints it when it starts." />
        <Field label="Restaurant name" name="restaurant_name" autoComplete="organization" error={setUp.error} />
        <Field label="Your full name" name="full_name" autoComplete="name" error={setUp.error} />
        <Field label="Username" name="username" autoComplete="username" autoCapitalize="none" error={setUp.error} hint="You sign in with this." />
        <Field label="Password" name="password" type="password" autoComplete="new-password" error={setUp.error} hint="At least 10 characters." />
        <Problem error={setUp.error} />
        <Button kind="main" type="submit" disabled={setUp.isPending}>
          Create the Owner account
        </Button>
      </Form>
    </Door>
  );
}

export function SignIn() {
  const session = useSession().data;
  const signIn = useEntry<Session>("sign-in", setSession);
  return (
    <Door title="Staff sign-in">
      <Form className="grid gap-4" onSubmit={(values) => signIn.mutate(values)}>
        <Field label="Username" name="username" autoComplete="username" autoCapitalize="none" autoFocus error={signIn.error} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" error={signIn.error} />
        <Problem error={signIn.error} />
        <Button kind="main" type="submit" disabled={signIn.isPending}>
          Sign in
        </Button>
      </Form>
      {session?.email_reset ? (
        <Link to="/forgot" className="text-accent underline">
          Forgot your password?
        </Link>
      ) : (
        <p className="text-quiet">Forgot your password? Ask your Manager, or the Owner if you are a Manager.</p>
      )}
    </Door>
  );
}

export function ForgotPassword() {
  const forgot = useEntry("password/forgot", () => {});
  return (
    <Door title="Reset your password">
      {forgot.isSuccess ? (
        <p role="status">If that account has an email address, a link is on its way. It works for one hour.</p>
      ) : (
        <Form className="grid gap-4" onSubmit={(values) => forgot.mutate(values)}>
          <Field label="Username" name="username" autoComplete="username" autoCapitalize="none" error={forgot.error} />
          <Problem error={forgot.error} />
          <Button kind="main" type="submit" disabled={forgot.isPending}>
            Email me a link
          </Button>
        </Form>
      )}
      <Link to="/" className="text-accent underline">
        Back to sign-in
      </Link>
    </Door>
  );
}

export function ResetPassword() {
  const { who = "", token = "" } = useParams();
  const navigate = useNavigate();
  const reset = useEntry("password/reset", () => navigate("/", { replace: true }));
  return (
    <Door title="Choose a new password">
      <Form className="grid gap-4" onSubmit={(values) => reset.mutate({ ...values, who, token })}>
        <Field label="New password" name="new" type="password" autoComplete="new-password" error={reset.error} hint="At least 10 characters." />
        <Problem error={reset.error} />
        <Button kind="main" type="submit" disabled={reset.isPending}>
          Save and go to sign-in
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
    <Door title="Choose your own password" lead={`Welcome, ${me.full_name}. Only you should know it.`}>
      <Form className="grid gap-4" onSubmit={(values) => change.mutate(values)}>
        <input type="hidden" name="username" autoComplete="username" value={me.username} />
        <Field label="Password you were given" name="current" type="password" autoComplete="current-password" error={change.error} />
        <Field label="New password" name="new" type="password" autoComplete="new-password" error={change.error} hint="At least 10 characters." />
        <Problem error={change.error} />
        <Button kind="main" type="submit" disabled={change.isPending}>
          Save and continue
        </Button>
        <Button onClick={() => leave.mutate({})}>Sign out</Button>
      </Form>
    </Door>
  );
}
