import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { Bill, Payment } from './types'
import type { Order } from '../orders/types'

const money = (value: string | number) =>
  `INR ${Number(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const dateTime = (value: string) =>
  new Date(value).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

export function generateBillPdf(
  bill: Bill,
  order: Order,
  payments: Payment[],
) {
  const doc = new jsPDF()
  const width = doc.internal.pageSize.getWidth()
  const height = doc.internal.pageSize.getHeight()
  const left = 15
  const right = width - 15

  const paidAmount = payments.reduce(
    (total, payment) => total + Number(payment.amount),
    0,
  )
  const balance = Math.max(0, Number(bill.total_amount) - paidAmount)
  const taxableAmount =
    Number(bill.subtotal) -
    Number(bill.discount_amount) +
    Number(bill.service_charge_amount)

  // Document heading
  doc.setFillColor(30, 41, 59)
  doc.rect(0, 0, width, 39, 'F')

  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(19)
  doc.text('RESTAURANT BILL', left, 19)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.text('Restaurant Management & Smart POS', left, 27)
  doc.text('BILL / PAYMENT RECEIPT', right, 19, { align: 'right' })

  // Bill details
  doc.setTextColor(35, 35, 35)
  doc.setFontSize(9)
  doc.setFont('helvetica', 'bold')
  doc.text('BILL DETAILS', left, 50)

  doc.setDrawColor(220, 224, 230)
  doc.line(left, 53, right, 53)

  const details = [
    ['Bill number', bill.bill_number],
    ['Order number', order.order_number],
    ['Order type', order.order_type.replace('_', ' ')],
    ['Issued', dateTime(bill.issued_at)],
  ]

  let detailY = 62
  for (const [label, value] of details) {
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(110, 110, 110)
    doc.text(label, left, detailY)

    doc.setFont('helvetica', 'bold')
    doc.setTextColor(35, 35, 35)
    doc.text(value, left + 35, detailY)
    detailY += 7
  }

  // Status label
  doc.setFillColor(241, 245, 249)
  doc.roundedRect(right - 43, 56, 43, 10, 2, 2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8)
  doc.setTextColor(51, 65, 85)
  doc.text(bill.status.replace('_', ' '), right - 21.5, 62.5, {
    align: 'center',
  })

  // Items
  const itemsY = 96
  doc.setFontSize(10)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(35, 35, 35)
  doc.text('ORDER ITEMS', left, 89)

  autoTable(doc, {
    startY: itemsY,
    margin: { left, right: 15 },
    head: [['Item', 'Qty', 'Unit price', 'Discount / unit', 'Line total']],
    body: order.items.map((item) => [
      item.item_name +
        (item.special_instructions
          ? `\n${item.special_instructions}`
          : ''),
      String(item.quantity),
      money(item.unit_price),
      money(item.discount),
      money(
        (Number(item.unit_price) - Number(item.discount)) *
          item.quantity,
      ),
    ]),
    theme: 'grid',
    headStyles: {
      fillColor: [38, 48, 65],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    styles: {
      font: 'helvetica',
      fontSize: 8,
      textColor: [45, 55, 70],
      cellPadding: 3,
      overflow: 'linebreak',
      lineColor: [220, 224, 230],
    },
    columnStyles: {
      0: { cellWidth: 57 },
      1: { cellWidth: 13, halign: 'center' },
      2: { cellWidth: 29, halign: 'right' },
      3: { cellWidth: 31, halign: 'right' },
      4: { cellWidth: 29, halign: 'right' },
    },
  })

  const tableEnd =
    (doc as jsPDF & { lastAutoTable?: { finalY: number } })
      .lastAutoTable?.finalY ?? itemsY + 15

  let y = tableEnd + 13

  if (y > 220) {
    doc.addPage()
    y = 20
  }

  // Financial summary
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(35, 35, 35)
  doc.text('BILL SUMMARY', left, y)
  y += 7

  const summaryRows: [string, string][] = [
    ['Item subtotal (after item discounts)', money(bill.subtotal)],
    ['Bill discount', money(bill.discount_amount)],
    ...(Number(bill.service_charge_amount) > 0
      ? [[
          bill.service_charge_type === 'PERCENT'
            ? `Service charge (${Number(bill.service_charge_value).toFixed(2)}%)`
            : 'Service charge',
          money(bill.service_charge_amount),
        ] as [string, string]]
      : []),
    ['Taxable amount', money(taxableAmount)],
    [
      `GST (${Number(bill.tax_rate_percent).toFixed(2)}%)`,
      money(bill.tax_amount),
    ],
    ...(Number(bill.custom_tax_amount) > 0
      ? [[
          `${bill.custom_tax_name || 'Custom tax'} (${Number(bill.custom_tax_rate_percent).toFixed(2)}%)`,
          money(bill.custom_tax_amount),
        ] as [string, string]]
      : []),
    ['Rounding adjustment', money(bill.rounding_adjustment)],
  ]

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)

  for (const [label, value] of summaryRows) {
    doc.setTextColor(90, 90, 90)
    doc.text(label, left, y)
    doc.setTextColor(35, 35, 35)
    doc.text(value, right, y, { align: 'right' })
    y += 7
  }

  doc.setDrawColor(180, 185, 195)
  doc.line(left, y - 2, right, y - 2)
  y += 6

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(30, 41, 59)
  doc.text('GRAND TOTAL', left, y)
  doc.text(money(bill.total_amount), right, y, { align: 'right' })
  y += 9

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(90, 90, 90)
  doc.text('Amount paid', left, y)
  doc.text(money(paidAmount), right, y, { align: 'right' })
  y += 7

  doc.text('Balance due', left, y)
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(balance > 0 ? 190 : 22, balance > 0 ? 110 : 120, 30)
  doc.text(money(balance), right, y, { align: 'right' })
  y += 13

  // Payment history
  if (y > height - 48) {
    doc.addPage()
    y = 20
  }

  doc.setTextColor(35, 35, 35)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.text('PAYMENT HISTORY', left, y)
  y += 4

  if (payments.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left, right: 15 },
      head: [['Date', 'Method', 'Reference', 'Amount']],
      body: payments.map((payment) => [
        dateTime(payment.paid_at),
        payment.method.replace('_', ' '),
        payment.reference || '-',
        money(payment.amount),
      ]),
      theme: 'grid',
      headStyles: {
        fillColor: [38, 48, 65],
        textColor: [255, 255, 255],
      },
      styles: {
        font: 'helvetica',
        fontSize: 8,
        cellPadding: 3,
        textColor: [45, 55, 70],
        lineColor: [220, 224, 230],
      },
      columnStyles: {
        3: { halign: 'right' },
      },
    })
  } else {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(110, 110, 110)
    doc.text('No payments recorded.', left, y + 8)
  }

  // Footer on all pages
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    doc.setDrawColor(225, 228, 232)
    doc.line(left, height - 17, right, height - 17)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(120, 120, 120)
    doc.text('Thank you for dining with us!', left, height - 10)
    doc.text(`Page ${page} of ${pages}`, right, height - 10, {
      align: 'right',
    })
  }

  const safeName = bill.bill_number.replace(/[^a-zA-Z0-9_-]/g, '_')
  doc.save(`${safeName}.pdf`)
}
