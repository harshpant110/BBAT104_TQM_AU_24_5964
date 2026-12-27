import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Dialog } from "../ui";
import { t } from "../words";

/* Browsers on Android and Macs read codes by themselves. Where they cannot, the camera app of the phone does. */
type Detector = { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
const maker = (window as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
export const canScan = Boolean(maker && navigator.mediaDevices);

/** The page of a table on this website, or nothing when it is some other code. The address in the code itself is never opened. */
function tableIn(code: string) {
  try {
    const { pathname, search } = new URL(code);
    return /^\/(t|order)\/[\w-]+$/.test(pathname) ? pathname + search : "";
  } catch {
    return "";
  }
}

/** Reads the code on the table with the camera, for whoever is on the website already. */
export function Scanner({ onClose }: { onClose: () => void }) {
  const go = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<"" | "refused" | "other">("");
  useEffect(() => {
    let camera: MediaStream | undefined,
      timer: number | undefined,
      isOver = false;
    const stop = () => camera?.getTracks().forEach((track) => track.stop());
    const detector = new maker!({ formats: ["qr_code"] });
    const look = async () => {
      const codes = await detector.detect(video.current!).catch(() => []);
      if (isOver) return;
      const table = codes.map((code) => tableIn(code.rawValue)).find(Boolean);
      if (table) return void go(table);
      if (codes.length) setProblem("other");
      timer = window.setTimeout(look, 250);
    };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(
      async (stream) => {
        camera = stream;
        if (isOver) return stop();
        video.current!.srcObject = stream;
        await video.current!.play().catch(() => {});
        void look();
      },
      () => !isOver && setProblem("refused"),
    );
    return () => {
      isOver = true;
      clearTimeout(timer);
      stop();
    };
  }, [go]);
  return (
    <Dialog
      title={<span className="font-display text-2xl font-normal text-primary">{t("Scan the code on your table")}</span>}
      about={t("Hold the QR code inside the picture.")}
      onClose={onClose}
    >
      <div className="grid gap-4 text-base">
        {problem !== "refused" && <video ref={video} muted playsInline className="aspect-square w-full rounded-md bg-wine object-cover" />}
        {problem && (
          <p role="alert" className="text-destructive">
            {problem === "other"
              ? t("That is not a table code of this restaurant.")
              : t("We could not use the camera. Open your phone's camera app and point it at the code instead.")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
