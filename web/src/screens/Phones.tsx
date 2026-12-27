import { useEffect, useState } from "react";
import { useAct, useLive } from "../live";
import { canGetMessages, isApp, isApple, type Messages, offer, startMessages, stopMessages } from "../phone";
import { say, sayWhy } from "../toast";
import { Button, Card, Mark, Problem, post, Skeleton, shortAgo } from "../ui";
import { said, t } from "../words";
import { SharedDevices } from "./SharedDevices";

type Phone = {
  id: number;
  name: string;
  person: string;
  seen_at: string;
  waits: number;
  trouble: string;
  told_at: string | null;
  is_this: boolean;
  can_change: boolean;
  blocked_at: string | null;
};

/** Every device on which somebody of the staff signed in. */
export function PhonesScreen() {
  const { data, error } = useLive<{ phones: Phone[] }>("phones", { every: 60 });
  const [asks, setAsks] = useState<number | null>(null);
  const change = useAct(
    ({ id, what }: { id: number; what: "block" | "allow" }) => post(`phones/${id}/${what}`),
    () => setAsks(null),
  );
  const turn = (id: number, what: "block" | "allow") =>
    change.mutate({ id, what }, { onSuccess: () => say(what === "block" ? t("Phone removed") : t("Phone allowed again")), onError: sayWhy });
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t(
          "A phone appears here the first time somebody signs in on it. Removing a phone stops it at once, even if the person is still signed in; the same person can keep working on another phone or the web.",
        )}
      </p>
      {error ? (
        <Card className="px-6! text-destructive">{t("Could not load the phones.")}</Card>
      ) : !data ? (
        <Skeleton className="h-32" />
      ) : data.phones.length === 0 ? (
        <Card className="py-14 text-center text-muted-foreground">{t("No phones yet. They appear after somebody signs in on one.")}</Card>
      ) : (
        <div className="flex flex-col gap-3">
          {data.phones.map((phone) => (
            <Card key={phone.id} className="gap-2!">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{phone.name.split(", ").map(said).join(", ")}</span>
                {phone.blocked_at ? <Mark tone="quiet">{t("Removed")}</Mark> : <Mark tone="accent">{t("Active")}</Mark>}
                <span className="text-muted-foreground">
                  {phone.person}
                  {phone.is_this && ` · ${t("This device")}`}
                </span>
              </div>
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-4">
                {[
                  [t("Last seen"), shortAgo(phone.seen_at)],
                  [t("Last synced"), phone.told_at ? shortAgo(phone.told_at) : t("never")],
                  [t("Waiting to send"), phone.waits],
                  [t("Needs attention"), phone.trouble ? 1 : 0],
                ].map(([name, value], i) => (
                  <div key={name}>
                    <dt className="text-xs text-muted-foreground">{name}</dt>
                    <dd className={`tabular-nums ${i === 3 && phone.trouble ? "font-semibold text-destructive" : ""}`}>{value}</dd>
                  </div>
                ))}
              </dl>
              {phone.trouble && <p className="text-destructive">{t("Last problem: {trouble}", { trouble: phone.trouble })}</p>}
              {phone.can_change && (
                <div className="flex gap-2">
                  {phone.blocked_at ? (
                    <Button size="small" disabled={change.isPending} onClick={() => turn(phone.id, "allow")}>
                      {t("Allow again")}
                    </Button>
                  ) : asks === phone.id ? (
                    <>
                      <span className="self-center">{t("Stop this phone now?")}</span>
                      <Button kind="danger" size="small" disabled={change.isPending} onClick={() => turn(phone.id, "block")}>
                        {t("Yes, remove")}
                      </Button>
                      <Button size="small" onClick={() => setAsks(null)}>
                        {t("No")}
                      </Button>
                    </>
                  ) : (
                    <Button kind="danger" size="small" onClick={() => setAsks(phone.id)}>
                      {t("Remove this phone")}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <SharedDevices />
    </>
  );
}

/** In My account: the app, and messages while it is closed. */
export function ThisPhone() {
  const state = useLive<Messages>("me/messages", { on: canGetMessages });
  const [saidNo, setSaidNo] = useState(canGetMessages && Notification.permission === "denied");
  const [canInstall, setCanInstall] = useState(offer !== null);
  useEffect(() => {
    const look = () => setCanInstall(offer !== null);
    addEventListener("beforeinstallprompt", look);
    addEventListener("appinstalled", look);
    return () => {
      removeEventListener("beforeinstallprompt", look);
      removeEventListener("appinstalled", look);
    };
  }, []);
  const start = useAct(startMessages, (found) => setSaidNo(found === null));
  const stop = useAct(stopMessages);
  const test = useAct(() => post("me/messages/test"));
  const isOn = state.data?.is_on;
  return (
    <section aria-labelledby="this-phone" className="grid justify-items-start gap-4">
      <div>
        <h2 id="this-phone" className="mb-1">
          {t("Messages on this phone")}
        </h2>
        <p className="text-muted-foreground">
          {!canGetMessages
            ? isApple && !isApp
              ? t("On an iPhone, first put the app on the home screen: tap Share in Safari, then “Add to Home Screen”. Open it from there and come back here.")
              : t("This browser cannot show messages. They need an address that starts with https and a browser such as Chrome.")
            : saidNo
              ? t("Your browser is set to show no messages from here. Allow them in its settings, then come back.")
              : t("New orders, food that is ready, calls and requests, also while the app is closed. They stop when you sign out.")}
        </p>
      </div>
      {canInstall && (
        <Button
          onClick={() => {
            void offer?.prompt();
            setCanInstall(false);
          }}
        >
          {t("Install the app")}
        </Button>
      )}
      {canGetMessages && !saidNo && state.data && (
        <div className="flex flex-wrap gap-2">
          {isOn ? (
            <>
              <Button disabled={test.isPending} onClick={() => test.mutate()}>
                {t("Send a test")}
              </Button>
              <Button disabled={stop.isPending} onClick={() => stop.mutate()}>
                {t("Switch messages off")}
              </Button>
            </>
          ) : (
            <Button disabled={start.isPending} onClick={() => start.mutate()}>
              {t("Switch messages on")}
            </Button>
          )}
        </div>
      )}
      {test.isSuccess && <p role="status">{t("Sent. It should arrive within a few seconds.")}</p>}
      <Problem error={start.error ?? stop.error ?? test.error} />
    </section>
  );
}
