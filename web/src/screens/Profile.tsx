import { FileCheck2, ImagePlus, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { amend, api, call, type Restaurant } from "../api";
import { useAct, useLive } from "../live";
import { keepSignedIn } from "../session";
import { say, sayWhy } from "../toast";
import { Button, Card, Choice, Field, Form, Loading, paise, Skeleton } from "../ui";
import { said, t } from "../words";
import { Box, useSettings } from "./Settings";

const LONGEST_NAME = 40;
const wide = "h-10! rounded-md! bg-background! px-3!";
const Two = () => (
  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
    <Skeleton className="h-72" />
    <Skeleton className="h-72" />
  </div>
);

/** Settings, first page: the restaurant itself, and how its prices and bills work. */
export function ProfileScreen() {
  const { data, error } = useLive<Restaurant>("restaurant");
  if (error) return <Loading error={error} />;
  return data ? (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <About data={data} />
      <Branch data={data} />
    </div>
  ) : (
    <Two />
  );
}

function About({ data }: { data: Restaurant }) {
  const { save, busy, refused } = useSettings<Restaurant>("restaurant");
  const [name, setName] = useState(data.name);
  return (
    <Box title={t("Restaurant")}>
      <Form className="flex flex-col gap-4" onSubmit={({ legal_name }) => save({ name, legal_name })}>
        <Logo />
        <div className="flex flex-col gap-2">
          <Field label={t("Name")} name="name" value={name} maxLength={LONGEST_NAME} onChange={(event) => setName(event.target.value)} error={refused} />
          <p className="text-right text-xs text-muted-foreground">
            {name.length}/{LONGEST_NAME}
          </p>
        </div>
        <Field label={t("Legal name")} name="legal_name" defaultValue={data.legal_name} error={refused} />
        <div className="grid grid-cols-2 gap-4">
          <Choice label={t("Currency")} name="currency" className={`control ${wide}`}>
            <option>{t("INR — Indian Rupee")}</option>
          </Choice>
          <Field label={t("Timezone")} name="timezone" value="Asia/Kolkata" readOnly />
        </div>
        <Button type="submit" kind="main" className="self-start" disabled={busy}>
          {busy ? t("Saving…") : t("Save")}
        </Button>
      </Form>
    </Box>
  );
}

function Logo() {
  const { data } = useLive<{ photos: { id: number; place: string; url: string }[] }>("site-photos");
  const chooser = useRef<HTMLInputElement>(null);
  const add = useAct((file: File) => call("POST", "site-photos/add/logo", file), keepSignedIn);
  const remove = useAct((id: number) => call("DELETE", `site-photos/${id}`), keepSignedIn);
  const logo = data?.photos.find((photo) => photo.place === "logo");
  return (
    <div className="flex flex-col gap-2">
      <span className="leading-none font-medium">{t("Logo")}</span>
      <div className="flex items-center gap-4">
        <input
          ref={chooser}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          aria-label={t("Logo")}
          onChange={({ target }) => {
            if (target.files?.[0]) add.mutate(target.files[0], { onError: sayWhy });
            target.value = "";
          }}
        />
        {logo ? (
          <span className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-border bg-secondary">
            <img src={logo.url} alt="" className="size-full object-contain" />
            <button
              type="button"
              aria-label={t("Remove logo")}
              className="absolute top-0.5 right-0.5 flex size-5 items-center justify-center rounded-full bg-background/80"
              onClick={() => remove.mutate(logo.id, { onError: sayWhy })}
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ) : (
          <button
            type="button"
            disabled={add.isPending}
            className="flex size-16 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-[10px] text-muted-foreground hover:border-primary hover:text-primary"
            onClick={() => chooser.current?.click()}
          >
            <ImagePlus aria-hidden className="size-4" />
            {add.isPending ? t("Uploading…") : t("Upload")}
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          {t(
            "Shows in the app sidebar and login screen instead of the RestroFlow mark. Square, at least 256×256px, PNG with a transparent background works best.",
          )}
        </p>
      </div>
    </div>
  );
}

type Charge = { service_charge_percent: string; service_charge_amount: number };
type Prices = { rules: { prices_with_gst: boolean } };

function Branch({ data }: { data: Restaurant }) {
  const charge = useLive<Charge>("service-settings").data;
  const prices = useLive<Prices>("money-rules").data;
  const save = useAct(
    async (values: Record<string, string>) => {
      await amend("restaurant", { branch_name: values.branch_name, address: values.address, phone: values.phone, email: values.email, gstin: values.gstin });
      if ((values.prices === "with") !== prices!.rules.prices_with_gst) await amend("money-rules", { prices_with_gst: values.prices === "with" });
      await amend("service-settings", {
        service_charge_percent: values.service_charge_percent || 0,
        service_charge_amount: paise(values.service_charge_amount || "0"),
      });
    },
    () => say(t("Branch details saved")),
  );
  const { error, isPending } = save;
  if (!charge || !prices) return <Skeleton className="h-72" />;
  return (
    <Box title={t("This branch")}>
      <Form className="flex flex-col gap-4" onSubmit={(values) => save.mutate(values, { onError: sayWhy })}>
        <Field label={t("Branch name")} name="branch_name" defaultValue={data.branch_name} maxLength={80} error={error} />
        <Field label={t("Address")} name="address" defaultValue={data.address} maxLength={300} error={error} />
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Phone")} name="phone" type="tel" defaultValue={data.phone} error={error} />
          <Field label={t("Email")} name="email" type="email" defaultValue={data.email} error={error} />
        </div>
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="font-medium">{t("Tax")}</h3>
          <p className="text-xs text-muted-foreground">{t("Picks how menu prices and receipts handle tax for this branch.")}</p>
        </div>
        <div className="grid grid-cols-2 items-start gap-4">
          <Choice label={t("Region / regime")} name="regime" className="control w-fit!">
            <option>{t("India — GST")}</option>
          </Choice>
          <Choice
            label={t("Menu prices are")}
            name="prices"
            defaultValue={prices.rules.prices_with_gst ? "with" : "without"}
            className="control w-fit! max-w-full"
          >
            <option value="with">{t("Tax-inclusive")}</option>
            <option value="without">{t("Tax-exclusive (tax added at checkout)")}</option>
          </Choice>
        </div>
        <p className="text-xs text-muted-foreground">{t("5% / 12% / 18% (typical restaurant slabs) — set the exact rate per menu item under Menu.")}</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t("Country code")} name="country" value="IN" readOnly />
          <Field label={t("GSTIN")} name="gstin" defaultValue={data.gstin} maxLength={15} autoCapitalize="characters" error={error} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t("Service charge (%)")}
            name="service_charge_percent"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step={0.5}
            defaultValue={Number(charge.service_charge_percent)}
            error={error}
          />
          <Field
            label={t("Service charge (flat)")}
            name="service_charge_amount"
            type="number"
            inputMode="decimal"
            min={0}
            step={1}
            defaultValue={charge.service_charge_amount / 100}
            error={error}
          />
        </div>
        <p className="text-xs text-muted-foreground">{t("Added to every bill after discounts and not taxed. Leave both at 0 for no service charge.")}</p>
        <Button type="submit" kind="main" className="self-start" disabled={isPending}>
          {isPending ? t("Saving…") : t("Save branch")}
        </Button>
      </Form>
    </Box>
  );
}

/* ---------------------------------------------------------------- finance: tax and GST */

export function TaxScreen() {
  const { data, error } = useLive<Restaurant>("restaurant");
  if (error) return <Loading error={error} />;
  if (!data) return <Skeleton className="h-96" />;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
      <Gst data={data} />
      <div className="flex flex-col gap-6">
        <NewBills data={data} />
        <Certificate />
        <Card className="gap-2! px-6!">
          <h2 className="text-base font-medium">{t("Good to know")}</h2>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground">
            <li>
              {t("Restaurant service is usually an intra-state supply (CGST + SGST). Add a buyer’s GSTIN on a bill when a business asks for a tax invoice.")}
            </li>
            <li>{t("Rates and exemptions change. Confirm the rate for each item with your chartered accountant before relying on these bills.")}</li>
            <li>{t("GST returns are filed on the GST portal. Use the GST reports under Reports as working papers.")}</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}

function NewBills({ data }: { data: Restaurant }) {
  const prices = useLive<Prices>("money-rules").data;
  return (
    <Card className="gap-2! px-6!">
      <h2 className="text-base font-medium">{t("What happens on new bills")}</h2>
      <p className="text-muted-foreground">
        {data.gst_status === "regular"
          ? t("New bills are tax invoices: GST is charged at each item’s rate and shown as CGST and SGST (or IGST for another state).")
          : data.gst_status === "composition"
            ? t("New bills are bills of supply: under the composition scheme no GST is collected from guests.")
            : t("No GST is charged on new bills. Prices are charged as they are on the menu.")}
      </p>
      {prices && (
        <p className="text-xs text-muted-foreground">
          {prices.rules.prices_with_gst
            ? t("Menu prices include GST; tax is backed out of the price.")
            : t("Menu prices exclude GST; tax is added at checkout.")}
        </p>
      )}
    </Card>
  );
}

function Gst({ data }: { data: Restaurant }) {
  const { save, busy, refused } = useSettings<Restaurant>("restaurant", t("GST settings saved"));
  const [is, setIs] = useState(data.gst_status);
  const [gstin, setGstin] = useState(data.gstin);
  const [state, setState] = useState(data.supply_state || data.gstin.slice(0, 2));
  const registered = is !== "none";
  const apart = registered && gstin.length === 15 && state !== "" && gstin.slice(0, 2) !== state;
  const row = "grid grid-cols-1 items-start gap-4 sm:grid-cols-2";
  return (
    <Box
      title={t("GST business profile")}
      about={t(
        "Enter the details exactly as on your GST registration certificate. RestroFlow only records them for bills and reports: it does not register your business or file returns.",
      )}
      className="gap-5!"
    >
      <Form
        className="flex flex-col gap-4"
        onSubmit={({ legal_name, trade_name, address, hsn, gst_since, gst_rate, invoice_prefix, invoice_footer }) =>
          save({
            gst_status: is,
            supply_state: state,
            legal_name,
            trade_name,
            address,
            hsn,
            gst_rate,
            invoice_prefix,
            invoice_footer,
            ...(registered && { gstin, gst_since: gst_since || null }),
          })
        }
      >
        <div className={row}>
          <Choice
            label={t("GST registration status")}
            name="is_registered"
            className="control w-fit!"
            value={registered ? "yes" : "no"}
            onChange={(event) => setIs(event.target.value === "yes" ? "regular" : "none")}
          >
            <option value="no">{t("Unregistered")}</option>
            <option value="yes">{t("Registered")}</option>
          </Choice>
          {registered && (
            <Choice
              label={t("Registration type")}
              name="gst_status"
              className="control w-fit!"
              value={is}
              onChange={(event) => setIs(event.target.value as typeof is)}
            >
              <option value="regular">{t("Regular (tax invoice)")}</option>
              <option value="composition">{t("Composition scheme (bill of supply)")}</option>
            </Choice>
          )}
        </div>
        {registered && (
          <div className={row}>
            <div className="flex flex-col gap-2">
              <Field
                label={t("GSTIN")}
                name="gstin"
                value={gstin}
                maxLength={15}
                onChange={(event) => setGstin(event.target.value.toUpperCase())}
                error={refused}
              />
              {apart && <p className="text-xs text-destructive">{t("The GSTIN’s first two digits must match the state of registration")}</p>}
            </div>
            <Field label={t("GST effective date")} name="gst_since" type="date" defaultValue={data.gst_since ?? ""} error={refused} />
          </div>
        )}
        <div className={row}>
          <Field label={t("Legal business name")} name="legal_name" defaultValue={data.legal_name} error={refused} />
          <Field label={t("Trade name")} name="trade_name" defaultValue={data.trade_name} error={refused} />
        </div>
        <Field label={t("Business address")} name="address" defaultValue={data.address} maxLength={300} error={refused} />
        <div className={row}>
          <Choice
            label={t("State of registration")}
            name="supply_state"
            className="control w-fit! max-w-full"
            value={state}
            onChange={(event) => setState(event.target.value)}
            error={refused}
          >
            <option value="">{t("Choose a state")}</option>
            {Object.entries(data.states)
              .toSorted(([a], [b]) => a.localeCompare(b))
              .map(([code, name]) => (
                <option key={code} value={code}>
                  {code} · {said(name)}
                </option>
              ))}
          </Choice>
          <Field
            label={t("Default SAC for restaurant service")}
            name="hsn"
            inputMode="numeric"
            defaultValue={data.hsn}
            maxLength={8}
            error={refused}
            hint={t("Used as a suggestion for new menu items. Set each item’s HSN/SAC, rate and treatment under Menu.")}
          />
        </div>
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">{t("More details")}</summary>
          <div className="mt-3 flex flex-col gap-4">
            <div className={row}>
              <Field
                label={t("GST rate of items without their own (%)")}
                name="gst_rate"
                inputMode="decimal"
                defaultValue={Number(data.gst_rate)}
                error={refused}
              />
              <Field
                label={t("Letters before bill numbers")}
                name="invoice_prefix"
                defaultValue={data.invoice_prefix}
                maxLength={3}
                autoCapitalize="characters"
                error={refused}
                hint={t("For example RF gives RF-26-27/00001.")}
              />
            </div>
            <Field
              label={t("Last line on bills")}
              name="invoice_footer"
              defaultValue={data.invoice_footer}
              maxLength={300}
              error={refused}
              hint={t("For example: Thank you, visit again.")}
            />
          </div>
        </details>
        <Button type="submit" kind="main" className="self-end" disabled={busy || apart}>
          {busy ? t("Saving…") : t("Save GST settings")}
        </Button>
      </Form>
    </Box>
  );
}

function Certificate() {
  const { data } = useLive<{ file: { name: string } | null }>("gst-certificate");
  const chooser = useRef<HTMLInputElement>(null);
  const upload = useAct(
    (file: File) => call("POST", `gst-certificate?name=${encodeURIComponent(file.name)}`, file),
    () => say(t("Certificate uploaded")),
  );
  return (
    <Card className="px-6!">
      <h2 className="text-base font-medium">{t("Registration certificate")}</h2>
      {data?.file ? (
        <a
          href={`${api}gst-certificate/file`}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 text-primary underline-offset-4 hover:underline"
        >
          <FileCheck2 aria-hidden className="size-4" /> {data.file.name}
        </a>
      ) : (
        <p className="text-muted-foreground">{t("No certificate uploaded.")}</p>
      )}
      <input
        ref={chooser}
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        className="hidden"
        aria-label={t("Registration certificate")}
        onChange={({ target }) => {
          if (target.files?.[0]) upload.mutate(target.files[0], { onError: sayWhy });
          target.value = "";
        }}
      />
      <Button disabled={upload.isPending} onClick={() => chooser.current?.click()}>
        <Upload aria-hidden className="size-4" /> {data?.file ? t("Replace certificate") : t("Upload certificate")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("PDF, PNG or JPEG, up to 5 MB. Visible only to people who manage settings.")}</p>
    </Card>
  );
}
