"use client";

import { Tiro_Devanagari_Hindi } from "next/font/google";
import { useEffect } from "react";
import { cn } from "@/lib/utils";

// The display face covers Latin and Devanagari, so the headings keep one voice in English, Hindi and Marathi.
const display = Tiro_Devanagari_Hindi({ variable: "--font-site", weight: "400", subsets: ["latin"] });

/** The restaurant's own colours for everything inside, and for dialogs and menus, which are drawn at the end of the body. */
export function SiteTheme({ className, children }: { className?: string; children: React.ReactNode }) {
  useEffect(() => {
    const names = ["site", display.variable];
    document.body.classList.add(...names);
    return () => document.body.classList.remove(...names);
  }, []);
  return <div className={cn("site min-h-dvh bg-background text-foreground", display.variable, className)}>{children}</div>;
}
