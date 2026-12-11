export type PaymentMethod = 'CASH' | 'CARD' | 'UPI' | 'BANK_TRANSFER'

export type BillStatus = 'UNPAID' | 'PARTIALLY_PAID' | 'PAID'

export interface Bill {
  id: string
  bill_number: string
  order_id: string
  subtotal: string
  tax_rate_percent: string
  tax_amount: string
  discount_amount: string
  service_charge_type: 'NONE' | 'PERCENT' | 'FIXED'
  service_charge_value: string
  service_charge_amount: string
  custom_tax_name: string | null
  custom_tax_rate_percent: string
  custom_tax_amount: string
  rounding_adjustment: string
  total_amount: string
  status: BillStatus
  issued_at: string
}

export interface BillCreatePayload {
  order_id: string
  discount_amount: string
  tax_rate_percent?: string
  service_charge_type: 'NONE' | 'PERCENT' | 'FIXED'
  service_charge_value: string
  custom_tax_name: string | null
  custom_tax_rate_percent: string
}

export interface Payment {
  id: string
  bill_id: string
  amount: string
  method: PaymentMethod
  status: string
  reference: string | null
  received_by: string | null
  paid_at: string
}

export interface PaymentCreatePayload {
  amount: string
  method: PaymentMethod
  reference?: string | null
  idempotency_key: string
}


export interface Refund {
  id: string
  payment_id: string
  amount: string
  reason: string
  idempotency_key: string
  processed_by: string | null
  created_at: string
}
