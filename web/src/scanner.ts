import { useEffect, useRef } from "react";

const FAST = 60; // milliseconds between two letters: nobody types like this

/** A barcode scanner is a keyboard that types very fast and then presses Enter, wherever the cursor is.
 *  `onScan` says whether it knew the code. Then the letters disappear again from the field they fell into. */
export function useScanner(onScan: (text: string) => boolean) {
  const latest = useRef(onScan);
  useEffect(() => {
    latest.current = onScan;
  });
  useEffect(() => {
    let typed = "",
      last = 0,
      before = "";
    const listen = (event: KeyboardEvent) => {
      const field = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ? event.target : null;
      if (event.timeStamp - last > FAST) {
        typed = "";
        before = field?.value ?? "";
      }
      last = event.timeStamp;
      if (event.key.length === 1) typed += event.key;
      if (event.key !== "Enter" || typed.length < 4 || !latest.current(typed)) return;
      event.preventDefault();
      event.stopPropagation();
      if (field) {
        // React only hears of a new value that was set the way the browser sets it.
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, before);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      typed = "";
    };
    addEventListener("keydown", listen, true);
    return () => removeEventListener("keydown", listen, true);
  }, []);
}
