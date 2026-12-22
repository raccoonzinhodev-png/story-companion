import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEdits, bibleAge, bibleColour, localChecks, mentioned, nameHints, passagesMentioning, toNumber } from "../src/verify.ts";
import { findQuote } from "../src/text.ts";

const mara = { name: "Mara Voss", text: '---\nrole: "protagonist"\nage: "17"\n---\n# Mara Voss\n\n**Appearance:** Tall, with green eyes and short dark-brown hair.' };

test("bibleColour and bibleAge read the bible entry", () => {
  assert.equal(bibleColour(mara.text, "eyes"), "green");
  assert.equal(bibleColour(mara.text, "hair"), "brown");
  assert.equal(bibleAge(mara.text), 17);
  assert.equal(bibleColour("Her eyes were blue. Some say green eyes.", "eyes"), null); // ambiguous: no verdict
});

test("localChecks: a wrong eye colour tied to the character is certain", () => {
  const v = localChecks("The room was cold. Mara's grey eyes searched the dark. Tom looked away.", [mara]);
  assert.equal(v.length, 1);
  assert.equal(v[0].certainty, "certain");
  assert.match(v[0].quote, /^Mara's grey eyes searched the dark\.$/);
  assert.match(v[0].problem, /green/);
});

test("localChecks: the right colour, another person's colour and unrelated text are fine", () => {
  assert.equal(localChecks("Mara's green eyes narrowed. Tom had blue eyes. Mara watched the blue sea.", [mara]).length, 0);
});

test("localChecks: hair colour by 'had' and first name", () => {
  const v = localChecks("Mara had long blonde hair.", [mara]);
  assert.equal(v.length, 1);
  assert.match(v[0].problem, /hair/);
});

test("localChecks: a different stated age is only a hint", () => {
  const v = localChecks("Mara, a 25-year-old courier, ran. Mara is 17 and tired.", [mara]);
  assert.equal(v.length, 1);
  assert.equal(v[0].certainty, "hint");
  assert.equal(localChecks("Mara was 17.", [mara]).length, 0);
});

test("mentioned: matches full or first names", () => {
  assert.equal(mentioned([mara, { name: "Tom", text: "" }], "Mara waited.").length, 1);
  assert.equal(mentioned([mara], "Nobody here.").length, 0);
});

test("applyEdits: replaces, deletes, skips missing and overlapping quotes", () => {
  const t = "One. Two grey.\n\nStray note.\n\nThree.";
  const r = applyEdits(t, [
    { quote: "Two grey.", replacement: "Two green." },
    { quote: "Stray note.", replacement: "" },
    { quote: "not in the text", replacement: "x" },
    { quote: "Two grey", replacement: "overlap" },
  ], findQuote);
  assert.equal(r.text, "One. Two green.\n\nThree.");
  assert.equal(r.applied, 2);
  assert.equal(r.skipped, 2);
});

test("toNumber and ages written in words", () => {
  assert.equal(toNumber("fifteen"), 15);
  assert.equal(toNumber("twenty-three"), 23);
  assert.equal(toNumber("17"), 17);
  assert.ok(Number.isNaN(toNumber("many")));
  const v = localChecks("Mara, fifteen-year-old and furious, ran. Mara was seventeen when it started.", [mara]);
  assert.equal(v.length, 1);
  assert.match(v[0].problem, /is 15/);
});

test("nameHints: a name one letter off is flagged, real words and known names are not", () => {
  const entries = [{ name: "Tomas", text: "" }, { name: "Ines", text: "" }, { name: "Grandfather (Erik)", text: "" }];
  const v = nameHints("Thomas opened the door. Ines laughed. Tomas nodded. The window was open.", entries);
  assert.equal(v.length, 1);
  assert.match(v[0].problem, /Tomas/);
  assert.equal(nameHints("Eric waved. Tomas left.", entries).length, 1);
  assert.equal(nameHints("Tomas left. Tomb stones lay near the tomb.", entries).length, 0); // 'tomb' also lower case
});

test("passagesMentioning: the paragraphs naming someone plus the one after", () => {
  const prose = "Mara ran.\n\nShe was tired.\n\nThe sea was grey.\n\nTom waited.\n\nNothing else.";
  const r = passagesMentioning(prose, { name: "Mara Voss", text: "" });
  assert.equal(r.count, 1);
  assert.equal(r.text, "Mara ran.\n\nShe was tired.");
});

import { buildCorpus, partsOf, relatedEvidence, proofHolds, withoutFlipFlops, normalizeForProof, touchesInserted, validConflicts } from "../src/verify.ts";

test("relatedEvidence finds the earlier sentence behind a contradicted detail", () => {
  const filler = Array.from({ length: 60 }, (_, i) => `On day ${i} the people of the town walked along the harbour road and talked about nothing in particular.`).join(" ");
  const corpus = buildCorpus([
    { name: "01 Arrival", text: `${filler} There was a bed with a blue blanket, a desk with a drawer that did not close, and a faded square on the wall.` },
    { name: "02 Day", text: filler },
  ]);
  const ev = relatedEvidence(corpus, "Lena pulled the red blanket over her head and slammed the desk drawer shut.");
  assert.match(ev, /^\[01 Arrival\] There was a bed with a blue blanket/);
  assert.equal(relatedEvidence(corpus, "The harbour road was long and the town was quiet."), ""); // common words only: nothing
});

test("partsOf splits by whole paragraphs and keeps a short tail attached", () => {
  const p = (n) => Array.from({ length: n }, () => "word").join(" ");
  const parts = partsOf([p(400), p(400), p(400), p(50)].join("\n\n"), 700);
  assert.equal(parts.length, 2);
  assert.ok(parts[1].endsWith(p(50)));
  assert.equal(partsOf(p(100)).length, 1);
});

test("proofHolds: a verbatim quote counts, a made-up one does not", () => {
  const material = "### Characters/Lena\n**Appearance:** Thin, with dark hair often tied back. She wears a worn red scarf.\n\n[01 Arrival] There was a bed with a blue blanket, a desk with a drawer that didn\u2019t close.";
  assert.equal(proofHolds("She wears a worn red scarf.", material), true);
  assert.equal(proofHolds("a desk with a drawer that didn't close", material), true);       // curly vs straight quote
  assert.equal(proofHolds("Thin, with dark hair ... worn red scarf", material), true);       // stitched with ...
  assert.equal(proofHolds("Lena has green eyes and a golden locket", material), false);      // invented canon
  assert.equal(proofHolds("red", material), false);                                          // too short to prove anything
});

test("proofHolds tolerates labels, quote marks and ellipses", () => {
  const material = "### Characters/the Gardener\n**Relationships:** Tessa; a grown daughter who thinks he builds windmills.\n**Arc:** From a silent presence on the board to the one who knows too much.";
  assert.equal(proofHolds("the Gardener: 'A grown daughter who thinks he builds windmills'", material), true);
  assert.equal(proofHolds("Relationships: ... grown daughter who thinks he builds windmills", material), true);
  assert.equal(proofHolds("the fourth man: 'Arc: From a silent presence on the board'", material), true);
  assert.equal(proofHolds("the Gardener: 'A grown daughter who has a golden retriever'", material), false);
});

test("withoutFlipFlops: an edit that puts back what a repair removed is held back", () => {
  const before = [normalizeForProof('"The Gardener."')];
  const r = withoutFlipFlops([
    { quote: 'He smiled a little. "The Warden."', replacement: 'He smiled a little. "The Gardener."' },
    { quote: "It rained.", replacement: "It poured down on the whole town." },
  ], before);
  assert.equal(r.contested, 1);
  assert.equal(r.keep.length, 1);
  assert.equal(r.keep[0].quote, "It rained.");
});

test("touchesInserted: an issue on text a repair just wrote goes to the author", () => {
  const inserted = [normalizeForProof('He smiled a little. "The Warden."')];
  const hit = touchesInserted([{ quote: "\u201cThe Warden.\u201d" }, { quote: "It rained all day long." }], inserted);
  assert.equal(hit.length, 1);
  assert.equal(touchesInserted([{ quote: "ok" }], inserted).length, 0);
});

test("validConflicts keeps only conflicts whose both sides quote the notes", () => {
  const notes = "### Characters/Tessa\nTessa is ten years old.\n\n### Chapter 43 summary\nShe is eleven now and was ten when the ship crashed.";
  const good = { topic: "Tessa's age", a: { claim: "Tessa is ten", where: "bible", quote: "Tessa is ten years old." }, b: { claim: "Tessa is eleven", where: "ch 43", quote: "She is eleven now" }, question: "How old is Tessa?" };
  const invented = { topic: "x", a: good.a, b: { claim: "Tessa has a dog", where: "ch 9", quote: "Tessa owns a grey dog called Pip." }, question: "?" };
  const same = { topic: "y", a: good.a, b: { ...good.a }, question: "?" };
  const r = validConflicts([good, invented, same, { ...good }], notes);
  assert.equal(r.length, 1);
  assert.equal(r[0].topic, "Tessa's age");
  assert.equal(r[0].certain, true);
  assert.equal(validConflicts([{ ...good, certain: false }], notes)[0].certain, false);
});

test("relatedEvidence only uses chapters before the one being reviewed", () => {
  const filler = Array.from({ length: 60 }, (_, i) => `On day ${i} the people of the town walked along the harbour road and talked about nothing in particular.`).join(" ");
  const corpus = buildCorpus([
    { name: "01", text: filler },
    { name: "02", text: `${filler} The lamp room smelled of paraffin and cold iron.` },
    { name: "03", text: filler },
  ]);
  const q = "The lamp room smelled of burnt sugar.";
  assert.equal(relatedEvidence(corpus, q, 40, 9000, 1), "");                  // chapter 02 is not "earlier" than chapter 02
  assert.match(relatedEvidence(corpus, q, 40, 9000, 3), /^\[02\] The lamp room smelled of paraffin/);
});
