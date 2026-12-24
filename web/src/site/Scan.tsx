import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "../ui";
import { t } from "../words";
import type { Site } from "./data";
import { plainLink } from "./Home";
import { Page } from "./SiteApp";

/* Browsers on Android and Macs read codes by themselves. Where they cannot, the camera app of the phone does. */
type Detector = { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
const maker = (window as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
const canScan = Boolean(maker && navigator.mediaDevices);

/** What the code on a table leads to, or nothing when it is some other code. */
function tableIn(code: string) {
  try {
    const { pathname, search } = new URL(code);
    return /^\/t\/[\w-]+$/.test(pathname) ? pathname + search : "";
  } catch {
    return "";
  }
}

/** Reads the code on the table with the camera, for whoever is on the website already. */
export function ScanPage({ site }: { site: Site }) {
  const go = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"" | "on" | "refused" | "other">("");
  const on = state === "on" || state === "other";
  useEffect(() => {
    if (!on) return;
    let camera: MediaStream | undefined, timer: number | undefined, isOver = false;
    const detector = new maker!({ formats: ["qr_code"] });
    const look = async () => {
      const codes = await detector.detect(video.current!).catch(() => []);
      if (isOver) return;
      const table = codes.map((code) => tableIn(code.rawValue)).find(Boolean);
      if (table) return void go(table, { replace: true });
      if (codes.length) setState("other");
      timer = window.setTimeout(look, 250);
    };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(
      async (stream) => {
        camera = stream;
        if (isOver) return stream.getTracks().forEach((track) => track.stop());
        video.current!.srcObject = stream;
        await video.current!.play().catch(() => {});
        void look();
      },
      () => !isOver && setState("refused"),
    );
    return () => {
      isOver = true;
      clearTimeout(timer);
      camera?.getTracks().forEach((track) => track.stop());
    };
  }, [on, go]);
  return (
    <Page title={t("Order at your table")}>
      <div className="grid justify-items-start gap-5">
        <p className="text-lg">
          {!site.table_ordering ? t("Please order with your waiter.") : canScan && state !== "refused" ? t("Hold your phone over the code on your table.") : t("Open the camera of your phone and hold it over the code on your table. It opens the right page by itself.")}
        </p>
        {state === "refused" && <p role="alert">{t("The browser does not let this page use the camera.")}</p>}
        {on && <video ref={video} muted playsInline className="aspect-square w-full max-w-sm rounded-lg border border-line bg-black object-cover" />}
        {state === "other" && <p role="alert">{t("This is not the code of a table here.")}</p>}
        {site.table_ordering && canScan && !on && (
          <Button kind="main" className="min-h-12 px-6 text-lg" onClick={() => setState("on")}>
            {t("Open the camera")}
          </Button>
        )}
        <Link to="/menu" className={plainLink}>
          {t("See the menu")}
        </Link>
      </div>
    </Page>
  );
}
