import { call } from "../api";
import { useAct, useLive } from "../live";
import { Button, Check, Form, Loading, PageHead, post, Problem, Section } from "../ui";
import { Saved } from "./Rules";
import { t } from "../words";

type Ways = "" | "dine_in" | "takeaway" | "both";
type Kiosk = { kiosk_ways: Ways; waits: boolean; link: string | null; qr: string | null };

/** The touch screen where guests order by themselves: on or off, and its secret address. */
export function KioskScreen() {
  const { data, error } = useLive<Kiosk>("kiosk");
  const save = useAct((values: Record<string, string>) => {
    const here = "dine_in" in values, away = "takeaway" in values;
    return call("PUT", "kiosk", { kiosk_ways: here && away ? "both" : here ? "dine_in" : away ? "takeaway" : "" });
  });
  const renew = useAct(() => post("kiosk/new-address"));
  if (!data) return <Loading error={error} />;
  const has = (way: Ways) => data.kiosk_ways === "both" || data.kiosk_ways === way;
  return (
    <>
      <PageHead title={t("Kiosk")} />
      <p className="mb-6 max-w-2xl text-quiet">
        {t("A touch screen in the restaurant where guests order by themselves. They get an order number and pay at the counter. Their orders stand under Guest orders.")}
      </p>
      <Section title={t("What guests can order there")}>
        <Form className="grid max-w-xl gap-4" onSubmit={(values) => save.mutate(values)}>
          <div className="divide-y divide-line">
            <Check name="dine_in" label={t("Eat here")} defaultChecked={has("dine_in")} />
            <Check name="takeaway" label={t("Take away")} defaultChecked={has("takeaway")} />
          </div>
          <p className="text-quiet">
            {t("With both, the kiosk asks first. With neither, it is switched off. {orders}, as you chose for takeaway under Online ordering.", { orders: data.waits ? t("Somebody here accepts each order before the kitchen gets it") : t("Orders go straight to the kitchen") })}
          </p>
          <Problem error={save.error} />
          <Saved label={t("Save")} busy={save.isPending} done={save.isSuccess} />
        </Form>
      </Section>
      {data.link && (
        <Section title={t("Its address")}>
          <div className="flex max-w-3xl flex-wrap items-start gap-6">
            <img src={data.qr!} alt={t("Code with the address of the kiosk")} className="w-48 rounded-lg bg-white p-2" />
            <div className="grid flex-1 basis-80 gap-4">
              <p>
                {t("Open this address once on the touch screen, and let the browser fill the screen:")}
                <a href={data.link} target="_blank" rel="noreferrer" className="block break-all text-accent underline">
                  {data.link}
                </a>
              </p>
              <p className="text-quiet">{t("Keep it secret: whoever has it can send orders to your kitchen. You are warned when 10 or more orders come within 5 minutes. A new address stops the old one at once.")}</p>
              <Problem error={renew.error} />
              <Button className="justify-self-start" disabled={renew.isPending} onClick={() => renew.mutate()}>
                {t("Give it a new address")}
              </Button>
            </div>
          </div>
        </Section>
      )}
    </>
  );
}

