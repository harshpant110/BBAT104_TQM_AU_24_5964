import { useState } from 'react'
import { Plus, RefreshCw, X, ChevronLeft, ChevronRight } from 'lucide-react'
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
  const [reservationSearch, setReservationSearch] = useState('')
  const [calendarMonth, setCalendarMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  )
  const [selectedDay, setSelectedDay] = useState(() => {
    const today = new Date()
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  })
  // Fetch the unfiltered set once so the calendar remains complete
  // regardless of the booking-list status filter.
  const reservationsQuery = useReservations({})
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
  const filteredReservations = reservations.filter((reservation) => {
    const term = reservationSearch.trim().toLowerCase()
    const matchesSearch =
      !term ||
      reservation.id.toLowerCase().includes(term) ||
      (reservation.table_id ?? '').toLowerCase().includes(term) ||
      (reservation.notes ?? '').toLowerCase().includes(term) ||
      reservation.status.toLowerCase().includes(term)
    const matchesStatus = !statusFilter || reservation.status === statusFilter
    return matchesSearch && matchesStatus
  })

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
            {canManage && (
              <button
                onClick={() => setShowForm((value) => !value)}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400"
              >
                <Plus size={17} />
                New reservation
              </button>
            )}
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


      {/* Reservation calendar */}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 md:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-white">Reservation calendar</h2>
            <p className="mt-1 text-xs text-slate-400">
              Monthly view of reservations returned by the existing reservations API.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const today = new Date()
                setCalendarMonth(new Date(today.getFullYear(), today.getMonth(), 1))
                setSelectedDay(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`)
              }}
              className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setCalendarMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800"
            >
              <ChevronLeft size={17} />
            </button>
            <span className="min-w-32 text-center text-sm font-semibold text-white">
              {calendarMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setCalendarMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))}
              className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>

        {(() => {
          const year = calendarMonth.getFullYear()
          const month = calendarMonth.getMonth()
          const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7
          const daysInMonth = new Date(year, month + 1, 0).getDate()
          const cells = Array.from({ length: 42 }, (_, index) => {
            const day = index - firstWeekday + 1
            return day > 0 && day <= daysInMonth ? new Date(year, month, day) : null
          })
          const keyForDate = (date: Date) =>
            `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
          const selectedReservations = reservations.filter(
            (reservation) => keyForDate(new Date(reservation.start_time)) === selectedDay,
          )

          return (
            <>
              <div className="grid grid-cols-7 gap-1">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
                  <div key={day} className="py-2 text-center text-xs font-semibold text-slate-500">
                    {day}
                  </div>
                ))}
                {cells.map((date, index) => {
                  if (!date) {
                    return <div key={`empty-${index}`} className="min-h-20 rounded-lg bg-slate-950/60 sm:min-h-24" />
                  }

                  const dayKey = keyForDate(date)
                  const dayReservations = reservations
                    .filter((reservation) => keyForDate(new Date(reservation.start_time)) === dayKey)
                    .sort((a, b) => a.start_time.localeCompare(b.start_time))
                  const isSelected = selectedDay === dayKey
                  const isToday = keyForDate(new Date()) === dayKey

                  return (
                    <button
                      type="button"
                      key={dayKey}
                      onClick={() => setSelectedDay(dayKey)}
                      aria-pressed={isSelected}
                      className={`min-h-20 overflow-hidden rounded-lg border p-1.5 text-left transition sm:min-h-24 sm:p-2 ${
                        isSelected
                          ? 'border-orange-500 bg-orange-500/10'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                      }`}
                    >
                      <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                        isToday ? 'bg-orange-500 font-bold text-white' : 'text-slate-300'
                      }`}>
                        {date.getDate()}
                      </span>
                      <div className="mt-1 space-y-1">
                        {dayReservations.slice(0, 2).map((reservation) => (
                          <div
                            key={reservation.id}
                            className="truncate rounded bg-slate-800 px-1 py-0.5 text-[10px] text-slate-200"
                          >
                            {new Date(reservation.start_time).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })} · {reservation.party_size} guests
                          </div>
                        ))}
                        {dayReservations.length > 2 && (
                          <p className="text-[10px] text-orange-400">
                            +{dayReservations.length - 2} more
                          </p>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="mt-4 border-t border-slate-800 pt-4">
                <h3 className="mb-3 text-sm font-semibold text-white">
                  {new Date(`${selectedDay}T00:00:00`).toLocaleDateString(undefined, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </h3>
                {selectedReservations.length === 0 ? (
                  <p className="text-sm text-slate-400">No reservations on this day.</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {selectedReservations.map((reservation) => (
                      <article
                        key={reservation.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-white">
                            {new Date(reservation.start_time).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <StatusBadge status={reservation.status} />
                        </div>
                        <p className="mt-2 text-xs text-slate-400">
                          {reservation.party_size} guests · {reservation.duration_minutes} min
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Table: {reservation.table_id ?? 'Unassigned'}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </>
          )
        })()}
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="grid gap-3 border-b border-slate-800 p-4 md:grid-cols-[1fr_220px]">
          <input
            value={reservationSearch}
            onChange={(event) => setReservationSearch(event.target.value)}
            placeholder="Search reservation ID, table, notes or status"
            aria-label="Search reservations"
            className="form-input w-full"
          />
          <div>
            <h2 className="font-semibold text-white">Booking list</h2>
            <p className="text-xs text-slate-400">
              {filteredReservations.length} of {reservations.length} returned reservations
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

        {filteredReservations.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-400">
            No reservations match the current search and filters.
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
