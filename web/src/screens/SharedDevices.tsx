import { call } from "../api";
import { useAct, useLive } from "../live";
import { Button, Card, Field, Form, Loading, Mark, when } from "../ui";
import { t } from "../words";

type Device = { id: number; name: string; by: string; at: string; used_at: string | null; is_this: boolean };

/** Tablets and tills that several people use. Only on them people sign in with a PIN. */
export function SharedDevices() {
  const { data, error } = useLive<{ devices: Device[] }>("shared-devices");
  const change = useAct((run: () => Promise<unknown>) => run());
  return (
    <Card className="px-6!">
      <div>
        <h2 className="text-[18px] font-medium">{t("Shared devices")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "On a shared device people tap their name and type their PIN. Everyone chooses their PIN under their own name in the menu. The Owner, and people with a code app, always use their password.",
          )}
        </p>
      </div>
      {!data ? (
        <Loading error={error} />
      ) : (
        <>
          <ul className="divide-y divide-border empty:hidden">
            {data.devices.map((device) => (
              <li key={device.id} className="flex items-center justify-between gap-4 py-2 text-sm">
                <span>
                  <span className="font-medium">{device.name}</span> {device.is_this && <Mark tone="good">{t("This device")}</Mark>}
                  <span className="block text-xs text-muted-foreground">
                    {t("Since {at}, by {by}. {not}", {
                      at: when(device.at),
                      by: device.by,
                      not: device.used_at ? t("Last used {used_at}.", { used_at: when(device.used_at) }) : t("Not used yet."),
                    })}
                  </span>
                </span>
                <Button
                  size="small"
                  disabled={change.isPending}
                  onClick={() => change.mutate(() => call("POST", `shared-devices/${device.id}/stop`))}
                  aria-label={t("Stop sharing {name}", { name: device.name })}
                >
                  {t("Stop")}
                </Button>
              </li>
            ))}
          </ul>
          {!data.devices.some((device) => device.is_this) && (
            <Form className="flex flex-col gap-3" onSubmit={(values) => change.mutate(() => call("POST", "shared-devices", values))}>
              <Field
                label={t("Name for this device")}
                name="name"
                maxLength={60}
                autoComplete="off"
                error={change.error}
                hint={t("Such as Tablet at the bar. It is only for the device you are using now.")}
              />
              <Button type="submit" size="small" kind="main" className="self-start" disabled={change.isPending}>
                {t("Share this device")}
              </Button>
            </Form>
          )}
        </>
      )}
    </Card>
  );
}
