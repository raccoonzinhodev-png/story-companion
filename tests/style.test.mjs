import { test } from "node:test";
import assert from "node:assert/strict";
import { styleChecks, turnBreaks, endingOf, endingSimilarity } from "../src/style.ts";

test("clean prose raises nothing", () => {
  assert.equal(styleChecks("Mara walked to the pier. The boats were gone.\n\nShe sat down and waited for the tide.").length, 0);
});
test("stock words and phrases are found with their sentence", () => {
  const v = styleChecks("The harbour was a tapestry of rope and tar. Little did she know, the tide was turning.");
  assert.ok(v.some((i) => i.kind === "stock word" && /tapestry/.test(i.quote)));
  assert.ok(v.some((i) => i.kind === "stock phrase" && /little did she know/i.test(i.problem)));
});
test("'not X but Y' once is fine, twice is a habit", () => {
  assert.equal(styleChecks("It was not just a door, but a promise.").length, 0);
  const v = styleChecks("It was not just a door, but a promise. He was not only tired, but afraid.");
  assert.equal(v.filter((i) => i.kind === "contrast crutch").length, 1);
});
test("repeated negations beyond three", () => {
  const t = ["He did not look back.", "She did not answer.", "He never spoke.", "She couldn't move.", "He wasn't ready."].join(" ");
  assert.equal(styleChecks(t).filter((i) => i.kind === "repeated negation").length, 2);
});
test("a similar ending to the previous chapter's", () => {
  const prev = "Cass stood outside the door, listening to his father work at the bench until the light failed.";
  const now = "First scene.\n\nCass waited outside the door, listening to his father work at the bench until dark.";
  assert.equal(endingOf(now).startsWith("Cass waited"), true);
  assert.ok(endingSimilarity(endingOf(now), prev) >= 0.5);
  assert.ok(styleChecks(now, prev).some((i) => i.kind === "same ending"));
  assert.equal(styleChecks(now, "A wholly different closing line about the sea and gulls and salt.").some((i) => i.kind === "same ending"), false);
});
test("too many scene breaks", () => {
  const t = Array.from({ length: 5 }, (_, i) => `Scene ${i}.`).join("\n\n* * *\n\n");
  assert.ok(styleChecks(t).some((i) => i.kind === "scene breaks"));
});

test("turnBreaks finds a line that goes to the wrong person", () => {
  const bad = "'He told me,' Sam said.\n\n'By the afternoon.'\n\n'He used to say so.'\n\n'Etta says that.'\n\n'She had it off him.'\n\n'I have his papers,' Sam said.";
  assert.deepEqual(turnBreaks(bad).map((t) => t.who), ["Sam"]);
  assert.equal(turnBreaks("'Down is on strike,' said Wen.\n\n'Then I will stay.'\n\n'You will stay,' said Wen.").length, 0);
  assert.equal(turnBreaks("“Go,” said Ann.\n\n“No.”\n\n“Yes.”\n\n“Why?” Ben asked.\n\n“Go,” said Ann.").length, 0);
  assert.equal(turnBreaks("'Down is on strike,' said Wen.\n\n'Then I will stay.'\n\nWen looked up.\n\n'You will stay.'\n\n'No,' said Imre.").length, 0); // a line of action: anybody may go on
  assert.equal(turnBreaks("«Vai via» disse Anna.\n\n«No.»\n\n«Sì.»\n\n«Perché?» chiese Anna.").length, 1);
});
