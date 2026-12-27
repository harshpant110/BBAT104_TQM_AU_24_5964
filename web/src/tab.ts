/* Each browser tab signs in by itself, see server/people/tabs.py. A tab keeps only its number, which is no secret: the session is in a cookie that no script can read. */
import { call, type Session, setApi } from "./api";
import { isApp } from "./phone";

const NUMBER = "tab";
/** Stands there while the page of a tab is open. A copy of the tab takes it along, and so finds out that it is one. */
const OPEN = "tab-open";
type Question = { nonce: string; is?: string; href?: string };

/** An app that was installed on a phone is one window. It stays signed in when the phone closes it, like the messages it gets. */
const store = isApp ? localStorage : sessionStorage;

const newNumber = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (one) => one.toString(16).padStart(2, "0")).join("");
const line = "BroadcastChannel" in window ? new BroadcastChannel("tabs") : null;

/** Asks the other open tabs. The number of the one that knows, or null when nobody answers. */
function ask(question: Omit<Question, "nonce">) {
  return new Promise<string | null>((done) => {
    const nonce = newNumber();
    const end = (found: string | null) => {
      line?.removeEventListener("message", hear);
      clearTimeout(timer);
      done(found);
    };
    const hear = ({ data }: MessageEvent<{ to?: string; tab?: string }>) => data.to === nonce && data.tab && end(data.tab);
    const timer = setTimeout(end, !line ? 0 : question.is ? 1000 : 250, null);
    line?.addEventListener("message", hear);
    line?.postMessage({ ...question, nonce } satisfies Question);
  });
}

/** Goes on as the person of another tab, in a session of its own: from then on neither changes the other. */
async function goOnFrom(tab: string) {
  setApi(`/api/t/${tab}/`);
  try {
    const { me } = await call<Session>("GET", "session", undefined, true);
    if (me) return (await call<{ tab: string }>("POST", "session/tab", {}, true)).tab;
  } catch {
    // Then somebody signs in here.
  }
  return newNumber();
}

async function findNumber() {
  const mine = store.getItem(NUMBER);
  if (mine) return (isApp || sessionStorage.getItem(OPEN)) && (await ask({ is: mine })) ? goOnFrom(mine) : mine;
  const from = await ask({ href: location.href });
  return from ? goOnFrom(from) : newNumber();
}

/** Before anything is asked of the server. */
export async function startTab() {
  const mine = await findNumber();
  setApi(`/api/t/${mine}/`);
  store.setItem(NUMBER, mine);
  sessionStorage.setItem(OPEN, "yes");
  addEventListener("pagehide", () => sessionStorage.removeItem(OPEN));
  addEventListener("pageshow", () => sessionStorage.setItem(OPEN, "yes"));
  void navigator.locks?.request(`tab ${mine}`, () => new Promise(() => {})); // a browser does not put a tab with a lock to sleep, so it can always answer

  // A link that somebody opens in a new tab: that one goes on as the same person. An address that is typed there does not.
  let given = { href: "", until: 0 };
  for (const kind of ["click", "auxclick", "contextmenu"] as const) {
    addEventListener(
      kind,
      (event) => {
        const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[href]");
        if (link && (kind !== "click" || event.ctrlKey || event.metaKey || event.shiftKey || link.target))
          given = { href: link.href, until: Date.now() + 15_000 };
      },
      true,
    );
  }
  line?.addEventListener("message", ({ data }: MessageEvent<Partial<Question>>) => {
    const isGiven = data.href !== undefined && data.href === given.href && Date.now() < given.until;
    if (isGiven) given = { href: "", until: 0 };
    if (data.nonce && (data.is === mine || isGiven)) line.postMessage({ to: data.nonce, tab: mine });
  });
}
