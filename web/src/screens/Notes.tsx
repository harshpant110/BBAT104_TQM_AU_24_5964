import { Link } from "react-router";
import { useAct, useLive } from "../live";
import { Button, Loading, PageHead, post, Problem, when } from "../ui";
import { said, t } from "../words";

type Note = { key: string; kind: string; text: string; to: string; at: string; is_read: boolean };

/** What this person was told in the last two weeks. The alerts themselves go away once the thing is done. */
export function NotesScreen() {
  const { data, error } = useLive<{ unread: number; notes: Note[] }>("notes");
  const mark = useAct((body: { keys?: string[]; is_read?: boolean }) => post("notes/read", body));
  if (!data) return <Loading error={error} />;
  return (
    <>
      <PageHead title={t("Notes")}>
        {data.unread > 0 && (
          <Button disabled={mark.isPending} onClick={() => mark.mutate({})}>
            {t("Mark all as read")}
          </Button>
        )}
      </PageHead>
      <Problem error={mark.error} />
      {data.notes.length === 0 ? (
        <p className="text-quiet">{t("Nothing yet. Food that is ready, new orders, bookings and what runs low are noted here for the people they concern.")}</p>
      ) : (
        <ul className="max-w-3xl divide-y divide-line rounded-lg border border-line bg-panel">
          {data.notes.map((note) => (
            <li key={note.key} className="flex items-center gap-3 pr-3">
              <Link to={note.to} onClick={() => !note.is_read && mark.mutate({ keys: [note.key] })} className={`min-w-0 flex-1 px-4 py-3 hover:bg-raised ${note.is_read ? "text-quiet" : "font-semibold"}`}>
                {!note.is_read && <span className="mr-2 inline-block size-2.5 rounded-full bg-accent" role="img" aria-label={t("Unread")} />}
                {said(note.text)}
                <span className="block text-base font-normal text-quiet">{when(note.at)}</span>
              </Link>
              <Button disabled={mark.isPending} aria-label={`${note.is_read ? t("Mark as unread") : t("Mark as read")}: ${said(note.text)}`} onClick={() => mark.mutate({ keys: [note.key], is_read: !note.is_read })}>
                {note.is_read ? t("Unread") : t("Read")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

