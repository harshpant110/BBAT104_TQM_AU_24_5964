"use client";

import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Menu dish picture, always shown whole: whatever its shape, it is fitted inside the box the
 * caller gives it, never cropped or stretched. Lazy loaded, with a neutral fallback when no
 * image is configured or loading fails.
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
        // eslint-disable-next-line @next/next/no-img-element -- served directly as optimized 400px/1200px WebP from /api/uploads/ with runtime error fallback
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-contain"
        />
      ) : (
        <UtensilsCrossed className={cn("h-6 w-6", iconClassName)} aria-hidden />
      )}
    </div>
  );
}
