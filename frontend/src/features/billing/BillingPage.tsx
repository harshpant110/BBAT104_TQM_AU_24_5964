import { useState } from 'react'
import { CreditCard, Download, Receipt, RefreshCw } from 'lucide-react'

import PageHeader from '../../components/ui/PageHeader'
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '../../components/ui'
import { getApiErrorMessage } from '../../lib/api-error'
import { useOrders } from '../orders/useOrders'
import {
  useBill,
  useBills,
  useBillPayments,
  useBillRefunds,
  useCreateBill,
  useRecordPayment,
} from './useBilling'
import type { Order } from '../orders/types'
import type { PaymentMethod } from './types'

const currency = (value: string | number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
  }).format(Number(value))

export default function BillingPage() {
  const ordersQuery = useOrders()
  const billsQuery = useBills()
  const createBill = useCreateBill()
  const recordPayment = useRecordPayment()

  const [selectedBillId, setSelectedBillId] = useState('')
  const [billableSearch, setBillableSearch] = useState('')
  const [billableTypeFilter, setBillableTypeFilter] = useState('')
  const [discount, setDiscount] = useState('0')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [reference, setReference] = useState('')

  const billQuery = useBill(selectedBillId)
  const paymentsQuery = useBillPayments(selectedBillId)
  const refundsQuery = useBillRefunds(selectedBillId)

  const bills = billsQuery.data ?? []
  const billByOrder = new Map(bills.map((bill) => [bill.order_id, bill]))

  const billableOrders = (ordersQuery.data ?? []).filter(
    (order) => ['READY', 'SERVED'].includes(order.status),
  )
  const filteredBillableOrders = billableOrders.filter((order) => {
    const term = billableSearch.trim().toLowerCase()
    const matchesSearch =
      !term ||
      order.order_number.toLowerCase().includes(term) ||
      order.order_type.toLowerCase().includes(term)
    const matchesType = !billableTypeFilter || order.order_type === billableTypeFilter
    return matchesSearch && matchesType
  })

  const selectedOrder: Order | undefined = billQuery.data
    ? (ordersQuery.data ?? []).find(
        (order) => order.id === billQuery.data?.order_id,
      )
    : undefined

  const payments = paymentsQuery.data ?? []
  const refunds = refundsQuery.data ?? []
  const paidAmount = payments
    .filter((payment) => payment.status === 'RECORDED')
    .reduce((total, payment) => total + Number(payment.amount), 0)
  const refundedAmount = refunds.reduce(
    (total, refund) => total + Number(refund.amount),
    0,
  )
  const netPaidAmount = Math.max(0, paidAmount - refundedAmount)
  const remaining = billQuery.data
    ? Math.max(0, Number(billQuery.data.total_amount) - netPaidAmount)
    : 0

  async function handleCreateBill(orderId: string) {
    try {
      const bill = await createBill.mutateAsync({
        order_id: orderId,
        discount_amount: discount || '0',
      })
      setSelectedBillId(bill.id)
      setPaymentAmount('')
      setReference('')
    } catch {
      // Mutation error is rendered below.
    }
  }

  async function handlePayment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedBillId || !paymentAmount) return

    try {
      await recordPayment.mutateAsync({
        billId: selectedBillId,
        payload: {
          amount: paymentAmount,
          method: paymentMethod,
          reference: reference.trim() || null,
          idempotency_key: crypto.randomUUID(),
        },
      })
      setPaymentAmount('')
      setReference('')
    } catch {
      // Mutation error is rendered below.
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing & Payments"
        description="Create bills for completed kitchen orders and record payments."
      />

      {(ordersQuery.isError || billsQuery.isError) && (
        <ErrorState
          message={getApiErrorMessage(ordersQuery.error ?? billsQuery.error)}
          onRetry={() => {
            void ordersQuery.refetch()
            void billsQuery.refetch()
          }}
        />
      )}

      {(createBill.isError || recordPayment.isError) && (
        <ErrorState
          message={getApiErrorMessage(createBill.error ?? recordPayment.error)}
          onRetry={() => {
            createBill.reset()
            recordPayment.reset()
          }}
        />
      )}

      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-white">Orders ready for billing</h2>
            <p className="mt-1 text-sm text-slate-400">
              Only READY or SERVED orders can be billed.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void ordersQuery.refetch()}
            className="rounded-lg border border-slate-700 p-2 text-slate-300 hover:bg-slate-800"
            aria-label="Refresh orders"
          >
            <RefreshCw size={17} />
          </button>
        </div>

        <div className="mb-4 grid gap-3 md:grid-cols-[1fr_220px]">
          <input
            value={billableSearch}
            onChange={(event) => setBillableSearch(event.target.value)}
            placeholder="Search order number or type"
            aria-label="Search billable orders"
            className="form-input w-full"
          />
          <select
            value={billableTypeFilter}
            onChange={(event) => setBillableTypeFilter(event.target.value)}
            aria-label="Filter billable orders by type"
            className="form-input w-full"
          >
            <option value="">All order types</option>
            <option value="DINE_IN">Dine in</option>
            <option value="TAKEAWAY">Takeaway</option>
            <option value="QR">QR</option>
          </select>
        </div>

        {ordersQuery.isLoading ? (
          <LoadingState message="Loading billable orders..." />
        ) : filteredBillableOrders.length === 0 ? (
          <EmptyState
            title="No billable orders"
            description="No billable orders match the current search and filters."
          />
        ) : (
          <div className="space-y-3">
            {filteredBillableOrders.map((order) => (
              <div
                key={order.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
              >
                <div>
                  <p className="font-medium text-white">{order.order_number}</p>
                  <p className="mt-1 text-sm text-slate-400">
                    {order.order_type} · {order.items.length} line items ·{' '}
                    {currency(order.subtotal)}
                  </p>
                  <div className="mt-2">
                    <StatusBadge status={order.status} />
                  </div>
                </div>
                {billByOrder.has(order.id) ? (
                  <button
                    type="button"
                    onClick={() => setSelectedBillId(billByOrder.get(order.id)!.id)}
                    className="rounded-lg border border-emerald-600 px-4 py-2 text-sm font-semibold text-emerald-400 hover:bg-emerald-500/10"
                  >
                    View bill · {billByOrder.get(order.id)!.bill_number}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={createBill.isPending || billsQuery.isLoading}
                    onClick={() => void handleCreateBill(order.id)}
                    className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                  >
                    {createBill.isPending ? 'Creating...' : 'Create bill'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="mt-5 max-w-xs">
          <label className="mb-1 block text-sm text-slate-300">
            Discount amount (₹)
          </label>
          <input
            type="number"
            min="0"
            step="0.01"
            value={discount}
            onChange={(event) => setDiscount(event.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white outline-none focus:border-orange-500"
          />
          <p className="mt-1 text-xs text-slate-500">
            Discount permission is required when the amount is greater than zero.
          </p>
        </div>
      </section>

      {selectedBillId && (
        <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Receipt className="text-orange-400" />
              <div>
                <h2 className="font-semibold text-white">Selected bill</h2>
                <p className="text-xs text-slate-500">{selectedBillId}</p>
              </div>
            </div>

            <button
              type="button"
              disabled={!selectedOrder || paymentsQuery.isLoading}
              onClick={async () => {
                if (billQuery.data && selectedOrder) {
                  const { generateBillPdf } = await import('./generateBillPdf')
                  generateBillPdf(billQuery.data, selectedOrder, payments)
                }
              }}
              title={
                !selectedOrder
                  ? 'Order details are unavailable'
                  : paymentsQuery.isLoading
                    ? 'Loading payment history'
                    : 'Download bill as PDF'
              }
              className="flex items-center gap-2 rounded-lg border border-orange-500 px-4 py-2 text-sm font-semibold text-orange-400 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download size={16} />
              Download PDF
            </button>
          </div>

          {billQuery.isLoading ? (
            <LoadingState message="Loading bill..." />
          ) : billQuery.isError ? (
            <ErrorState
              message={getApiErrorMessage(billQuery.error)}
              onRetry={() => void billQuery.refetch()}
            />
          ) : billQuery.data ? (
            <>
              <div className="mb-6">
                <h3 className="mb-3 font-semibold text-white">Order items</h3>

                {selectedOrder ? (
                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full min-w-[650px] text-sm">
                      <thead className="bg-slate-950 text-left text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Item</th>
                          <th className="px-4 py-3 text-right">Qty</th>
                          <th className="px-4 py-3 text-right">Unit price</th>
                          <th className="px-4 py-3 text-right">Discount / unit</th>
                          <th className="px-4 py-3 text-right">Line total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {selectedOrder.items.map((item) => {
                          const unitPrice = Number(item.unit_price)
                          const itemDiscount = Number(item.discount)
                          const lineTotal =
                            (unitPrice - itemDiscount) * item.quantity

                          return (
                            <tr key={item.id}>
                              <td className="px-4 py-3 text-white">
                                <div className="font-medium">{item.item_name}</div>
                                {item.special_instructions && (
                                  <div className="mt-1 text-xs text-slate-500">
                                    {item.special_instructions}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right text-slate-300">
                                {item.quantity}
                              </td>
                              <td className="px-4 py-3 text-right text-slate-300">
                                {currency(item.unit_price)}
                              </td>
                              <td className="px-4 py-3 text-right text-slate-300">
                                {currency(item.discount)}
                              </td>
                              <td className="px-4 py-3 text-right font-medium text-white">
                                {currency(lineTotal)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="rounded-xl bg-slate-950 p-4 text-sm text-slate-400">
                    Order item details are unavailable. The financial totals below
                    are taken directly from the saved bill.
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Summary label="Bill number" value={billQuery.data.bill_number} />
                <Summary label="Subtotal" value={currency(billQuery.data.subtotal)} />
                <Summary label="Discount" value={currency(billQuery.data.discount_amount)} />
                <Summary
                  label="GST rate"
                  value={`${Number(billQuery.data.tax_rate_percent).toFixed(2)}%`}
                />
              </div>

              <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950 p-4">
                <h3 className="mb-4 font-semibold text-white">
                  Bill breakdown
                </h3>

                <div className="space-y-3 text-sm">
                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Item subtotal (after item discounts)</span>
                    <span className="font-medium text-white">
                      {currency(billQuery.data.subtotal)}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Bill discount</span>
                    <span>{currency(billQuery.data.discount_amount)}</span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Taxable amount</span>
                    <span>
                      {currency(
                        Number(billQuery.data.subtotal) -
                          Number(billQuery.data.discount_amount),
                      )}
                    </span>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>
                      GST ({Number(billQuery.data.tax_rate_percent).toFixed(2)}%)
                    </span>
                    <span>{currency(billQuery.data.tax_amount)}</span>
                  </div>

                  <div className="border-t border-slate-700 pt-3">
                    <div className="flex justify-between gap-4 text-base font-bold text-white">
                      <span>Grand total</span>
                      <span>{currency(billQuery.data.total_amount)}</span>
                    </div>
                  </div>

                  <div className="flex justify-between gap-4 text-slate-300">
                    <span>Amount paid</span>
                    <span>{currency(paidAmount)}</span>
                  </div>

                  <div className="flex justify-between gap-4 font-semibold text-orange-400">
                    <span>Balance due</span>
                    <span>{currency(remaining)}</span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-3">
                <StatusBadge status={billQuery.data.status} />
                <span className="text-sm text-slate-400">
                  Remaining: {currency(remaining)}
                </span>
              </div>

              {remaining > 0 && (
                <form
                  onSubmit={handlePayment}
                  className="mt-6 grid gap-3 border-t border-slate-800 pt-5 sm:grid-cols-2 lg:grid-cols-4"
                >
                  <div>
                    <label className="mb-1 block text-sm text-slate-300">
                      Payment amount (₹)
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      max={remaining}
                      step="0.01"
                      required
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-300">
                      Method
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(event) =>
                        setPaymentMethod(event.target.value as PaymentMethod)
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    >
                      <option value="CASH">Cash</option>
                      <option value="CARD">Card</option>
                      <option value="UPI">UPI</option>
                      <option value="BANK_TRANSFER">Bank transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-sm text-slate-300">
                      Reference (optional)
                    </label>
                    <input
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                      maxLength={150}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={
                        recordPayment.isPending ||
                        remaining <= 0 ||
                        Number(paymentAmount) > remaining
                      }
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-orange-500 px-4 py-2 font-semibold text-white hover:bg-orange-400 disabled:opacity-50"
                    >
                      <CreditCard size={16} />
                      {recordPayment.isPending ? 'Recording...' : 'Record payment'}
                    </button>
                  </div>
                </form>
              )}

              <div className="mt-6 border-t border-slate-800 pt-5">
                <h3 className="mb-3 font-semibold text-white">Payment history</h3>
                {paymentsQuery.isLoading ? (
                  <LoadingState message="Loading payments..." />
                ) : payments.length === 0 ? (
                  <p className="text-sm text-slate-500">No payments recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {payments.map((payment) => (
                      <div
                        key={payment.id}
                        className="flex flex-wrap justify-between gap-2 rounded-lg bg-slate-950 p-3 text-sm"
                      >
                        <span className="text-slate-300">
                          {payment.method}
                          {payment.reference ? ` · ${payment.reference}` : ''}
                        </span>
                        <span className="font-medium text-white">
                          {currency(payment.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>
      )}
    </div>
  )
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-950 p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 break-all font-semibold text-white">{value}</p>
    </div>
  )
}
