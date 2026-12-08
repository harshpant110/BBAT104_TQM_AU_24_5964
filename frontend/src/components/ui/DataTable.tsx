import type { ReactNode } from 'react'
import EmptyState from './EmptyState'

export interface DataTableColumn<T> {
  key: string
  header: string
  render: (row: T) => ReactNode
  className?: string
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[]
  data: T[]
  getRowKey: (row: T) => string
  emptyTitle?: string
  emptyDescription?: string
}

export default function DataTable<T>({
  columns,
  data,
  getRowKey,
  emptyTitle = 'No records found',
  emptyDescription = 'There are currently no records to display.',
}: DataTableProps<T>) {
  if (data.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
      />
    )
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-800">
      <table className="w-full min-w-max text-left text-sm">
        <thead className="bg-slate-900/80 text-xs uppercase tracking-wider text-slate-400">
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={`px-5 py-4 font-medium ${column.className ?? ''}`}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>

        <tbody className="divide-y divide-slate-800">
          {data.map((row) => (
            <tr
              key={getRowKey(row)}
              className="transition-colors hover:bg-slate-800/40"
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`px-5 py-4 text-slate-300 ${column.className ?? ''}`}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
