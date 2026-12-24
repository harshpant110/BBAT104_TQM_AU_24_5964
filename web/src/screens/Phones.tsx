import { useEffect, useState } from "react";
import { useAct, useLive } from "../live";
import { canGetMessages, isApp, isApple, type Messages, offer, startMessages, stopMessages } from "../phone";
import { Button, Dialog, Loading, Mark, PageHead, post, Problem, when } from "../ui";
import { said, t } from "../words";

type Phone = { id: number; name: string; person: string; role_name: string; seen_at: string; gets_messages: boolean; waits: number; trouble: string; told_at: string | null; is_this: boolean; can_change: boolean; blocked_at: string | null; blocked_by: string | null };
const nameOf = (phone: Phone) => phone.name.split(", ").map(said).join(", ");
type Phones = { link: string; qr: string; is_secure: boolean; phones: Phone[] };

/** The app for phones, and every device on which somebody of the staff signed in. */
export function PhonesScreen() {
  const { data, error } = useLive<Phones>("phones", { every: 60 });
  const [blocking, setBlocking] = useState<Phone | null>(null);
  const change = useAct(({ id, what }: { id: number; what: "block" | "allow" }) => post(`phones/${id}/${what}`), () => setBlocking(null));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Phones")} />
      <section aria-labelledby="install" className="mb-8 flex max-w-3xl flex-wrap items-start gap-5 rounded-lg border border-line bg-panel p-4">
        <img src={data.qr} alt={t("Code with the address of the staff screens")} className="w-44 rounded-lg bg-white p-2" />
        <div className="grid min-w-64 flex-1 gap-2">
          <h2 id="install">{t("The app on a phone")}</h2>
          <p>
            {t("Scan the code with the camera of the phone, or open this address:")} <span className="break-all">{data.link}</span>
          </p>
          <ul className="list-disc ps-5 text-quiet">
            <li>{t("Android: open the menu of Chrome and choose “Install app”.")}</li>
            <li>{t("iPhone: in Safari tap Share, then “Add to Home Screen”.")}</li>
            <li>{t("Sign in there, and switch on messages in My account.")}</li>
          </ul>
          {!data.is_secure && <p className="text-bad">{t("Phones install the app and show messages only when your address starts with https. The README says how to get that.")}</p>}
        </div>
      </section>
      <h2 className="mb-1">{t("Where people signed in")}</h2>
      <p className="mb-4 max-w-2xl text-quiet">{t("Block a phone that is lost: whoever has it is signed out at once and cannot sign in on it again. If they may know the password too, give the person a new one under Team.")}</p>
      <ul className="max-w-3xl divide-y divide-line rounded-lg border border-line bg-panel">
        {data.phones.map((phone) => (
          <li key={phone.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span>
              <span className="font-semibold">{phone.person}</span> {phone.is_this && <Mark tone="accent">{t("This device")}</Mark>} {phone.blocked_at && <Mark tone="bad">{t("Blocked")}</Mark>} {phone.gets_messages && <Mark tone="good">{t("Gets messages")}</Mark>}
              <span className="block text-base text-quiet">
                {nameOf(phone)}
                {phone.blocked_at ? t(", blocked by {name}, {when}", { name: phone.blocked_by, when: when(phone.blocked_at) }) : t(", last used {when}", { when: when(phone.seen_at) })}
              </span>
              {phone.waits > 0 && <span className="block text-base text-accent">{t("{n} things without a connection still wait on it, as of {when}.", { n: phone.waits, when: when(phone.told_at!) })}</span>}
              {phone.trouble && <span className="block text-base text-bad">{t("Last problem: {trouble}", { trouble: phone.trouble })}</span>}
            </span>
            {phone.can_change &&
              (phone.blocked_at ? (
                <Button aria-label={t("Allow {device} of {person}", { device: nameOf(phone), person: phone.person })} disabled={change.isPending} onClick={() => change.mutate({ id: phone.id, what: "allow" })}>
                  {t("Allow again")}
                </Button>
              ) : (
                <Button aria-label={t("Block {device} of {person}", { device: nameOf(phone), person: phone.person })} onClick={() => setBlocking(phone)}>
                  {t("Block")}
                </Button>
              ))}
          </li>
        ))}
      </ul>
      {!blocking && <Problem error={change.error} />}
      {blocking && (
        <Dialog title={t("Block this phone?")} onClose={() => setBlocking(null)}>
          <p className="mb-4">{t("{device} of {person} is signed out at once, and nobody can sign in on it until it is allowed again.", { device: nameOf(blocking), person: blocking.person })}</p>
          <Problem error={change.error} />
          <Button kind="danger" disabled={change.isPending} onClick={() => change.mutate({ id: blocking.id, what: "block" })}>
            {t("Block it")}
          </Button>
        </Dialog>
      )}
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
        <p className="text-quiet">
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
