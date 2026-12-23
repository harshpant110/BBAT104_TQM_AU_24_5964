import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { linkLook } from "../sheet";
import { Button, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem, when } from "../ui";
import { said, t } from "../words";

type Kind = { code: string; name: string };
export type StoredFile = { id: number; name: string; kind: string; size: number; by: string; at: string };
type Paper = { id: number; title: string; kind: string; kind_name: string; text: string; by: string; at: string; files: StoredFile[] };
type List = { kinds: Kind[]; documents: { id: number; title: string; kind: string; kind_name: string; files: number; has_text: boolean; by: string; at: string }[] };

export const FILES = ".pdf,.jpg,.jpeg,.png,.webp,.txt,.doc,.docx,.xls,.xlsx";
const sizeOf = (bytes: number) => (bytes < 1024 * 1024 ? t("{x} KB", { x: Math.max(1, Math.round(bytes / 1024)) }) : t("{bytes} MB", { bytes: (bytes / 1024 / 1024).toFixed(1) }));

/** Instructions, contracts and other papers, for the Manager only. */
export function DocumentsScreen() {
  const { data, error } = useLive<List>("documents");
  const [text, setText] = useState("");
  const [kind, setKind] = useState("");
  if (!data) return <Loading error={error} />;
  const wanted = text.trim().toLowerCase();
  const shown = data.documents.filter((one) => (!kind || one.kind === kind) && one.title.toLowerCase().includes(wanted));
  return (
    <>
      <PageHead title={t("Documents")}>
        <Link to="new" className={linkLook}>
          {t("Add a document")}
        </Link>
      </PageHead>
      {data.documents.length === 0 ? (
        <p className="text-quiet">{t("Nothing here yet. Keep instructions for the kitchen, the lease and the contracts with suppliers here. Only people with this right can open them.")}</p>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-end gap-4">
            <Field label={t("Find a document")} name="find" type="search" value={text} onChange={(event) => setText(event.target.value)} />
            <Choice label={t("Kind")} name="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">{t("All")}</option>
              {data.kinds.map((one) => (
                <option key={one.code} value={one.code}>
                  {said(one.name)}
                </option>
              ))}
            </Choice>
          </div>
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {shown.map((one) => (
              <li key={one.id}>
                <Link to={String(one.id)} className="flex flex-wrap items-center justify-between gap-x-6 px-4 py-3 hover:bg-raised">
                  <span>
                    <span className="block font-semibold">{one.title}</span>
                    <span className="text-base text-quiet">
                      {said(one.kind_name)}
                      {one.files > 0 && `, ${one.files} ${one.files === 1 ? t("file") : t("files")}`}
                    </span>
                  </span>
                  <span className="text-base text-quiet">
                    {one.by}, {when(one.at)}
                  </span>
                </Link>
              </li>
            ))}
            {shown.length === 0 && <li className="px-4 py-3 text-quiet">{t("Nothing found.")}</li>}
          </ul>
        </>
      )}
    </>
  );
}

export function DocumentScreen() {
  const { paperId = "new" } = useParams();
  const isNew = paperId === "new";
  const list = useLive<List>("documents");
  const { data: paper, error } = useLive<Paper>(`documents/${paperId}`, { on: !isNew });
  const go = useNavigate();
  const [asks, setAsks] = useState(false);
  const save = useAct((values: Record<string, string>) => (isNew ? post<Paper>("documents", values) : call<Paper>("PUT", `documents/${paperId}`, values)), (saved) => isNew && go(`/documents/${saved.id}`, { replace: true }));
  const remove = useAct(() => call("DELETE", `documents/${paperId}`), () => go("/documents", { replace: true }));
  if (!list.data || (!isNew && !paper)) return <Loading error={list.error ?? error} />;
  return (
    <>
      <PageHead title={paper?.title ?? t("A new document")}>
        <Link to="/documents" className={linkLook}>
          {t("All documents")}
        </Link>
      </PageHead>
      <Form key={paperId} className="mb-8 grid max-w-3xl gap-4" onSubmit={(values) => save.mutate(values)}>
        <Field label={t("Title")} name="title" defaultValue={paper?.title} maxLength={160} autoComplete="off" error={save.error} />
        <Choice label={t("Kind")} name="kind" defaultValue={paper?.kind ?? "instructions"} error={save.error}>
          {list.data.kinds.map((one) => (
            <option key={one.code} value={one.code}>
              {said(one.name)}
            </option>
          ))}
        </Choice>
        <label className="grid gap-1">
          <span className="font-medium">{t("Text (optional)")}</span>
          <textarea name="text" className="control min-h-56" defaultValue={paper?.text} maxLength={20000} />
        </label>
        <Problem error={save.error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button kind="main" type="submit" disabled={save.isPending}>
            {isNew ? t("Save, then add files") : t("Save")}
          </Button>
          <span role="status" className="text-good">
            {save.isSuccess && t("Saved.")}
          </span>
        </div>
      </Form>
      {paper && (
        <>
          <section className="mb-8 max-w-3xl">
            <h2 className="mb-3">{t("Files")}</h2>
            <Files files={paper.files} path={`documents/${paper.id}/files`} most={10} />
          </section>
          <Button kind="danger" onClick={() => setAsks(true)}>
            {t("Delete this document")}
          </Button>
          {asks && (
            <Dialog title={t("Delete “{title}”?", { title: paper.title })} onClose={() => setAsks(false)}>
              <p className="mb-5">{t("Its text and files are gone after that. Only the copies of all data still have them.")}</p>
              <Problem error={remove.error} />
              <div className="flex flex-wrap justify-end gap-2">
                <Button onClick={() => setAsks(false)}>{t("Keep it")}</Button>
                <Button kind="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
                  {t("Delete it")}
                </Button>
              </div>
            </Dialog>
          )}
        </>
      )}
    </>
  );
}

/** Files that open or download with a tap, and a field to add more. */
function Files({ files, path, most }: { files: StoredFile[]; path: string; most: number }) {
  const add = useAct(async (chosen: File[]) => {
    for (const file of chosen) await call("POST", `${path}?name=${encodeURIComponent(file.name)}`, file); // one after the other, so the first problem stops the rest
  });
  const remove = useAct((id: number) => call("DELETE", `documents/files/${id}`));
  return (
    <>
      {files.length > 0 && (
        <ul className="mb-4 divide-y divide-line rounded-lg border border-line bg-panel">
          {files.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
              <a href={`/api/documents/files/${file.id}`} target="_blank" rel="noreferrer" className="min-w-0 py-1 font-medium break-all underline decoration-line underline-offset-4">
                {file.name}
              </a>
              <span className="flex items-center gap-3 text-base text-quiet">
                {sizeOf(file.size)}, {file.by}
                <Button disabled={remove.isPending} aria-label={t("Delete {name}", { name: file.name })} onClick={() => remove.mutate(file.id)}>
                  {t("Delete")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Problem error={add.error ?? remove.error} />
      {files.length < most && (
        <Field
          key={files.length}
          label={add.isPending ? t("Sending…") : t("Add files")}
          name="files"
          type="file"
          multiple
          accept={FILES}
          disabled={add.isPending}
          hint={t("PDF, pictures, text, Word or Excel, up to 10 MB each and {most} in all.", { most })}
          onChange={(event) => event.target.files?.length && add.mutate([...event.target.files])}
        />
      )}
    </>
  );
}

/** The GST certificate, on the Owner's page about the restaurant. */
export function Certificate() {
  const { data } = useLive<{ file: StoredFile | null }>("gst-certificate");
  const add = useAct((file: File) => call("POST", `gst-certificate?name=${encodeURIComponent(file.name)}`, file));
  const remove = useAct(() => call("DELETE", "gst-certificate"));
  if (!data) return null;
  return (
    <section className="mt-10 max-w-3xl">
      <h2 className="mb-3">{t("GST certificate")}</h2>
      {data.file && (
        <p className="mb-4 flex flex-wrap items-center gap-3">
          <a href="/api/gst-certificate/file" target="_blank" rel="noreferrer" className="font-medium underline decoration-line underline-offset-4">
            {data.file.name}
          </a>
          <span className="text-base text-quiet">
            {sizeOf(data.file.size)}, {when(data.file.at)}
          </span>
          <Button disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t("Delete the certificate")}
          </Button>
        </p>
      )}
      <Field
        key={data.file?.id}
        label={data.file ? t("Replace it") : t("Keep a copy here (optional)")}
        name="certificate"
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp"
        hint={t("PDF or picture, up to 5 MB. Only you can open it.")}
        onChange={(event) => event.target.files?.[0] && add.mutate(event.target.files[0])}
      />
      <Problem error={add.error ?? remove.error} />
    </section>
  );
}

