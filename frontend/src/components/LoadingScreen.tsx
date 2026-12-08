export default function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
      <div className="flex items-center gap-3">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-600 border-t-orange-400" />
        <span className="text-sm">Loading workspace...</span>
      </div>
    </div>
  )
}
