import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'

interface EmptyStateProps {
  title: string
  description?: string
  action?: ReactNode
}

export default function EmptyState({
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <div className="flex min-h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 px-5 py-10 text-center">
      <Inbox className="mb-3 h-9 w-9 text-slate-500" />
      <h3 className="font-medium text-slate-200">{title}</h3>

      {description && (
        <p className="mt-1 max-w-md text-sm text-slate-400">
          {description}
        </p>
      )}

      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
