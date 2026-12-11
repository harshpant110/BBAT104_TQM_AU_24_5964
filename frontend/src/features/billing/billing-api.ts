import { api } from '../../lib/api'
import type {
  Bill,
  BillCreatePayload,
  Payment,
  PaymentCreatePayload,
} from './types'

export const billingApi = {
  async createBill(payload: BillCreatePayload): Promise<Bill> {
    const { data } = await api.post<Bill>('/bills', payload)
    return data
  },

  async getBills(): Promise<Bill[]> {
    const { data } = await api.get<Bill[]>('/bills')
    return data
  },

  async getRefunds(billId: string) {
    const { data } = await api.get<import('./types').Refund[]>(
      `/bills/${billId}/refunds`,
    )
    return data
  },

  async getBill(billId: string): Promise<Bill> {
    const { data } = await api.get<Bill>(`/bills/${billId}`)
    return data
  },

  async getPayments(billId: string): Promise<Payment[]> {
    const { data } = await api.get<Payment[]>(
      `/bills/${billId}/payments`,
    )
    return data
  },

  async recordPayment(
    billId: string,
    payload: PaymentCreatePayload,
  ): Promise<Payment> {
    const { data } = await api.post<Payment>(
      `/bills/${billId}/payments`,
      payload,
    )
    return data
  },
}
