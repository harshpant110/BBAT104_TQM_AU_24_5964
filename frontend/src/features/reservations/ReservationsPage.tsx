import { useState } from 'react'
import { Plus, RefreshCw, X } from 'lucide-react'
import { useAuth } from '../auth/useAuth'
import { getApiErrorMessage } from '../../lib/api-error'
import {
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from '../../components/ui'
import {
  useCreateReservation,
  useReservations,
  useUpdateReservation,
} from './useReservations'
import type {
  ReservationStatus,
} from './types'

const statuses: ReservationStatus[] = [
  'PENDING',
  'CONFIRMED',
  'CANCELLED',
  'COMPLETED',
  'NO_SHOW',
]

const localDateTime = (value: string) => {
  const date = new Date(value)
  const offset = date.getTimezoneOffset()
  return new Date(date.getTime() - offset * 60000)
    .toISOString()
    .slice(0, 16)
}

export default function ReservationsPage() {
  const { user } = useAuth()
  const canManage = user?.permissions.includes('reservations.manage') ?? false

  const [statusFilter, setStatusFilter] = useState('')
  const reservationsQuery = useReservations(
    statusFilter ? { status: statusFilter } : {},
  )
  const createReservation = useCreateReservation()
  const updateReservation = useUpdateReservation()

  const [showForm, setShowForm] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [startTime, setStartTime] = useState('')
  const [partySize, setPartySize] = useState('2')
  const [duration, setDuration] = useState('90')
  const [notes, setNotes] = useState('')

  const reservations = reservationsQuery.data ?? []

  const submitReservation = async () => {
    if (!customerName.trim() || !phone.trim() || !startTime) return

    await createReservation.mutateAsync({
      customer_name: customerName.trim(),
      phone: phone.trim(),
      email: email.trim() || null,
      start_time: new Date(startTime).toISOString(),
      party_size: Number(partySize),
      duration_minutes: Number(duration),
      notes: notes.trim() || null,
    })

    setCustomerName('')
    setPhone('')
    setEmail('')
    setStartTime('')
    setPartySize('2')
    setDuration('90')
    setNotes('')
    setShowForm(false)
  }

  const changeStatus = async (
    reservationId: string,
    status: ReservationStatus,
  ) => {
    await updateReservation.mutateAsync({
      reservationId,
      payload: { status },
    })
  }

  if (reservationsQuery.isLoading) return <LoadingState />
  if (reservationsQuery.isError) {
    return (
      <ErrorState
        message={getApiErrorMessage(reservationsQuery.error)}
        onRetry={() => void reservationsQuery.refetch()}
      />
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reservations"
        description="Manage guest bookings and reservation status."
        actions={
          <div className="flex gap-2">
            <button
              onClick={() => void reservationsQuery.refetch()}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800"
              aria-label="Refresh reservations"
            >
              <RefreshCw size={17} />
            </button>
            <button
              onClick={() => setShowForm((value) => !value)}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400"
            >
              <Plus size={17} />
              New reservation
            </button>
          </div>
        }
      />

      {showForm && (
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-white">Create reservation</h2>
            <button
              onClick={() => setShowForm(false)}
              aria-label="Close reservation form"
            >
              <X size={18} className="text-slate-400" />
            </button>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-2 text-sm text-slate-300">
              Guest name
              <input
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                maxLength={150}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Phone
              <input
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                maxLength={20}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Email (optional)
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={255}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Reservation date and time
              <input
                type="datetime-local"
                value={startTime}
                onChange={(event) => setStartTime(event.target.value)}
                min={localDateTime(new Date().toISOString())}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Party size
              <input
                type="number"
                min={1}
                max={20}
                value={partySize}
                onChange={(event) => setPartySize(event.target.value)}
                className="form-input w-full"
              />
            </label>
            <label className="space-y-2 text-sm text-slate-300">
              Duration (minutes)
              <select
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
                className="form-input w-full"
              >
                <option value="30">30 minutes</option>
                <option value="60">60 minutes</option>
                <option value="90">90 minutes</option>
                <option value="120">120 minutes</option>
                <option value="180">180 minutes</option>
                <option value="240">240 minutes</option>
              </select>
            </label>
          </div>

          <label className="mt-4 block space-y-2 text-sm text-slate-300">
            Notes (optional)
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={1000}
              rows={2}
              className="form-input w-full"
            />
          </label>

          {createReservation.isError && (
            <p className="mt-3 text-sm text-red-400">
              {getApiErrorMessage(createReservation.error)}
            </p>
          )}

          <div className="mt-4 flex justify-end">
            <button
              onClick={() => void submitReservation()}
              disabled={
                createReservation.isPending ||
                !customerName.trim() ||
                !phone.trim() ||
                !startTime ||
                Number(partySize) < 1 ||
                Number(partySize) > 20
              }
              className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
            >
              {createReservation.isPending
                ? 'Submitting…'
                : 'Create reservation'}
            </button>
          </div>
        </section>
      )}

      {(createReservation.isError || updateReservation.isError) && (
        <div className="rounded-lg border border-red-900 bg-red-950/40 p-3 text-sm text-red-300">
          {getApiErrorMessage(
            createReservation.error ?? updateReservation.error,
          )}
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 p-4">
          <div>
            <h2 className="font-semibold text-white">Booking list</h2>
            <p className="text-xs text-slate-400">
              {reservations.length} reservations returned
            </p>
          </div>
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="form-input min-w-40"
            aria-label="Filter by reservation status"
          >
            <option value="">All statuses</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {status.replace('_', ' ')}
              </option>
            ))}
          </select>
        </div>

        {reservations.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            No reservations match this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-5 py-3">Date and time</th>
                  <th className="px-5 py-3">Party</th>
                  <th className="px-5 py-3">Duration</th>
                  <th className="px-5 py-3">Table ID</th>
                  <th className="px-5 py-3">Status</th>
                  {canManage && <th className="px-5 py-3">Update</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {reservations.map((reservation) => {
                  const canTransition =
                    reservation.status === 'PENDING' ||
                    reservation.status === 'CONFIRMED'

                  return (
                    <tr key={reservation.id} className="text-slate-300">
                      <td className="px-5 py-4 text-white">
                        {new Date(reservation.start_time).toLocaleString()}
                      </td>
                      <td className="px-5 py-4">
                        {reservation.party_size} guests
                      </td>
                      <td className="px-5 py-4">
                        {reservation.duration_minutes} min
                      </td>
                      <td className="px-5 py-4 font-mono text-xs">
                        {reservation.table_id ?? 'Unassigned'}
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={reservation.status} />
                      </td>
                      {canManage && (
                        <td className="px-5 py-4">
                          {canTransition ? (
                            <select
                              value=""
                              onChange={(event) =>
                                void changeStatus(
                                  reservation.id,
                                  event.target.value as ReservationStatus,
                                )
                              }
                              disabled={updateReservation.isPending}
                              className="form-input min-w-36"
                              aria-label={`Update reservation ${reservation.id}`}
                            >
                              <option value="" disabled>
                                Change status
                              </option>
                              {(reservation.status === 'PENDING'
                                ? ['CONFIRMED', 'CANCELLED', 'NO_SHOW']
                                : ['COMPLETED', 'CANCELLED', 'NO_SHOW']
                              ).map((status) => (
                                <option key={status} value={status}>
                                  {status.replace('_', ' ')}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-xs text-slate-500">
                              Finalized
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
