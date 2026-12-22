import { test } from "node:test";
import assert from "node:assert/strict";
import { chapterLabels, curlyQuotes, hashId, separateBreaks, inline, parseChapter, typographic, wordCount } from "../src/book.ts";

test("inline: bold, italic, both, links, snake_case", () => {
  assert.deepEqual(inline("She *never* said **that**."), [{ text: "She " }, { text: "never", i: true }, { text: " said " }, { text: "that", b: true }, { text: "." }]);
  assert.deepEqual(inline("a _quiet_ word"), [{ text: "a " }, { text: "quiet", i: true }, { text: " word" }]);
  assert.deepEqual(inline("my_file_name"), [{ text: "my_file_name" }]);
  assert.deepEqual(inline("***loud***"), [{ text: "loud", b: true, i: true }]);
  assert.deepEqual(inline("see [[Lena|her]] and [[Ines]] %%note%%"), [{ text: "see her and Ines " }]);
  assert.deepEqual(inline("2 * 3 = 6"), [{ text: "2 * 3 = 6" }]);
});

test("parseChapter: title, prose, scene breaks; skips frontmatter, plan callout, comments, code", () => {
  const doc = ["---", "chapter: 1", "summary: x", "---", "# The Cold Coast", "", "> [!plan]- Chapter plan", "> She arrives.", "> - beat", "",
    "First *paragraph*.", "Second line is its own paragraph.", "", "---", "", "After the break.", "%%", "hidden", "%%", "```", "code", "```", "## A heading", "End.", "", "***"].join("\n");
  const c = parseChapter(doc, "01 The Cold Coast.md");
  assert.equal(c.title, "The Cold Coast");
  assert.deepEqual(c.blocks.map((b) => b.type), ["p", "p", "break", "p", "h", "p"]);
  assert.deepEqual(c.blocks[0], { type: "p", runs: [{ text: "First " }, { text: "paragraph", i: true }, { text: "." }] });
  assert.equal(parseChapter("Just text.", "03 The Diary.md").title, "The Diary");
  assert.equal(wordCount({ meta: {}, chapters: [c] }), 12);
});

test("typographic quotes and dashes", () => {
  assert.equal(typographic(`"I don't know," she said -- 'maybe'...`), "“I don’t know,” she said — ‘maybe’…");
});

test("typographic: apostrophes at the start of a word, quotes inside quotes", () => {
  assert.equal(typographic(`'Tis the '90s, get 'em.`), "’Tis the ’90s, get ’em.");
  assert.equal(typographic(`"'Go,' he said," she told me.`), "“‘Go,’ he said,” she told me.");
  assert.equal(typographic(`'"Go," he said,' she told me.`), "‘“Go,” he said,’ she told me.");
  assert.equal(curlyQuotes(`"a" 'b'`).length, 7);
});

test("separateBreaks: stuck scene breaks get their own line, ordinary stars stay", () => {
  assert.deepEqual(separateBreaks("* * * I do not know."), ["* * *", "I do not know."]);
  assert.deepEqual(separateBreaks("The end. * * *"), ["The end.", "* * *"]);
  assert.deepEqual(separateBreaks("One. * * * Two."), ["One.", "* * *", "Two."]);
  assert.deepEqual(separateBreaks("One. * * * * * * Two."), ["One.", "* * *", "Two."]);
  assert.deepEqual(separateBreaks("* * * * * *"), ["* * *"]);
  for (const s of ["* * *", "***", "***loud*** noise", "a ***loud*** noise", "2 * 3 * 4", "* item", ""]) assert.deepEqual(separateBreaks(s), [s]);
  assert.deepEqual(parseChapter("# T\n\nA.\n\n* * * B.", "x.md").blocks.map((b) => b.type), ["p", "break", "p"]);
});

test("chapterLabels: language, prologue and epilogue, titles that say it already", () => {
  assert.deepEqual(chapterLabels(["Prologue", "The Crash", "Chapter 2: Fire", "Chapter and Verse", "Epilogue: The Stars"], "en"), ["", "Chapter 1", "", "Chapter 3", ""]);
  assert.deepEqual(chapterLabels(["Prologo", "Il mare"], "it-IT"), ["", "Capitolo 1"]);
  assert.deepEqual(chapterLabels(["Uno"], "xx"), ["1"]);
});

test("hashId: stable, different per book, UUID shape", () => {
  assert.equal(hashId("A"), hashId("A")); assert.notEqual(hashId("A"), hashId("B"));
  assert.match(hashId("A"), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
});
