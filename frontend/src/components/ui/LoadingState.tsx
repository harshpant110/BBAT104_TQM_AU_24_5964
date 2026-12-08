import { LoaderCircle } from 'lucide-react'

interface LoadingStateProps {
  message?: string
}

export default function LoadingState({
  message = 'Loading data...',
}: LoadingStateProps) {
  return (
    <div
      role="status"
      className="flex min-h-40 flex-col items-center justify-center gap-3 text-slate-400"
    >
      <LoaderCircle className="h-7 w-7 animate-spin text-orange-400" />
      <span className="text-sm">{message}</span>
    </div>
  )
}
