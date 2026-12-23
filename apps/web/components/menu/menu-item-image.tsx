"use client";

import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Menu dish picture, always shown whole inside a consistent square box:
 * every curated menu asset is normalized to exact 1:1 WebP (800px / 400px thumb)
 * so it fills the frame edge-to-edge without cropping or distortion, while any
 * future arbitrary-aspect upload stays safely uncropped.
 * Some photos carry a hairline white edge; on a dark page that hair is trimmed.
 */
export function MenuItemImage({
  src,
  alt,
  className,
  iconClassName,
}: {
  src?: string | null;
  alt: string;
  className?: string;
  iconClassName?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = !!src && failedSrc !== src;
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden bg-muted/60 text-muted-foreground/60",
        className,
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element -- served directly as normalized 1:1 400px/800px WebP from /api/uploads/ with runtime error fallback
        <img
          src={src}
          alt={alt}
          width={400}
          height={400}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-contain dark:scale-[1.015]"
        />
      ) : (
        <UtensilsCrossed className={cn("h-6 w-6", iconClassName)} aria-hidden />
      )}
    </div>
  );
}
