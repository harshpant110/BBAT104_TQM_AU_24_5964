// The sums that a device makes without a connection must be those of the server. The tests of the server read the same examples.
import { readFileSync } from "node:fs";
import { billSum } from "../src/sums.ts";

const examples = JSON.parse(readFileSync(new URL("sums.json", import.meta.url), "utf8"));
const wrong = examples.filter(({ lines, is_igst, round, inside, sums }) => {
  const mine = billSum(
    lines.map(([amount, rate]) => ({ amount, rate })),
    is_igst,
    round,
    inside,
  );
  return String([mine.items_total, mine.gst, mine.rounding, mine.total]) !== String(sums);
});
if (wrong.length) {
  console.error("Different from the server:", JSON.stringify(wrong));
  process.exit(1);
}
console.log(`${examples.length} sums are the same as on the server.`);
