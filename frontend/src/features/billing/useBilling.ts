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
  list: ['billing', 'list'] as const,
  bill: (id: string) => ['billing', 'bill', id] as const,
  refunds: (id: string) => ['billing', 'refunds', id] as const,
  payments: (id: string) => ['billing', 'payments', id] as const,
}

export function useBills() {
  return useQuery({
    queryKey: billingKeys.list,
    queryFn: () => billingApi.getBills(),
  })
}

export function useBillRefunds(billId: string) {
  return useQuery({
    queryKey: billingKeys.refunds(billId),
    queryFn: () => billingApi.getRefunds(billId),
    enabled: Boolean(billId),
  })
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
    onSuccess: async (_, variables) => {
      await Promise.all([
        client.invalidateQueries({
          queryKey: billingKeys.list,
        }),
        client.invalidateQueries({
          queryKey: billingKeys.bill(variables.billId),
        }),
        client.invalidateQueries({
          queryKey: billingKeys.payments(variables.billId),
        }),
      ])
    },
  })
}
