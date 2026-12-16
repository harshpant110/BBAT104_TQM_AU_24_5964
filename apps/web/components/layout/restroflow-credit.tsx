// RestroFlow is built on OrderRestro (AGPL-3.0). The licence asks that the
// work keeps "appropriate legal notices", so this small credit stays on the
// public website and in the app.
export function RestroFlowCredit({ className }: { className?: string }) {
  return (
    <span className={className ?? "text-xs text-stone-400"}>
      Powered by RestroFlow · based on{" "}
      <a href="https://github.com/Raktim94/orderrestro" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
        OrderRestro
      </a>{" "}
      (AGPL-3.0)
    </span>
  );
}
