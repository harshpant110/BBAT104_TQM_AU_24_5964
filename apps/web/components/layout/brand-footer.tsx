"use client";

import { useI18n } from "@/lib/i18n/context";

// RestroFlow credit line. RestroFlow is built on OrderRestro by Raktim Ranjit
// (AGPL-3.0); the licence notice stays visible. The upstream author's
// "Contact support" link was removed: this installation is supported by the
// restaurant's own administrator, not by the upstream project.
export function BrandFooter({ collapsed = false }: { collapsed?: boolean }) {
  const { t } = useI18n();
  if (collapsed) {
    return (
      <div className="border-t border-sidebar-border px-1 py-3 text-center text-[10px] font-medium leading-tight text-sidebar-foreground/70">
        RestroFlow
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5 border-t border-sidebar-border px-4 py-3 text-xs leading-tight text-sidebar-foreground/70">
      <span className="font-semibold text-sidebar-foreground/90">RestroFlow</span>
      <a
        href="https://github.com/Raktim94/orderrestro"
        target="_blank"
        rel="noopener noreferrer"
        className="hover:text-sidebar-foreground hover:underline"
      >
        {t("Based on OrderRestro by Raktim Ranjit (AGPL-3.0)")}
      </a>
    </div>
  );
}
