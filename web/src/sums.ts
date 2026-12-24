/** What a bill without discounts and without a service charge comes to: the same as server/money/maths.py works out, paisa for paisa.
    scripts/check-sums.mjs and offline/tests check both with the same examples. */
export function billSum(lines: { amount: number; rate: string }[], isIgst: boolean, roundToRupee: boolean, inside = false) {
  const bases = new Map<number, number>();
  for (const { amount, rate } of lines) {
    const hundredths = Math.round(Number(rate) * 100);
    bases.set(hundredths, (bases.get(hundredths) ?? 0) + amount);
  }
  const items_total = lines.reduce((sum, line) => sum + line.amount, 0);
  let gst = 0;
  for (const [rate, base] of bases) {
    const whole = inside ? 10000 + rate : 10000; // with GST inside the prices it is taken out of them
    gst += isIgst ? Math.floor((2 * base * rate + whole) / (2 * whole)) : 2 * Math.floor((base * rate + whole) / (2 * whole));
  }
  const exact = inside ? items_total : items_total + gst;
  const total = roundToRupee ? Math.floor((exact + 50) / 100) * 100 : exact;
  return { items_total, gst, rounding: total - exact, total };
}
