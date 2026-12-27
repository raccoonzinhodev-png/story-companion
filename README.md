# Story Companion (Obsidian plugin)

**Catch the continuity mistakes in your novel before your readers do.** Story Companion reads a chapter against your story bible and your earlier chapters and shows you what doesn't fit: the eyes that changed colour, the burned letter that is back on the table, the postman who knows what nobody told him.

![Three continuity mistakes found in a short chapter, and one of them fixed with a tap](https://raw.githubusercontent.com/raccoonzinhodev-png/story-companion/HEAD/docs/continuity-demo.gif)

*A real check of a short demo story with three mistakes planted in it. The waiting time is cut out.*

**You write; it suggests.** Every problem comes with the reason, where the clash is, and a fix you can apply or ignore. Your chapters are never changed on their own.

It's free. The AI features use your own DeepSeek key (you pay DeepSeek for what you use) or an AI running on your own computer. No account, no ads, no tracking.

## What it does
**Keep the story straight**
- **Check continuity.** One tap on the open chapter. It looks for facts that changed, objects in the wrong state, people who know too much, wrong ages and dates, and events people remember differently from how you wrote them.
- **Review the whole book.** Reads every written chapter against the story bible, the plan and the earlier chapters and lists what contradicts them, plus notes on pacing and loose ends.
- **A story bible that keeps up.** One note per character and place, a timeline and an outline. *Finish chapter* writes a summary and suggests new facts to add.

![A story folder with its bible: characters, places, timeline and outline](https://raw.githubusercontent.com/raccoonzinhodev-png/story-companion/HEAD/docs/story-bible.png)

**Write better**
- **Suggestions as you write**, underlined in the text: spelling, grammar, punctuation, dialogue and clearer wording, each with the reason.
- **Improve a passage** (three rewrites, each explained), **review a chapter**, **ask for ideas**.

**From idea to finished book**
- **Plan a story** from a few lines, or **import a book you already wrote** (PDF, EPUB, Word, Markdown).
- **Export** an EPUB, a print-ready paperback PDF or a Word file, with a **cover drawn by code** (no AI images) and a **marketing pack**.

![The cover designer](https://raw.githubusercontent.com/raccoonzinhodev-png/story-companion/HEAD/docs/cover-designer.png)

## What to expect
It's a careful second reader, not a guarantee. It finds most slips, misses some, and now and then questions a line that is fine, so you always decide. The optional AI chapter drafts are first drafts: in our own tests a short AI-written book still had a few mistakes a reader would notice. Read and edit them before you publish anything.

## All features in detail
- **Plan a story from an idea.** Tell your story in a few lines. It creates a story folder with a story bible (one note per character and place, world rules, timeline, outline), a chapter plan, open questions and ideas. Each chapter note has its plan in a collapsed "plan" box.
- **Import a book you already wrote.** *Import a book I already wrote* (or right-click a PDF, EPUB or DOCX in your vault) reads a PDF, EPUB, Word, Markdown or text file, finds the chapters, and shows them so you can rename, leave out or merge sections before anything is created. You get a story folder with your text untouched. Optionally the AI then reads each chapter once and builds a summary per chapter, the story bible (characters, places, world, timeline), the outline, the open questions and ideas for what comes next, so you can keep writing here. *Build the story bible and chapter summaries from the written chapters* does that step for any story. PDFs made of scanned pictures (no text) and copy-protected EPUBs can't be read. The result from a PDF is a good first cut, not perfect: check the chapter list in the preview.
- **Suggestions as you write.** When you pause, the paragraph you just wrote is checked. Spelling, grammar, punctuation, dialogue and "could be written better" problems are underlined. Tap one to see the fix and why, then Apply or Ignore.
- **Improve a passage.** Select a phrase, paragraph or scene. You get feedback and three different rewrites, each explaining what changed so you learn from it.
- **Review a chapter.** What works, big-picture notes (pacing, clarity, tension...), and passages worth reworking, with one-tap apply.
- **Finish a chapter.** Saves a summary in the chapter's properties (used by later continuity checks) and suggests new facts to add to the bible.
- **Review the whole book.** Reads every written chapter against the story bible, the plan and the earlier chapters, then lists passages that contradict them or could be written better (with a rewrite you can apply, or a note when you must decide), plus big-picture notes on pacing, loose ends and plan drift.
- **Free book checks.** One tap, no AI and no cost: finds leftover notes to the author in the text (and removes them), phrases and sentence openers the book leans on, and chapter titles used twice. Export warns about the same things before it builds the files.
- **Built to save your DeepSeek balance.** The review shows a cost estimate first, skips chapters you haven't edited since the last review, asks for contradictions and real mistakes only unless you turn on wording suggestions, and reads your story bible at DeepSeek's cheaper cached rate. Settings show how much of your usage came from the cache.
- **Ideas.** Ask for what could happen next, a stronger ending, a twist, a subplot...
- **AI chapter drafts (optional).** *Write this chapter with AI* drafts an empty chapter from its plan, the story bible, the earlier chapters and a sample of your own writing. *Write all remaining empty chapters with AI* drafts the rest of the book in order, with a stop button. Every draft is fact-checked against the bible, the earlier chapters and the plan, and the mistakes it finds are repaired before it is saved. It catches most slips, not all: read a draft before you publish it. Chapters with text are never touched. Drafted chapters are tagged `ai-written`, and Export reminds you to declare AI-generated text (and can say so on the copyright page).
- **Answer the open questions.** *Answer the story's open questions* lists the "Questions to decide" from Story.md. Type an answer or pick from suggested ones; answers are saved next to the questions and can update the bible and chapter plans.
- **Ask the AI to change things (on request).** *Ask the AI to change the story* takes an instruction ("Kael is a woman, update everything") for one chapter, the whole book, or the bible, and proposes exact edits you apply one by one or all at once. It can also apply the suggestions of a review or continuity check. Applied notes are backed up first in the story's `Backups` folder.
- **Covers drawn by code, no AI images.** Five styles (night sea, sunrise, minimal, art deco, your own drawing), six palettes, shuffle for variations. Saves an e-book cover (1600 x 2560), an itch.io cover (630 x 500) and a paperback wrap with spine and barcode space.
- **Export.** EPUB 3 (passes EPUBCheck), a print-ready paperback PDF with its fonts embedded (trim sizes 5 x 8, 5.5 x 8.5, 6 x 9, A5; mirrored margins, justified text, page numbers) and DOCX.
- **Marketing pack.** Tagline, blurb, store page, KDP keywords and categories, itch.io tags, launch post, Reddit and social posts, an excerpt, and upload checklists. It never invents reviews or awards.

Full guide: [TUTORIAL.md](TUTORIAL.md) (also created in your vault the first time the plugin runs).

Works on Windows, Mac, Linux, Android and iPhone. Uses your own DeepSeek API key (platform.deepseek.com), or an AI running on your own computer (Ollama, LM Studio or any OpenAI-compatible server; no key needed).

## Privacy, network use and costs
- **Account and payment.** The AI features need an API key from DeepSeek (platform.deepseek.com), a paid service billed by DeepSeek per use. With an AI on your own computer there is no key and no charge, and the text stays on the machine that runs it. The plugin itself is free and has no account, ads or payments of its own. Covers and export work without a key.
- **Network use.** When you use an AI feature (live suggestions, improve, review, continuity, finish chapter, ideas, story planning, importing a book, marketing pack), the text it needs is sent to the API address in the settings (`https://api.deepseek.com` by default; any OpenAI-compatible address can be set). That is the paragraph or selection you're working on and, for chapter-level features, the chapter, your story bible notes and the earlier chapters (their full text for drafting, continuity and the whole-book review, otherwise their summaries). Nothing is sent anywhere else.
- **No telemetry.** The plugin collects no analytics. The usage counter in the settings is counted on your device only.
- **Your key.** It's stored in this vault's plugin data (`.obsidian/plugins/story-companion/data.json`). Don't share that folder.
- **Files.** The plugin only reads and writes notes and files inside your vault (story folders and their `Publish` folder).

- **Support.** Story Companion is free. If it helps you, you can leave a tip at https://ko-fi.com/raccoonzinho. Tips are optional and nothing in the plugin depends on them.

## Install
**From Obsidian:** Settings → Community plugins → Browse → search "Story Companion" → Install → Enable.

**Manually:**
1. In your vault, create the folder `.obsidian/plugins/story-companion/`.
2. Copy `main.js`, `manifest.json` and `styles.css` into it.
3. In Obsidian: Settings → Community plugins → turn off Restricted mode if needed → enable **Story Companion**.
4. Settings → Story Companion → paste your DeepSeek API key (or the address of your local AI) and press **Test**.
5. Command palette (Ctrl/Cmd+P) → "Story Companion: Plan a new story from an idea".

## Development
Run the tools with node directly:
- Build: `node node_modules/typescript/bin/tsc -noEmit -skipLibCheck` then `node esbuild.config.mjs production`
- Tests: `node --test tests/`
- Browser test of live underlines: build `tests/browser/harness.ts` (see the test script) and open `tests/browser/index.html`.
