"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n/context";
import { tablePagePath } from "@/lib/scan";

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type DetectorClass = new (options: { formats: string[] }) => Detector;
const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/** Whether this browser can read a QR code itself. Elsewhere (iPhone) the phone's own camera app opens the code. */
export const canScanHere = () => typeof window !== "undefined" && !!detectorClass() && !!navigator.mediaDevices?.getUserMedia;

/** Reads the code on the table and opens that table's page. The page itself, not this scan, decides who may order. */
export function TableScanner({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="text-base sm:max-w-md">
        <DialogTitle className="font-display text-2xl text-primary">{t("Scan the code on your table")}</DialogTitle>
        <DialogDescription className="text-base">{t("Hold the QR code inside the picture.")}</DialogDescription>
        {open && <Camera />}
      </DialogContent>
    </Dialog>
  );
}

function Camera() {
  const { t } = useI18n();
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<"camera" | "other-code" | null>(null);

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    const look = async (detector: Detector) => {
      if (done) return;
      const codes = await detector.detect(video.current!).catch(() => []);
      for (const code of codes) {
        const path = tablePagePath(code.rawValue);
        if (path && !done) {
          done = true;
          router.push(path);
          return;
        }
        setProblem("other-code");
      }
      timer = setTimeout(() => void look(detector), 250);
    };
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (done) return stream.getTracks().forEach((track) => track.stop());
        video.current!.srcObject = stream;
        await video.current!.play();
        await look(new (detectorClass()!)({ formats: ["qr_code"] }));
      } catch {
        if (!done) setProblem("camera");
      }
    })();
    return () => {
      done = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [router]);

  return (
    <>
      {problem !== "camera" && <video ref={video} muted playsInline className="aspect-square w-full rounded-md bg-wine object-cover" />}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem === "camera"
            ? t("We could not use the camera. Open your phone's camera app and point it at the code instead.")
            : t("That is not a table code of this restaurant.")}
        </p>
      )}
    </>
  );
}
