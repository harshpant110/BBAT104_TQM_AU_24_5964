import { useLocation } from 'react-router-dom'

const descriptions: Record<string, string> = {
  orders: 'Create orders and follow their status through service.',
  kitchen: 'Review incoming items and update kitchen preparation status.',
  tables: 'Manage dining tables and active table sessions.',
  reservations: 'Review and manage customer reservation requests.',
  billing: 'Review bills and record customer payments.',
  team: 'Manage staff accounts, roles and access permissions.',
}

export default function ModulePage() {
  const { pathname } = useLocation()
  const key = pathname.split('/')[1] || ''
  const title = key.charAt(0).toUpperCase() + key.slice(1)

  return (
    <section>
      <p className="text-sm font-medium text-orange-400">WORKSPACE MODULE</p>
      <h1 className="mt-2 text-3xl font-semibold text-white">{title}</h1>
      <p className="mt-2 text-slate-400">
        {descriptions[key] || 'Restaurant operations.'}
      </p>
      <div className="mt-8 rounded-2xl border border-dashed border-slate-700 bg-slate-900/60 p-8">
        <h2 className="font-semibold text-white">Module interface pending</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
          This module will be implemented against its actual backend request
          and response schemas, with server-side permissions enforced on
          every protected operation.
        </p>
      </div>
    </section>
  )
}
