import { useEffect, useState } from "react";
import { Button } from "../ui";
import { t } from "../words";
import { choose, LANGUAGES, useLanguage } from "./language";

/** Keeps a screen that stands in the restaurant from going dark, where the browser allows it. */
export function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    const hold = () => {
      if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((got) => (lock = got), () => {});
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      document.removeEventListener("visibilitychange", hold);
      void lock?.release();
    };
  }, []);
}

/** A moment that moves on every second, for everything that ends by itself. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Browsers fill the screen only after a tap. */
export function FillScreen() {
  const [full, setFull] = useState(Boolean(document.fullscreenElement));
  useEffect(() => {
    const look = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", look);
    return () => document.removeEventListener("fullscreenchange", look);
  }, []);
  if (full || !document.fullscreenEnabled) return null;
  return <Button onClick={() => void document.documentElement.requestFullscreen()}>{t("Fill the screen")}</Button>;
}

/** The list of languages. `keep` remembers the choice on this device; a kiosk forgets it with each guest. */
export function LanguageChoice({ keep = true, className = "max-w-32" }: { keep?: boolean; className?: string }) {
  const now = useLanguage();
  return (
    <select aria-label={now === "en" ? "Language" : `${t("Language")}, Language`} value={now} onChange={(event) => void choose(event.target.value, keep)} className={`control w-auto ${className}`}>
      {Object.entries(LANGUAGES).map(([code, name]) => (
        <option key={code} value={code} lang={code}>
          {name}
        </option>
      ))}
    </select>
  );
}
