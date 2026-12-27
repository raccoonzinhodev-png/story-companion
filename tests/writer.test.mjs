import { test } from "node:test";
import assert from "node:assert/strict";
import { lenientJson, parseJsonLoose, joinTalk, plainSubject, renameLines, sameEntry, sameQuotes, tidyProse } from "../src/text.ts";
import { chapterRange } from "../src/context.ts";
import { usedBefore } from "../src/style.ts";

test("lenientJson: the slips models really make", () => {
	assert.deepEqual(lenientJson('{\n "name": "Elias",\n "age": 62 (at time of death)",\n "x": 1\n}'), { name: "Elias", age: "62 (at time of death)", x: 1 });
	assert.deepEqual(lenientJson('{"age": 68",\n "b": "c"}'), { age: 68, b: "c" });
	assert.deepEqual(lenientJson('{"a": "He said "yes", and left.", "b": ["one "two" three", "four",], "c": true,}'), { a: 'He said "yes", and left.', b: ['one "two" three', "four"], c: true });
	assert.deepEqual(lenientJson('{"a": "line one\nline two" "b": 2}'.replace('" "b"', '",\n"b"')), { a: "line one\nline two", b: 2 });
	assert.deepEqual(lenientJson('{"a": "x"\n "b": "y"}'), { a: "x", b: "y" });
});

test("lenientJson: valid JSON is read the same, half a reply is refused", () => {
	const v = { a: 'q "x", y', b: [1, -2.5, null, false, { c: [] }], d: "é \n \\ /", e: {} };
	assert.deepEqual(lenientJson(JSON.stringify(v)), v);
	assert.deepEqual(lenientJson(JSON.stringify(v, null, 2)), v);
	assert.equal(lenientJson('{"edits":[{"quote":"abc","replacement":"de'), null);
	assert.equal(lenientJson('{"edits":[{"quote":"abc"}'), null);
	assert.throws(() => parseJsonLoose("no json here"));
});

test("tidyProse: one paragraph per line, breaks alike, no heading", () => {
	assert.equal(tidyProse('# Chapter 3\n\n"Yes," she said.\n"No," he said.\n\n\n***\n\nLater.\n* * *'), '"Yes," she said.\n\n"No," he said.\n\n* * *\n\nLater.');
	assert.equal(tidyProse("```\nText.\n```"), "Text.");
	assert.equal(tidyProse("**Bold** start stays."), "**Bold** start stays.");
});

test("chapterRange: everything if it fits, otherwise from a multiple of five, the last chapter always", () => {
	assert.equal(chapterRange([10, 10, 10], 30), 0);
	assert.equal(chapterRange(Array(12).fill(10), 75), 5);
	assert.equal(chapterRange(Array(12).fill(10), 25), 10);
	assert.equal(chapterRange([10, 10, 99], 5), 2);
	assert.equal(chapterRange([], 5), 0);
});

test("usedBefore finds a phrase from an earlier chapter, not common words", () => {
	const earlier = [{ name: "01 A", text: "The sky over the harbour was the colour of an old coin. She went to the end of the road." }];
	const r = usedBefore("By evening the sky over the harbour was the colour of an old coin again. She went to the end of the road.", earlier);
	assert.equal(r.length, 1);
	assert.equal(usedBefore("Teo stamped the snow from his boots.", [{ name: "02 B", text: "He stamped the snow from his boots and smiled." }]).length, 1);
	assert.match(r[0].problem, /01 A/);
});

test("renameLines: every mention, whole words only, equal lines apart, never the author's idea", () => {
	const text = "'Vesna.'\nVesna Molnar saw Vesna's lamp.\n'Vesna.'\nVesnaly\n## My original idea\nVesna";
	const r = renameLines(text, [{ from: "Vesna", to: "Irena" }, { from: "Vesna Molnar", to: "Irena Moss" }]);
	assert.deepEqual(r.map((x) => x.replacement), ["'Irena.'", "Irena Moss saw Irena's lamp.", "'Irena.'"]);
	assert.deepEqual(r.map((x) => text.slice(x.at, x.at + x.quote.length)), r.map((x) => x.quote));
});

test("renameLines: in a line another change rewrites, only the mentions outside it", () => {
	const text = "Vesna sat. Vesna rose.";
	assert.deepEqual(renameLines(text, [{ from: "Vesna", to: "Irena" }], [[0, 10]]), [{ quote: "Vesna", replacement: "Irena", at: 11 }]);
	assert.deepEqual(renameLines(text, []), []);
});

test("sameQuotes: a chapter gets the marks of the one before it", () => {
	const curly = "“It’s late,” she said. “Don’t.” (“No.”)", straight = '"It\'s late," she said. "Don\'t." ("No.")';
	assert.equal(sameQuotes(curly, 'He said "yes".'), straight);
	assert.equal(sameQuotes(curly, ""), straight);
	assert.equal(sameQuotes(straight, "“Yes,” he said."), curly);
	assert.equal(sameQuotes("«Vieni», disse. L’ora.", "«Sì», disse. L'altra."), "«Vieni», disse. L'ora.");
});

test("sameEntry: one note per person and place", () => {
	const people = ["Nora Quill", "Elias Quill", "Dr. Paul Alder", "the minister"];
	assert.equal(sameEntry(people, "Nora", true), "Nora Quill");
	assert.equal(sameEntry(people, "Dr. Alder", true), "Dr. Paul Alder");
	assert.equal(sameEntry(people, "Quill", true), null);          // two of them: never guess
	assert.equal(sameEntry(people, "the minister's wife", true), null);
	assert.equal(sameEntry(["Bridge", "Sanatorium"], "the bridge", false), "Bridge");
	assert.equal(sameEntry(["Bridge", "Sanatorium"], "the sanatorium (Alder Sanatorium)", false), "Sanatorium");
	assert.equal(sameEntry(["Bridge Street"], "the bridge", false), null);
});

test("plainSubject: a path or label from the AI is not part of the name", () => {
	assert.equal(plainSubject("Characters/Nora Quill"), "Nora Quill");
	assert.equal(plainSubject("Story Bible: Places: The Mill"), "The Mill");
	assert.equal(plainSubject("[[Nora]]"), "Nora");
	assert.equal(plainSubject("Placement Office"), "Placement Office");
});

test("joinTalk: one speech broken in two is joined, separate speeches and other marks stay", () => {
	assert.equal(joinTalk("'Then that's a plan.' 'He tells you the hour.' She went."), "'Then that's a plan. He tells you the hour.' She went.");
	assert.equal(joinTalk("\u201cNo.\u201d \u201cYes.\u201d"), "\u201cNo. Yes.\u201d");
	for (const same of ["'No.'\n\n'Yes.'", "'No,' she said. 'Yes.'", "the boys' 'Yes' was loud", "He read 'A' and 'B'."]) assert.equal(joinTalk(same), same);
});
