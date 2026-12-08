import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { billingApi } from './billing-api'
import type {
  BillCreatePayload,
  PaymentCreatePayload,
} from './types'

export const billingKeys = {
  all: ['billing'] as const,
  bill: (id: string) => ['billing', 'bill', id] as const,
  payments: (id: string) => ['billing', 'payments', id] as const,
}

export function useBill(billId: string) {
  return useQuery({
    queryKey: billingKeys.bill(billId),
    queryFn: () => billingApi.getBill(billId),
    enabled: Boolean(billId),
  })
}

export function useBillPayments(billId: string) {
  return useQuery({
    queryKey: billingKeys.payments(billId),
    queryFn: () => billingApi.getPayments(billId),
    enabled: Boolean(billId),
  })
}

export function useCreateBill() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: (payload: BillCreatePayload) =>
      billingApi.createBill(payload),
    onSuccess: (bill) => {
      void client.invalidateQueries({ queryKey: billingKeys.all })
      void client.invalidateQueries({ queryKey: ['orders'] })
      void client.setQueryData(billingKeys.bill(bill.id), bill)
    },
  })
}

export function useRecordPayment() {
  const client = useQueryClient()

  return useMutation({
    mutationFn: ({
      billId,
      payload,
    }: {
      billId: string
      payload: PaymentCreatePayload
    }) => billingApi.recordPayment(billId, payload),
    onSuccess: (_, variables) => {
      void client.invalidateQueries({
        queryKey: billingKeys.bill(variables.billId),
      })
      void client.invalidateQueries({
        queryKey: billingKeys.payments(variables.billId),
      })
    },
  })
}
