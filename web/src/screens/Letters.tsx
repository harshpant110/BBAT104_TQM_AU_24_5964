import { useState } from "react";
import { call } from "../api";
import { useAct, useLive } from "../live";
import { SheetLinks } from "../sheet";
import { Actions, Button, Choice, Dialog, Field, Form, Loading, PageHead, post, Problem, Section, Segments, when } from "../ui";
import { said, t } from "../words";

type Way = "email" | "phone";
type Letters = {
  kept: { id: number; name: string; group: string; way: Way; subject: string; text: string }[];
  letters: { id: number; group: string; group_code: string; way: Way; way_name: string; subject: string; text: string; at: string; by: string; people: number; sent: number; failed: number }[];
  groups: { code: string; name: string; email: number; phone: number }[];
  email_works: boolean;
  can_take_list: boolean;
  most: number;
};
const ABOUT: Record<string, string> = { regular: t("5 visits or more"), away: t("nobody saw them for 60 days"), birthday: t("their birthday is this month") };

/** One message to many customers. Who said no never gets one. */
export function LettersScreen() {
  const { data, error } = useLive<Letters>("letters");
  const [way, setWay] = useState<Way | null>(null);
  const [group, setGroup] = useState("all");
  const [text, setText] = useState("");
  const [subject, setSubject] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const chosen = way ?? (data?.email_works ? "email" : "phone");
  const send = useAct(
    (values: Record<string, string>) => post("letters", { group, way: chosen, subject: values.subject ?? "", text }),
    () => {
      setText("");
      setSubject("");
      setSure(false);
    },
  );
  const keep = useAct(
    () => post("letters/kept", { name, group, way: chosen, subject: chosen === "email" ? subject : "", text }),
    () => setName(null),
  );
  const drop = useAct((id: number) => call("DELETE", `letters/kept/${id}`));
  /** Into the form, to be looked at and sent. */
  const use = (found: { group: string; way: Way; subject: string; text: string }) => {
    setWay(found.way);
    setGroup(found.group);
    setSubject(found.subject);
    setText(found.text);
    setSure(false);
    scrollTo(0, 0);
  };
  if (!data) return <Loading error={error} />;
  const reach = Math.min(data.groups.find((one) => one.code === group)?.[chosen] ?? 0, data.most);
  return (
    <>
      <PageHead title={t("Messages to customers")} />
      <Form
        className="mb-10 grid max-w-xl gap-5"
        onSubmit={(values) => {
          if (sure) send.mutate(values);
          else setSure(true);
        }}
      >
        <Segments
          label={t("How")}
          value={chosen}
          onChange={(next) => {
            setWay(next);
            setSure(false);
          }}
          options={[
            { value: "email", name: t("Email") },
            { value: "phone", name: t("SMS or WhatsApp") },
          ]}
        />
        {chosen === "email" && !data.email_works && <p className="text-bad">{t("Sending email is not set up on this server yet.")}</p>}
        {chosen === "phone" && (
          <p className="text-quiet">
            {data.can_take_list
              ? t("You get a list with names, numbers and a WhatsApp link for each person. Nothing is sent by itself.")
              : t("This gives a list with phone numbers, which needs the right to download reports. The Owner can give it to you.")}
          </p>
        )}
        <Choice
          label={t("To")}
          name="group"
          value={group}
          onChange={(event) => {
            setGroup(event.target.value);
            setSure(false);
          }}
        >
          {data.groups.map((one) => (
            <option key={one.code} value={one.code}>
              {said(one.name)}
              {ABOUT[one.code] && `, ${ABOUT[one.code]}`}: {one[chosen]}
            </option>
          ))}
        </Choice>
        {chosen === "email" && <Field label={t("Subject (optional)")} name="subject" maxLength={120} autoComplete="off" value={subject} onChange={(event) => setSubject(event.target.value)} error={send.error} />}
        <div>
          <label htmlFor="text" className="mb-1 block font-medium">
            {t("Message")}
          </label>
          <textarea id="text" rows={6} maxLength={600} value={text} onChange={(event) => setText(event.target.value)} className="control py-2" aria-describedby="left" />
          <p id="left" className="text-base text-quiet">
            {t("{text} characters left. {chosen}", { text: 600 - text.length, chosen: chosen === "email" && t("Their name comes before it, and a link to stop such messages after it.") })}
          </p>
        </div>
        <Problem error={send.error} />
        {sure && (
          <p role="status" className="rounded-md border border-accent px-3 py-2">
            {t("{reach} The next message can be written in an hour.", { reach: chosen === "email" ? t("This goes to {reach} {people} by email now. It cannot be called back.", { reach, people: reach === 1 ? t("person") : t("people") }) : t("This makes a list of {reach} {people}.", { reach, people: reach === 1 ? t("person") : t("people") }) })}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" kind="main" disabled={send.isPending || !reach || text.trim().length < 5 || (chosen === "email" ? !data.email_works : !data.can_take_list)}>
            {sure ? (chosen === "email" ? t("Yes, send it to {reach}", { reach }) : t("Yes, make the list")) : chosen === "email" ? t("Send the message") : t("Make the list")}
          </Button>
          {sure ? (
            <Button onClick={() => setSure(false)}>{t("Not yet")}</Button>
          ) : (
            <Button disabled={text.trim().length < 5} onClick={() => setName("")}>
              {t("Keep it for later")}
            </Button>
          )}
        </div>
      </Form>
      {name !== null && (
        <Dialog title={t("Keep it for later")} onClose={() => setName(null)}>
          <Form className="grid gap-4" onSubmit={() => keep.mutate()}>
            <Field label={t("Name")} name="name" maxLength={60} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} error={keep.error} hint={t("Such as Diwali. The same name again replaces it.")} />
            <Problem error={keep.error} />
            <Actions onClose={() => setName(null)} busy={keep.isPending} label={t("Keep it")} />
          </Form>
        </Dialog>
      )}
      {data.kept.length > 0 && (
        <Section title={t("Kept for later")}>
          <Problem error={drop.error} />
          <ul className="divide-y divide-line">
            {data.kept.map((one) => (
              <li key={one.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3">
                <span className="max-w-xl">
                  <span className="block font-medium">{one.name}</span>
                  <span className="line-clamp-2 whitespace-pre-line text-quiet">{one.text}</span>
                </span>
                <span className="flex gap-2">
                  <Button aria-label={t("Write “{name}” again", { name: one.name })} onClick={() => use(one)}>
                    {t("Use it")}
                  </Button>
                  <Button aria-label={t("Remove “{name}”", { name: one.name })} disabled={drop.isPending} onClick={() => drop.mutate(one.id)}>
                    {t("Remove")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title={t("Written so far")}>
        {data.letters.length === 0 && <p className="text-quiet">{t("Nothing yet.")}</p>}
        <ul className="divide-y divide-line">
          {data.letters.map((letter) => (
            <li key={letter.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3">
              <span className="max-w-xl">
                {letter.subject && <span className="block font-medium">{letter.subject}</span>}
                <span className="whitespace-pre-line">{letter.text}</span>
                <span className="block text-base text-quiet">
                  {t("{at}, {by}, {group} by {email}", { at: when(letter.at), by: letter.by, group: said(letter.group).toLowerCase(), email: letter.way === "email" ? t("email") : said(letter.way_name) })}
                </span>
              </span>
              <span className="grid justify-items-end gap-2 text-right">
                <Button onClick={() => use({ ...letter, group: letter.group_code })}>{t("Write it again")}</Button>
                {letter.way === "email" ? (
                  <>
                    {t("{sent} of {people} sent", { sent: letter.sent, people: letter.people })}
                    {letter.failed > 0 && <span className="block text-bad">{t("{failed} could not be sent", { failed: letter.failed })}</span>}
                  </>
                ) : (
                  data.can_take_list && <SheetLinks all={`letters/${letter.id}/list`} />
                )}
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

