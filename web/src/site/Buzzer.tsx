import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { ring } from "../sound";
import { Button } from "../ui";
import { t } from "../words";
import { FillScreen, useAwake, useNow } from "./device";

type Told = { table: string; ring: boolean; call: number; ask_again: number };

/** Talks like the small devices do: only with the code of this buzzer. */
async function tell(code: string, path: "ask" | "pressed"): Promise<Told> {
  const response = await fetch(`/api/buzzer/${path}`, { method: "POST", headers: { "X-Buzzer": code } });
  const said = await response.json();
  if (!response.ok) throw new Error(said.message);
  return said;
}

/** An old phone or a tablet on the table that rings when the food can be picked up. */
export function BuzzerPage() {
  const { code = "" } = useParams();
  const { data, error, dataUpdatedAt, refetch } = useQuery<Told>({
    queryKey: ["buzzer", code],
    queryFn: () => tell(code, "ask"),
    refetchInterval: 3000,
    refetchIntervalInBackground: true,
    retry: false,
  });
  const [begun, setBegun] = useState(false);
  const [pressed, setPressed] = useState(0);
  const isLost = useNow() - dataUpdatedAt > 30_000;
  const rings = Boolean(data?.ring) && pressed !== data?.call && !isLost;
  useAwake();
  useEffect(() => {
    if (!rings) return;
    const sound = () => {
      ring(true);
      navigator.vibrate?.([500, 200, 500]);
    };
    sound();
    const timer = setInterval(sound, 2500);
    return () => clearInterval(timer);
  }, [rings, data?.call]);
  const press = () => {
    setPressed(data!.call); // silent at once, also when the connection is slow
    void tell(code, "pressed").then(
      () => refetch(),
      () => setPressed(0),
    );
  };
  if (rings) {
    return (
      <main className="grid min-h-dvh place-content-center justify-items-center gap-8 bg-primary p-8 text-center text-primary-foreground">
        <h1 className="!text-6xl">{t("Your food is ready")}</h1>
        <p className="text-3xl">{t("Please pick it up at the counter.")}</p>
        <Button className="!border-primary-foreground !px-12 !py-7 !text-3xl hover:!bg-transparent" onClick={press}>
          {t("We are coming")}
        </Button>
      </main>
    );
  }
  return (
    <main className="grid min-h-dvh place-content-center justify-items-center gap-6 p-8 text-center">
      <h1 className="!text-6xl">{data ? t("Table {name}", { name: data.table }) : t("One moment, please.")}</h1>
      {error && (isLost || !data) ? (
        <p role="alert" className="text-2xl text-destructive">
          {data ? t("No connection. Please ask our staff about your food.") : error.message}
        </p>
      ) : (
        <p className="text-2xl text-muted-foreground">{t("This rings when your food is ready.")}</p>
      )}
      {data && !begun && (
        <Button kind="main" className="!px-8 !py-4 !text-xl" onClick={() => setBegun(true)}>
          {t("Tap once, so it can ring")}
        </Button>
      )}
      <div className="absolute end-4 bottom-4">
        <FillScreen />
      </div>
    </main>
  );
}
