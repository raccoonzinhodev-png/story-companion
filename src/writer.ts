// Writes the chapters the author asks for: draft, line edit, two audits with repairs, record; and reads the finished book as a whole.
import { App, TFile, TFolder } from "obsidian";
import type { AiClient } from "./ai";
import type { ChapterText } from "./bookcheck";
import { scrubNotes } from "./bookcheck";
import { chapterRange } from "./context";
import { Settings } from "./settings";
import { StoryContext, chapterFiles, contextText, propertiesOf, storyContext } from "./story";
import { endingOf, styleChecks, turnBreaks, usedBefore } from "./style";
import { sameQuotes, cut, dropConflicting, editsOf, findQuote, fitQuote, joinTalk, obj, objs, proseOnly, str, strs, tidyProse, wordsIn } from "./text";
import { Entry, Violation, ageTable, applyEdits, localChecks, mentioned, nameHints, proofHolds } from "./verify";
import * as W from "./writerprompts";

export interface Drafted { text: string; left: Violation[]; checked: boolean; summary: string; endState: string; threads: string[]; facts: { subject: string; kind: string; fact: string }[]; }
export interface BookEdit { path: string; name: string; quote: string; replacement: string; }
export interface BookIssue { problem: string; proof: string; edits: BookEdit[]; }

/** Everything the requests about one chapter share. The order matters: what stays the same from chapter to chapter comes first, so it is served from the cache. */
export interface Material { block: string; ctx: StoryContext; previous: string; earlier: ChapterText[]; threads: string[]; }

const ROUNDS = 2;          // a third look mostly invents small things to change

export class Writer {
	constructor(private app: App, private ai: AiClient, private settings: Settings, private entries: (root: TFolder, except: TFile | null) => Promise<Entry[]>) {}

	private ask(material: string, task: string, maxTokens: number, think?: "low" | "high", mustThink = false) {
		return this.ai.json(W.STORY_SYSTEM, `${material}\n\n==========\n\n${task}`, { maxTokens, temperature: 0.2, patient: true, think, mustThink }).then(obj);
	}

	/** A plan from the author's idea, then a second look that closes its holes. A second look that fails never costs the author the first plan. */
	async plan(idea: string, step?: (m: string) => void): Promise<{ plan: Record<string, unknown>; fixed: string[] }> {
		const lang = this.settings.feedbackLanguage, words = this.settings.chapterWords || 2500;
		const first = obj(await this.ai.json(W.planStoryPrompt(lang, words), idea, { maxTokens: 24000, temperature: 0.7, patient: true }));
		const n = objs(first.chapters).length;
		if (!n) throw new Error("The plan came back without chapters. Please try again.");
		step?.("Checking the plan for holes: dates, clues, who knows what…");
		try {
			const res = obj(await this.ai.json(W.checkPlanPrompt(words), `${idea}\n\nTHE PLAN:\n${JSON.stringify(first, null, 1)}`, { maxTokens: 28000, temperature: 0.3, patient: true, think: "high" }));
			const better = obj(res.plan);
			if (objs(better.chapters).length === n && objs(better.characters).length) return { plan: { ...first, ...better }, fixed: strs(res.problems).filter(Boolean) };
		} catch (e) { console.warn("Story Companion: the plan check could not run:", (e as Error).message); }
		return { plan: first, fixed: [] };
	}

	async material(root: TFolder, file: TFile, text: string): Promise<Material> {
		const ctx = await storyContext(this.app, root, file, text, true);
		const files = chapterFiles(this.app, root);
		const earlier: ChapterText[] = [];
		let threads: string[] = [], end = "";
		for (const f of files) {
			if (f.path === file.path) break;
			const p = proseOnly(await this.app.vault.read(f)).trim();
			if (!p) continue;
			const fm = await propertiesOf(this.app, f);
			earlier.push({ name: f.basename, title: f.basename, text: p, path: f.path });
			threads = strs(fm["open-threads"]); end = str(fm["end-state"]).trim();
		}
		const line = this.app.vault.getAbstractFileByPath(`${root.path}/Story Bible/Timeline.md`);
		const ages = line instanceof TFile ? ageTable((await this.entries(root, null)).filter((e) => e.kind === "Characters"), await this.app.vault.read(line)) : "";
		const from = chapterRange(earlier.map((c) => c.text.length), contextText());
		const last = earlier[earlier.length - 1];
		const block = [
			ctx.overview && `STORY OVERVIEW:\n${ctx.overview}`,
			ctx.outline && `THE PLANS OF ALL CHAPTERS:\n${ctx.outline}`,
			from > 0 && `SUMMARIES OF THE EARLIEST CHAPTERS:\n${ctx.earlier}`,
			earlier.length > from ? `THE BOOK SO FAR (full text):\n${earlier.slice(from).map((c) => `=== ${c.name} ===\n${c.text}`).join("\n\n")}` : "",
			ctx.bible && `STORY BIBLE:\n${ctx.bible}`,
			ages && `HOW OLD EVERYBODY WAS, worked out from the bible (give or take a year):\n${ages}`,
			end && `WHERE THE LAST CHAPTER ("${last.name}") LEFT THINGS: ${end}`,
			threads.length ? `OPEN SETUPS (promises already made to the reader):\n${threads.map((t) => `- ${t}`).join("\n")}` : "",
			ctx.plan && `THE PLAN OF THE CHAPTER IN HAND, "${file.basename}":\n${ctx.plan}`,
		].filter(Boolean).join("\n\n");
		return { block, ctx, previous: last?.text ?? "", earlier, threads };
	}

	async draft(root: TFolder, file: TFile, noteText: string, step?: (m: string) => void): Promise<Drafted> {
		const m = await this.material(root, file, noteText);
		const words = this.settings.chapterWords || 2500;
		const write = async (extra = "") => tidyProse(scrubNotes(await this.ai.text(W.STORY_SYSTEM, `${m.block}\n\n==========\n\n${W.draftPrompt(file.basename, words)}${extra}`,
			{ maxTokens: Math.round(words * 3) + 3000, temperature: 0.8, patient: true, think: "high" })).text);
		let text = await write();
		const count = wordsIn(text);
		if (count < Math.min(words * 0.5, 600)) {
			const again = await write(`\n\nYour last try was only ${count} words. Write the complete chapter, every beat of the plan as a full scene.`);
			if (again.length > text.length) text = again;
		}
		if (text.length < 200) throw new Error(`The AI didn't return any chapter text for ${file.basename}. This can happen when the plan has a sensitive scene. Try again, or change the plan a little.`);

		step?.(`Editing ${file.basename} line by line…`);
		text = await this.lineEdit(m, text);

		let left: Violation[] = [], checked = false;
		if (this.settings.verifyDrafts) ({ text, left, checked } = await this.settle(root, file, m, text, step));
		text = joinTalk(sameQuotes(text, m.previous));
		step?.(`Recording ${file.basename}…`);
		const rec = await this.record(m, file, text);
		return { text, left, checked, ...rec };
	}

	/** What only repeats or decorates goes; no facts change. When it can't run, the text stays as it is. */
	private async lineEdit(m: Material, text: string): Promise<string> {
		const found = [...styleChecks(text, endingOf(m.previous)), ...usedBefore(text, m.earlier)].slice(0, 30);
		try {
			const res = await this.ask(m.block, `${W.linePrompt(found.map((h) => `- ${h.quote ? `"${h.quote}": ` : ""}${h.problem}`).join("\n"))}\n\nNEW CHAPTER:\n${text}`, 7000);
			const r = applyEdits(text, editsOf(res.edits).slice(0, 25).map((e) => ({ quote: str(e.quote), replacement: str(e.replacement) })), findQuote);
			const next = tidyProse(scrubNotes(r.text).text);
			return next.length > text.length * 0.8 ? next : text;            // an editor who cuts a fifth of the chapter misunderstood the job
		} catch (e) { console.warn("Story Companion: the line edit could not run:", (e as Error).message); return text; }
	}

	/** Audit, repair, audit again, until both readers are content (or the rounds are used up). What stays open is returned, never hidden. */
	private async settle(root: TFolder, file: TFile, m: Material, start: string, step?: (m: string) => void): Promise<{ text: string; left: Violation[]; checked: boolean }> {
		let text = start;
		const dismissed: string[] = [];
		for (let round = 1; ; round++) {
			step?.(round > 1 ? `Checking ${file.basename} again (round ${round})…` : `Checking ${file.basename} for mistakes…`);
			let issues: Violation[];
			try { issues = [...await this.audit(root, file, m, text, dismissed), ...this.unclearTalk(text, dismissed)]; }
			catch (e) {
				return round > 1 ? { text, left: [], checked: true }          // it was checked and repaired once; only the extra look failed
					: { text, left: [{ quote: "", problem: `The check could not run (${(e as Error).message}). Run "Check this chapter's continuity" yourself.`, source: "", certainty: "ai", unchecked: true }], checked: false };
			}
			if (!issues.length) return { text, left: [], checked: true };
			step?.(`Fixing ${issues.length} thing${issues.length === 1 ? "" : "s"} in ${file.basename}…`);
			let open = issues;
			try {
				const r = await this.repair(m, file, text, issues);
				text = r.text; open = r.open;
				dismissed.push(...r.dismissed.map((v) => v.problem));
			} catch (e) { console.warn("Story Companion: the repair could not run:", (e as Error).message); return { text, left: issues, checked: false }; }
			open = open.filter((v) => !v.minor);          // tried, and not worth a warning to the author
			if (round >= ROUNDS) {
				// the last repair is looked at too, but only for talk that no longer fits what was changed; what stayed open gets its second chance here
				try {
					const last = [...open, ...await this.audit(root, file, m, text, dismissed, "talk"), ...this.unclearTalk(text, dismissed)];
					if (last.length) { const r = await this.repair(m, file, text, last); text = r.text; open = r.open.filter((v) => !v.minor); }
				} catch (e) { console.warn("Story Companion: the last look could not run:", (e as Error).message); }
				return { text, left: open, checked: !open.length };
			}
		}
	}

	/** Counted by software, judged by the repair: talk in which a line goes to the wrong person. */
	private unclearTalk(text: string, dismissed: string[]): Violation[] {
		return turnBreaks(text).map((t): Violation => ({ quote: t.quote, source: "", certainty: "ai", minor: true,
			problem: `In this talk the turns don't add up: counting from the last named speaker, the line before this one would be ${t.who}'s, and this one is ${t.who}'s too. Somebody has two paragraphs in a row and nothing shows it. The lines: ${t.lines.map((l) => `[${l.replace(/\s+/g, " ").slice(0, 110)}]`).join(" ")}`,
			fix: "find the two paragraphs in a row that one person says, and join them into one paragraph, or give one of them a short 'said ...' or a small action of the speaker" })).filter((v) => !dismissed.includes(v.problem)).slice(0, 5);
	}

	private async repair(m: Material, file: TFile, text: string, issues: Violation[]): Promise<{ text: string; open: Violation[]; dismissed: Violation[] }> {
		const list = issues.map((v, i) => `${i + 1}. ${v.quote ? `PASSAGE: ${v.quote}\n   ` : ""}PROBLEM: ${v.problem}${v.proof ? `\n   ESTABLISHED${v.source ? ` (${v.source})` : ""}: ${v.proof}` : ""}${v.fix ? `\n   SUGGESTED: ${v.fix}` : ""}`).join("\n");
		const res = await this.ask(m.block, `${W.repairPrompt(this.settings.feedbackLanguage)}\n\nPROBLEMS:\n${list}\n\nCHAPTER "${file.basename}":\n${text}`, 9000, "low");          // the judge of what the quick readers reported: it thinks before it changes anything
		const edits = editsOf(res.edits).map((e) => ({ n: Number(e.n), ...fitQuote(text, str(e.quote), str(e.replacement)) }));
		const dismissedNo = new Set(objs(res.dismissed).map((d) => Number(d.n)));
		const usable = edits.filter((e) => e.quote.trim() && findQuote(text, e.quote));
		const r = applyEdits(text, usable, findQuote);
		const fixedNo = new Set(usable.filter((e) => r.done.includes(e)).map((e) => e.n));          // an edit that lay across another one was not made
		const dismissed = issues.filter((_, i) => dismissedNo.has(i + 1) && !fixedNo.has(i + 1));
		return { text: tidyProse(scrubNotes(r.text).text), dismissed, open: issues.filter((_, i) => !fixedNo.has(i + 1) && !dismissedNo.has(i + 1)) };
	}

	/** Five independent readings: the facts against everything established, whether the chapter makes sense by itself, who has been told what, the state of every object, and what people remember (one of the last three alone with `only`). Only located problems whose proof is real. */
	async audit(root: TFolder, file: TFile, m: Material, text: string, dismissed: string[] = [], only?: "talk" | "objects" | "recall"): Promise<Violation[]> {
		const lang = this.settings.feedbackLanguage;
		const entries = await this.entries(root, file);
		const local = [...localChecks(text, mentioned(entries, text).filter((e) => e.kind === "Characters")), ...nameHints(text, entries)];
		const skip = dismissed.length ? `\nALREADY LOOKED INTO AND FOUND TO BE FINE (don't report these again):\n${dismissed.map((d) => `- ${d}`).join("\n")}\n` : "";
		const hints = local.length ? `\n\nSOFTWARE NOTICED (may be fine, look into each):\n${local.map((v) => `- "${v.quote}": ${v.problem}`).join("\n")}` : "";
		const chapter = `\n\nCHAPTER TO CHECK, "${file.basename}":\n${text}`;
		const read = (prompt: string) => this.ask(m.block, prompt + chapter, 6000);
		const readers = only && only !== "talk" ? [] : [read(W.talkPrompt(lang, skip))];
		if (!only) readers.push(read(W.factsPrompt(lang, skip) + hints), read(W.sensePrompt(lang, skip)));
		if ((!only || only === "objects") && m.earlier.length) readers.push(this.compared(m.block, chapter, dismissed, W.objectsPrompt(), (l) => W.judgeObjectsPrompt(lang, l)));
		if ((!only || only === "recall") && m.earlier.length) readers.push(this.compared(m.block, chapter, dismissed, W.recallPrompt(), (l) => W.judgeRecallPrompt(lang, l), true));
		const answers = await Promise.all(readers);          // one reader failing fails the check: half a check must never count as a passed one
		const out: Violation[] = [];
		const material = `${m.block}\n${text}`;
		const foundBy = new Map<Violation, number>();
		for (const [reader, e] of answers.flatMap((a, i) => objs(a.issues).map((x) => [i, x] as const))) {
			const { quote, replacement: fix } = fitQuote(text, str(e.quote).trim(), str(e.fix)), problem = str(e.problem).trim(), proof = str(e.proof);
			if (!problem || !quote || !findQuote(text, quote)) continue;                      // a passage that isn't in the chapter is a made-up mistake
			if (proof.trim() && !proofHolds(proof, material)) continue;                       // so is one with a made-up proof
			if (!proof.trim() && /^(fact|place|object|time|knowledge)$/.test(str(e.type))) continue;
			const at = findQuote(text, quote) as [number, number];
			const same = out.find((o) => { const r = findQuote(text, o.quote); return !!r && r[0] < at[1] && r[1] > at[0]; });
			if (same) { if (foundBy.get(same) !== reader) same.both = true; continue; }          // two readers stopped at the same place
			const v: Violation = { quote, problem, source: str(e.source), certainty: "ai", fix, proof };
			foundBy.set(v, reader);
			out.push(v);
		}
		return out;
	}

	/**
	 * What state every object was left in and how it appears here, or how a scene went and how it is remembered (collected without thinking), then whether the two can be the same thing
	 * (thought about, over the short list alone): one request that has to do both gets the second wrong.
	 */
	private async compared(block: string, chapter: string, dismissed: string[], collect: string, judgeBy: (list: string) => string, around = false): Promise<Record<string, unknown>> {
		const seen = objs((await this.ask(block, collect + chapter, 6000)).objects).filter((o) => str(o.before).trim() && strs(o.here).length).slice(0, 12);
		const near = (h: string) => { const r = findQuote(chapter, h); return r ? `\n   AROUND: ${chapter.slice(Math.max(0, r[0] - 450), r[1] + 200).replace(/\s*\n\s*/g, " / ")}` : ""; };
		const line = (o: Record<string, unknown>, i: number) => `${i + 1}. ${str(o.object)}\n   BEFORE: ${str(o.before)}\n   HERE: ${strs(o.here).map((h) => `"${h}"`).join(" / ")}${around ? near(strs(o.here)[0]) : ""}\n   BETWEEN: ${str(o.between).trim() || "nothing"}`;
		const skip = dismissed.length ? `\n\nAlready looked into and found to be fine:\n${dismissed.map((d) => `- ${d}`).join("\n")}` : "";
		const proven = (p: string) => (p.trim() && proofHolds(p, `${block}\n${chapter}`) ? p : "");
		const judge = async (part: Record<string, unknown>[]): Promise<Record<string, unknown>[]> => {
			if (!part.length) return [];
			try {
				const res = await this.ask("", judgeBy(part.map(line).join("\n") + skip), 6000, "low", true);
				return objs(res.mistakes).map((x) => ({ type: "state", quote: str(x.quote), problem: str(x.problem), fix: str(x.fix), source: "", proof: proven(str(part[Number(x.n) - 1]?.proof)) }));
			} catch (e) {
				if ((e as Error).name !== "CutOff") throw e;          // it thought itself out of room: half the list each, and an object it can't settle even alone is left as it is
				if (part.length === 1) return [];
				const half = Math.ceil(part.length / 2);
				return (await Promise.all([judge(part.slice(0, half)), judge(part.slice(half))])).flat();
			}
		};
		return { issues: (await Promise.all([judge(seen.slice(0, 6)), judge(seen.slice(6))])).flat() };
	}

	/** Summary, end state, open threads and new facts, read from the final text. Empty when the AI can't be reached. */
	private async record(m: Material, file: TFile, text: string): Promise<Pick<Drafted, "summary" | "endState" | "threads" | "facts">> {
		try {
			const res = await this.ask(m.block, `${W.recordPrompt(this.settings.feedbackLanguage)}\n\nFINAL CHAPTER "${file.basename}":\n${text}`, 3500, "low");
			const facts = objs(res.facts).map((f) => ({ subject: str(f.subject).trim(), kind: str(f.kind, "world"), fact: str(f.fact).trim() })).filter((f) => f.subject && f.fact);
			return { summary: str(res.summary).trim(), endState: str(res.endState).trim(), threads: strs(res.threads).filter(Boolean).slice(0, 12), facts: dropConflicting(facts, strs(res.conflicts)).slice(0, 8) };
		} catch { return { summary: "", endState: "", threads: [], facts: [] }; }
	}

	/** Keep what the book really gets wrong. A real problem with a doubtful cure keeps no edits: the author decides. */
	private async confirm(block: string, found: BookIssue[]): Promise<BookIssue[]> {
		const batches: BookIssue[][] = [];
		for (let i = 0; i < found.length; i += 4) batches.push(found.slice(i, i + 4));          // a few at a time, so there is room to think each one through
		return (await Promise.all(batches.map(async (part) => {
			const out: BookIssue[] = [];
			const list = part.map((p, k) => `${k + 1}. ${p.problem}${p.edits.map((e) => `\n   CHANGE in "${e.name}": "${e.quote}" -> "${e.replacement}"`).join("")}`).join("\n");
			let verdicts: Record<string, unknown>[];
			try { verdicts = objs((await this.ask(block, W.confirmBookPrompt(list), 5000, "low", true)).verdicts); }
			catch (e) { console.warn("Story Companion: some reported problems could not be checked, nothing was changed for them:", (e as Error).message); return out; }
			part.forEach((p, k) => {
				const v = verdicts.find((x) => Number(x.n) === k + 1);
				if (v?.real === true) out.push(v.fits === true ? p : { ...p, edits: [] });
			});
			return out;
		}))).flat();
	}

	/**
	 * Read the whole book in one go and report what doesn't fit together, with the edits that settle it.
	 * A book too long for one request is read in overlapping stretches, each with the summaries of everything before it.
	 */
	async readBook(root: TFolder, chapters: (ChapterText & { path?: string })[], handled: string[] = []): Promise<BookIssue[]> {
		const ctx = await storyContext(this.app, root, null);
		const limit = contextText();
		const out: BookIssue[] = [];
		for (let from = 0; from < chapters.length;) {
			let to = from, size = 0;
			while (to < chapters.length && (to === from || size + chapters[to].text.length <= limit)) size += chapters[to++].text.length;
			const part = chapters.slice(from, to);
			const text = part.map((c) => `=== ${c.name} ===\n${c.text}`).join("\n\n");
			const block = [ctx.overview && `STORY OVERVIEW:\n${ctx.overview}`, from > 0 && `SUMMARIES OF THE CHAPTERS BEFORE:\n${cut(ctx.earlier, 45000)}`, `${part.length === chapters.length ? "THE WHOLE BOOK" : `CHAPTERS ${from + 1} TO ${to} OF ${chapters.length}`}:\n${text}`].filter(Boolean).join("\n\n");
			const skip = handled.length ? `\nALREADY SETTLED (don't raise these again):\n${handled.slice(-40).map((h) => `- ${h}`).join("\n")}` : "";
			const found: BookIssue[] = [];
			const reads = await Promise.all(W.BOOK_LENSES.map((lens) => this.ask(block, W.wholeBookPrompt(this.settings.feedbackLanguage, skip, lens), 8000)));
			for (const e of reads.flatMap((r) => objs(r.issues))) {
				const problem = str(e.problem).trim();
				if (!problem || !proofHolds(str(e.proof), block)) continue;
				const edits: BookEdit[] = [];
				for (const x of editsOf(e.edits)) {
					const quote = str(x.quote), want = str(x.chapter).replace(/^=+\s*|\s*=+$/g, "").trim();
					const c = part.find((p) => p.name === want && findQuote(p.text, quote)) ?? part.find((p) => findQuote(p.text, quote));
					if (!c || !quote.trim() || quote === str(x.replacement)) continue;
					edits.push({ path: c.path ?? "", name: c.name, quote, replacement: scrubNotes(str(x.replacement)).text });
				}
				if (edits.length && found.some((o) => o.edits.some((x) => x.path === edits[0].path && x.quote === edits[0].quote))) continue;
				found.push({ problem, proof: str(e.proof), edits });
			}
			out.push(...await this.confirm(block, found));
			if (to >= chapters.length) break;
			from = Math.max(from + 1, to - 2);
		}
		return out;
	}
}
