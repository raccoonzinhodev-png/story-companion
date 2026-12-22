import { test } from "node:test";
import assert from "node:assert/strict";
import { fairCap, fitNotes, fitSummaries, isLocalAddress, movePaths, trimNote, withoutFactsFrom } from "../src/context.ts";
import { mentioned, nameForms, nameMatcher } from "../src/verify.ts";

test("fairCap: short items stay whole, only long ones shrink", () => {
  assert.equal(fairCap([10, 20, 30], 100), Infinity);
  assert.equal(fairCap([10, 20, 500], 100), 70);
  assert.equal(fairCap([], 100), Infinity);
});

test("trimNote keeps the description and the newest facts", () => {
  const t = `# Nova\n\nTall.\n\n## From the chapters\n${Array.from({ length: 200 }, (_, i) => `- fact ${i}`).join("\n")}\n`;
  const r = trimNote(t, 600);
  assert.ok(r.length <= 600);
  assert.match(r, /Tall\./); assert.match(r, /fact 199/); assert.doesNotMatch(r, /fact 50\n/);
  assert.equal(trimNote("short", 600), "short");
});

test("fitNotes: every note survives and the budget holds", () => {
  const notes = [{ title: "Characters/A", text: "small" }, { title: "Timeline", text: "x".repeat(5000) }, { title: "World", text: "y".repeat(9000) }];
  const r = fitNotes(notes, 3000);
  assert.ok(r.length <= 3000, String(r.length));
  for (const n of notes) assert.ok(r.includes(`### ${n.title}`));
  assert.ok(r.includes("small"));
});

test("fitSummaries: recent whole, older shortened, none missing", () => {
  const lines = Array.from({ length: 60 }, (_, i) => `${i} Chapter: ` + "Something happened here. ".repeat(20));
  const r = fitSummaries(lines, 12000);
  assert.ok(r.length <= 12000, String(r.length));
  assert.equal(r.split("\n").length, 60);
  assert.ok(r.endsWith(lines[59]));
  assert.equal(fitSummaries(["a", "b"], 100), "a\nb");
});

test("movePaths: a renamed folder takes its notes along, similar names stay", () => {
  const m = { "Book/Chapters/01.md": 1, "Book": 2, "Book 2/x.md": 3 };
  assert.equal(movePaths(m, "Book", "Novel"), true);
  assert.deepEqual(m, { "Novel/Chapters/01.md": 1, "Novel": 2, "Book 2/x.md": 3 });
  assert.equal(movePaths(m, "Nope", "X"), false);
});

test("isLocalAddress", () => {
  for (const u of ["http://localhost:11434/v1", "http://127.0.0.1:1234", "http://192.168.1.5:8080/v1", "http://[::1]:80", "http://pc.local/v1", "http://172.20.0.2/v1"]) assert.ok(isLocalAddress(u), u);
  for (const u of ["https://api.deepseek.com", "https://localhost.evil.com", "http://172.40.0.1", "https://10.example.com", "http://127.evil.com", ""]) assert.ok(!isLocalAddress(u), u);
});

test("names: titles, articles and common words", () => {
  assert.deepEqual(nameForms("the Architect"), ["Architect"]);
  assert.ok(nameForms("Captain Reyes").includes("Reyes") && !nameForms("Captain Reyes").includes("Captain"));
  const e = ["the Architect", "Shadow", "Captain Reyes", "Vale", "the lab"].map((name) => ({ name, text: "" }));
  const who = (t) => mentioned(e, t).map((x) => x.name);
  assert.deepEqual(who("The captain saw a shadow in the valley."), []);
  assert.deepEqual(who("Reyes followed Shadow to the lab."), ["Shadow", "Captain Reyes", "the lab"]);
  assert.deepEqual(who("SHADOW!"), ["Shadow"]);
  assert.equal("Vale and Vale's".match(nameMatcher("Vale")).length, 2);
});

test("withoutFactsFrom: a chapter can't prove itself, other facts stay", () => {
  const t = "# Nova\n\nTall. See [[68 X]].\n\n- Old ([[68 X]])\n- Ten ([[1 A]])\n- Both ([[68 X]], [[1 A]])\n- Other ([[68 X (Revisited)]])\n- plain";
  assert.equal(withoutFactsFrom(t, "68 X"), t.replace("- Old ([[68 X]])\n", ""));
  assert.equal(withoutFactsFrom(t, null), t);
});
