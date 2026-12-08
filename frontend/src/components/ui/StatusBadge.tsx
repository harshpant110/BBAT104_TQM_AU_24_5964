import type { ReactNode } from 'react'

type StatusBadgeProps = {
  status: string
  children?: ReactNode
}

const statusStyles: Record<string, string> = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  AVAILABLE: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  READY: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  PAID: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  CONFIRMED: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20',
  PENDING: 'bg-amber-500/10 text-amber-300 ring-amber-500/20',
  QUEUED: 'bg-amber-500/10 text-amber-300 ring-amber-500/20',
  PARTIALLY_PAID: 'bg-amber-500/10 text-amber-300 ring-amber-500/20',
  PREPARING: 'bg-sky-500/10 text-sky-300 ring-sky-500/20',
  IN_PROGRESS: 'bg-sky-500/10 text-sky-300 ring-sky-500/20',
  SERVED: 'bg-blue-500/10 text-blue-300 ring-blue-500/20',
  UNPAID: 'bg-orange-500/10 text-orange-300 ring-orange-500/20',
  CANCELLED: 'bg-red-500/10 text-red-300 ring-red-500/20',
  NO_SHOW: 'bg-red-500/10 text-red-300 ring-red-500/20',
  INACTIVE: 'bg-slate-500/10 text-slate-300 ring-slate-500/20',
  FAILED: 'bg-red-500/10 text-red-300 ring-red-500/20',
}

export default function StatusBadge({
  status,
  children,
}: StatusBadgeProps) {
  const normalized = status.toUpperCase()
  const style =
    statusStyles[normalized] ??
    'bg-slate-500/10 text-slate-300 ring-slate-500/20'

  const label = children ?? status.replaceAll('_', ' ')

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${style}`}
    >
      {label}
    </span>
  )
}
