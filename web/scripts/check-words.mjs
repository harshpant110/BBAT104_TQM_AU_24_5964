// Looks for texts that a language does not have, and for words nobody uses any more. Run it in web/: node scripts/check-words.mjs
// With --list or --staff it prints all texts of guests or of the staff, for a new language.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

/** Every text inside t("…") and many(n, "…", "…"), also where one of two is chosen. What stands in ours("…") is only for the staff. */
function texts(source, names) {
  const found = [];
  for (const call of source.matchAll(new RegExp(`\\b(${names})\\(`, "g"))) {
    let depth = 0;
    let argument = 0;
    for (let i = call.index + call[0].length; i < source.length; i++) {
      const letter = source[i];
      if (letter === '"' || letter === "'") {
        let end = i + 1;
        while (source[end] !== letter) end += source[end] === "\\" ? 2 : 1;
        if (!depth && (call[1] !== "many" ? argument === 0 : argument === 1 || argument === 2))
          found.push(letter === "'" ? source.slice(i + 1, end) : JSON.parse(source.slice(i, end + 1)));
        i = end;
      } else if (letter === "`") i = source.indexOf("`", i + 1);
      else if ("([{".includes(letter)) depth++;
      else if (")]}".includes(letter)) {
        if (!depth--) break;
      } else if (letter === "," && !depth) argument++;
    }
  }
  return found;
}
const code = (folder) =>
  readdirSync(folder)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => `${folder}/${name}`);
const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort().join();

const files = [...code("src/site"), "src/ui.tsx", "src/dishes.tsx"];
// Texts that stand in a list and are looked up later, and what the server says to guests
const more = JSON.parse(readFileSync("scripts/guest-texts.json", "utf8"));
const wanted = [...new Set([...files.flatMap((file) => texts(readFileSync(file, "utf8"), "t|many")), ...more])];
// The staff read all that too on a few of their screens, so a language of theirs only needs the rest.
const known = new Set(wanted);
const screens = [...new Set([...code("src"), ...code("src/screens")].flatMap((file) => texts(readFileSync(file, "utf8"), "t|many|ours")))].filter(
  (text) => !known.has(text),
);
// Those with something filled in are needed even when a screen has the same, because only these are looked for in what the server says.
const server = JSON.parse(readFileSync("scripts/staff-texts.json", "utf8")).filter(
  (text) => text.includes("{") || (!known.has(text) && !screens.includes(text)),
);
if (process.argv.includes("--staff")) {
  writeFileSync(1, JSON.stringify({ screens, server }));
  process.exit();
}
if (process.argv.includes("--list")) {
  writeFileSync(1, JSON.stringify(wanted));
  process.exit();
}

const problems = [];
// The server's sentences to guests have to be on the list too. Those with something filled in are checked by the walkthrough.
const forStaff = [
  "The bill for these dishes is issued. Void it first.",
  "This message is not from the provider.",
  "Someone has already answered this order.",
  "Say why. The guest reads it.",
  "This order is paid. Give the money back first.",
];
for (const name of ["api", "orders", "kiosk", "visitors"]) {
  for (const [, text] of readFileSync(`../server/guests/${name}.py`, "utf8").matchAll(/Problem\(\s*\d+,\s*"\w+",\s*"([^"]+)"/g)) {
    if (!wanted.includes(text) && !forStaff.includes(text)) problems.push(`The server says “${text}”, which is not in scripts/guest-texts.json`);
  }
}
// Sentences that stand in a table and reach t() through a variable have to be on that list as well.
for (const file of files.filter((name) => name.startsWith("src/site/") && !name.endsWith("/language.ts"))) {
  for (const [, sentence, word] of readFileSync(file, "utf8").matchAll(/(?<!className=)"([A-Z][^"\\\n]* [^"\\\n]*)|(?<!className=)"([A-Z][a-z]+)"/g)) {
    const text = sentence ?? word;
    const isOurs = /^M\d|^(Google Pay|Paytm|Practice payment|Harsh Pant|Escape)$/.test(text); // drawings, names, and what only a test restaurant shows
    if (!isOurs && !known.has(text) && !screens.includes(text)) problems.push(`“${text}” in ${file} is not in scripts/guest-texts.json`);
  }
}
function compare(name, words, needed) {
  for (const text of needed) {
    if (!words[text]) problems.push(`${name} has no words for “${text}”`);
    else if (holes(text) !== holes(words[text])) problems.push(`${name} fills other things into “${text}”`);
  }
  for (const text of Object.keys(words)) if (!needed.includes(text)) problems.push(`${name} still has “${text}”`);
}
const all = (folder) => readdirSync(folder).map((name) => [`${folder}/${name}`, JSON.parse(readFileSync(`${folder}/${name}`, "utf8"))]);
const [guests, staff] = [all("src/site/words"), all("src/words")];
for (const [name, words] of guests) compare(name, words, wanted);
for (const [name, words] of staff) {
  compare(`${name} (screens)`, words.screens, screens);
  compare(`${name} (server)`, words.server, server);
}
console.log(
  problems.length
    ? problems.join("\n")
    : `${wanted.length} texts for guests in ${guests.length} languages besides English, ${screens.length + server.length} more for the staff in ${staff.length}.`,
);
process.exitCode = problems.length ? 1 : 0;
