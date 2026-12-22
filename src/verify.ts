// Fact checking for chapters the AI writes: free local checks plus helpers for the verify -> repair loop.
// No imports, so it is tested in Node.

export interface Entry { name: string; text: string; /** "Characters" or "Places" */ kind?: string; }

export interface Violation {
	quote: string;
	problem: string;
	source: string;
	/** "certain" = software is sure (a colour that contradicts the bible); "hint" = may be a time jump, the AI judges. */
	certainty: "certain" | "hint" | "ai";
	/** The auditor's suggested replacement, passed on to the repair step. */
	fix?: string;
	/** The established text the auditor quoted as proof (checked word for word). */
	proof?: string;
	/** The fact check itself could not run (not a problem in the chapter). */
	unchecked?: boolean;
}

const COLOURS: Record<string, string> = {
	black: "black", brown: "brown", blue: "blue", green: "green", grey: "grey", gray: "grey", hazel: "hazel", amber: "amber",
	blonde: "blond", blond: "blond", red: "red", auburn: "auburn", white: "white", silver: "silver", violet: "violet", golden: "golden", ginger: "red",
};
const COLOUR_RE = Object.keys(COLOURS).join("|");

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "doctor", "prof", "professor", "sir", "lady", "lord", "king", "queen", "prince", "princess", "captain", "commander", "colonel", "general", "major", "sergeant", "lieutenant", "admiral", "director", "detective", "inspector", "officer", "agent", "father", "mother", "sister", "brother", "uncle", "aunt", "old", "young", "saint", "st"]);

/**
 * How a character or place can appear in the prose. "Mara Voss" -> "Mara Voss", "Mara". "Captain Reyes" -> "Captain Reyes", "Reyes".
 * "the Architect" -> "Architect" (never "the", which would match every paragraph).
 */
export function nameForms(name: string): string[] {
	const full = name.replace(/\s*\(.*?\)\s*/g, " ").trim() || name.trim();
	const core = full.replace(/^(?:the|an?)\s+/i, "");
	if (core !== full) return core ? [core] : [full];
	let words = core.split(/\s+/);
	while (words.length > 1 && TITLES.has(words[0].toLowerCase().replace(/\.$/, ""))) words = words.slice(1);
	return [...new Set([full, words.join(" "), words[0].length >= 3 ? words[0] : ""].filter(Boolean))];
}

/** Matches the names as whole words. A capitalized name must be capitalized in the text too ("Shadow" is a person, "shadow" is not). */
export function nameMatcher(name: string): RegExp {
	const alts = nameForms(name).sort((a, b) => b.length - a.length).map((f) => {
		if (/[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(f)) return esc(f);       // scripts written without spaces: no word borders
		const cased = f !== f.toLowerCase();
		const body = cased ? `(?:${esc(f)}|${esc(f.toUpperCase())})` : `[${esc(f[0])}${esc(f[0].toUpperCase())}]${esc(f.slice(1))}`;
		return `(?<![\\p{L}\\p{N}])${body}${f.length >= 4 ? "\\p{Ll}{0,2}" : ""}(?![\\p{L}\\p{N}])`;                 // up to 2 more letters: case endings in other languages
	});
	return new RegExp(alts.join("|"), "gu");
}

/** The colour the bible gives for eyes or hair, if it names exactly one. */
export function bibleColour(text: string, part: "eyes" | "hair"): string | null {
	const found = new Set<string>();
	const re = new RegExp(`\\b(${COLOUR_RE})[ -]${part === "eyes" ? "eyes?" : "hair(?:ed)?"}\\b`, "gi");
	for (let m = re.exec(text); m; m = re.exec(text)) found.add(COLOURS[m[1].toLowerCase()]);
	// "eyes are green" / "hair: brown"
	const re2 = new RegExp(`\\b${part}\\b[^.\\n]{0,12}?\\b(${COLOUR_RE})\\b`, "gi");
	for (let m = re2.exec(text); m; m = re2.exec(text)) found.add(COLOURS[m[1].toLowerCase()]);
	return found.size === 1 ? [...found][0] : null;
}

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const NUM_RE = `\\d{1,3}|${[...ONES, ...Object.keys(TENS)].join("|")}(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?`;

/** "15", "fifteen", "twenty-three" -> a number (NaN if it isn't one). */
export function toNumber(w: string): number {
	const t = w.toLowerCase().trim();
	if (/^\d+$/.test(t)) return Number(t);
	const [a, b] = t.split(/[- ]/);
	if (a in TENS) return TENS[a] + (b ? ONES.indexOf(b) : 0);
	const i = ONES.indexOf(a);
	return i < 0 || b ? NaN : i;
}

/** The age the bible gives (a number), if there is exactly one. */
export function bibleAge(text: string): number | null {
	const fm = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
	const a = /^age:\s*"?(\d{1,3})\b/im.exec(fm) ?? /\bage\b\**:?\**\s*(\d{1,3})\b/i.exec(text);
	return a ? Number(a[1]) : null;
}

/** Sentence containing index i (for the quote of a violation). */
function sentenceAt(text: string, i: number): string {
	let s = i, e = i;
	while (s > 0 && !/[.!?\n]/.test(text[s - 1])) s--;
	while (e < text.length && !/[.!?\n]/.test(text[e])) e++;
	return text.slice(s, Math.min(text.length, e + 1)).trim();
}

/**
 * Free checks that need no AI: a character's eye or hair colour that differs from the bible, and an age stated
 * with a number that differs. Only patterns that clearly tie the detail to the named character are used,
 * so a wrong match is rare.
 */
export function localChecks(prose: string, characters: Entry[]): Violation[] {
	const out: Violation[] = [];
	for (const c of characters) {
		const forms = nameForms(c.name);
		const alt = forms.map(esc).join("|");
		for (const part of ["eyes", "hair"] as const) {
			const want = bibleColour(c.text, part);
			if (!want) continue;
			const pats = [
				new RegExp(`\\b(?:${alt})(?:'s|\u2019s)\\s+(?:[a-z]+\\s+){0,2}?(${COLOUR_RE})[ -]${part === "eyes" ? "eyes?" : "hair"}\\b`, "gi"),
				new RegExp(`\\b(?:${alt})\\s+(?:had|has|with)\\s+(?:[a-z]+\\s+){0,2}?(${COLOUR_RE})[ -]${part === "eyes" ? "eyes?" : "hair"}\\b`, "gi"),
			];
			for (const re of pats) {
				for (let m = re.exec(prose); m; m = re.exec(prose)) {
					const got = COLOURS[m[1].toLowerCase()];
					if (got === want) continue;
					out.push({ quote: sentenceAt(prose, m.index), problem: `${c.name}'s ${part} are ${got} here, but the story bible says ${want}.`, source: `Story Bible: ${c.name}`, certainty: "certain" });
				}
			}
		}
		const age = bibleAge(c.text);
		if (age !== null) {
			const pats = [
				new RegExp(`\\b(?:${alt})\\b[^.!?\\n]{0,40}?\\b(${NUM_RE})[- ]year[- ]old\\b`, "gi"),
				new RegExp(`\\b(?:${alt}),?\\s+(?:is|was)\\s+(${NUM_RE})\\b(?!\\s*(?:years? ago|minutes|hours|days|weeks|months|times|%))`, "gi"),
			];
			for (const re of pats) {
				for (let m = re.exec(prose); m; m = re.exec(prose)) {
					const got = toNumber(m[1]);
					if (Number.isNaN(got) || got === age) continue;
					out.push({ quote: sentenceAt(prose, m.index), problem: `${c.name} is ${got} here, but the story bible gives the age ${age}. (Fine only if the story has moved on in time.)`, source: `Story Bible: ${c.name}`, certainty: "hint" });
				}
			}
		}
	}
	const seen = new Set<string>();
	return out.filter((v) => (seen.has(v.quote + v.problem) ? false : (seen.add(v.quote + v.problem), true)));
}

/** The characters and places (from the bible entries) that `text` names. */
export function mentioned(entries: Entry[], text: string): Entry[] {
	return entries.filter((e) => nameMatcher(e.name).test(text));
}

export interface Edit { quote: string; replacement: string; }

/** Apply quote -> replacement edits to a chapter. Quotes that can't be found or overlap another edit are skipped. */
export function applyEdits(text: string, edits: Edit[], find: (text: string, quote: string) => [number, number] | null): { text: string; applied: number; skipped: number } {
	const ranges: { from: number; to: number; rep: string }[] = [];
	let skipped = 0;
	for (const e of edits) {
		if (!e.quote.trim() || e.quote === e.replacement) { skipped++; continue; }
		const r = find(text, e.quote);
		if (!r || ranges.some((x) => r[0] < x.to && r[1] > x.from)) { skipped++; continue; }
		ranges.push({ from: r[0], to: r[1], rep: e.replacement });
	}
	ranges.sort((a, b) => b.from - a.from);
	let out = text;
	for (const r of ranges) out = out.slice(0, r.from) + r.rep + out.slice(r.to);
	// a deleted paragraph must not leave a hole of blank lines
	return { text: out.replace(/\n{3,}/g, "\n\n").trim(), applied: ranges.length, skipped };
}

function distance(a: string, b: string): number {
	const d: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		let prev = d[0]; d[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const t = d[j];
			d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = t;
		}
	}
	return d[b.length];
}

/**
 * Capitalised words one or two letters away from a character or place name of the bible ("Thomas" for "Tomas"):
 * almost always a slip in the spelling of an established name. Words that also occur in lower case, or that are a name themselves, are skipped.
 */
export function nameHints(prose: string, entries: Entry[]): Violation[] {
	const known = new Set<string>();
	for (const e of entries) for (const w of e.name.split(/[\s()]+/)) if (w.length >= 3 && w[0] !== w[0].toLowerCase() && !TITLES.has(w.toLowerCase())) known.add(w.toLowerCase());
	if (!known.size) return [];
	const lower = new Set((prose.match(/\b[a-z]{3,}\b/g) ?? []));
	const out: Violation[] = [];
	const seen = new Set<string>();
	for (const m of prose.matchAll(/\b[A-Z][a-z]{2,}\b/g)) {
		const w = m[0], lw = w.toLowerCase();
		if (known.has(lw) || lower.has(lw) || seen.has(lw)) continue;
		const near = [...known].find((k) => Math.abs(k.length - lw.length) <= 1 && distance(k, lw) <= (k.length >= 6 ? 2 : 1));
		if (!near) continue;
		seen.add(lw);
		out.push({ quote: sentenceAt(prose, m.index ?? 0), problem: `"${w}" looks like a misspelling of the established name "${near[0].toUpperCase()}${near.slice(1)}" (or an unlisted character with a very similar name).`, source: "Story Bible names", certainty: "hint" });
	}
	return out;
}

/** The paragraphs of `prose` that mention an entry (by full or first name), each with the paragraph after it (for "she" / "he" / "they"). */
export function passagesMentioning(prose: string, entry: Entry, max = 7000): { text: string; count: number } {
	const re = nameMatcher(entry.name);
	const paras = prose.split(/\n{2,}/);
	const keep = new Set<number>();
	let count = 0;
	paras.forEach((p, i) => {
		const hits = (p.match(re) ?? []).length;
		if (hits) { count += hits; keep.add(i); if (i + 1 < paras.length) keep.add(i + 1); }
	});
	let out = "";
	for (const i of [...keep].sort((a, b) => a - b)) { if (out.length + paras[i].length > max) break; out += paras[i] + "\n\n"; }
	return { text: out.trim(), count };
}

// ---------- evidence from the actual earlier text ----------

const STOP = new Set(("that this with from have they them their there were what when which would could should about into over then than been being just like said says very more some such only also back down even still after before while where those these because through again around until other another").split(" "));
const sentencesOf = (t: string) => t.split(/\n{2,}/).flatMap((p) => p.match(/[^.!?\u2026]+[.!?\u2026]*["'\u201d\u2019)]*/g) ?? []).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length >= 25 && s.length <= 420);
const tokensOf = (s: string) => [...new Set((s.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !STOP.has(w)))];

export interface Corpus { names: string[]; sentences: { c: number; text: string }[]; index: Map<string, number[]>; }

/** Index the prose of the earlier chapters once (sentence by sentence), to look evidence up later. */
export function buildCorpus(chapters: { name: string; text: string }[]): Corpus {
	const sentences: { c: number; text: string }[] = [];
	const index = new Map<string, number[]>();
	chapters.forEach((ch, c) => {
		for (const text of sentencesOf(ch.text)) {
			const id = sentences.push({ c, text }) - 1;
			for (const t of tokensOf(text)) { const l = index.get(t); if (l) l.push(id); else index.set(t, [id]); }
		}
	});
	return { names: chapters.map((c) => c.name), sentences, index };
}

/**
 * The sentences of earlier chapters that share rare words with the new text (an object, a place, a person, a detail):
 * the real wording behind a summary, so a detail that no summary kept can still be checked. Words that occur everywhere count for little.
 */
export function relatedEvidence(corpus: Corpus, newText: string, maxItems = 40, maxChars = 9000, before = Infinity): string {
	const N = corpus.sentences.length;
	if (!N) return "";
	const score = new Map<number, number>();
	for (const q of sentencesOf(newText)) {
		const best = new Map<number, number>();
		for (const t of tokensOf(q)) {
			const ids = corpus.index.get(t);
			if (!ids || ids.length > Math.max(6, N * 0.02)) continue;       // everywhere = no information
			const idf = Math.log(N / ids.length);
			for (const id of ids) if (corpus.sentences[id].c < before) best.set(id, (best.get(id) ?? 0) + idf);
		}
		// a sentence needs real overlap: two shared words, or one very rare word
		const top = [...best.entries()].filter(([, v]) => v >= 2 * Math.log(N / Math.max(6, N * 0.02))).sort((a, b) => b[1] - a[1]).slice(0, 2);
		for (const [id, v] of top) score.set(id, Math.max(score.get(id) ?? 0, v));
	}
	const picked = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxItems).map(([id]) => id).sort((a, b) => a - b);
	let out = "", size = 0;
	for (const id of picked) {
		const s = corpus.sentences[id];
		const line = `[${corpus.names[s.c]}] ${s.text}\n`;
		if (size + line.length > maxChars) break;
		out += line; size += line.length;
	}
	return out.trim();
}

/** Split a chapter into parts of about `words` words (whole paragraphs), for the focused audit passes. */
export function partsOf(prose: string, words = 750): string[] {
	const parts: string[] = [];
	let cur: string[] = [], n = 0;
	for (const p of prose.split(/\n{2,}/)) {
		cur.push(p); n += p.split(/\s+/).length;
		if (n >= words) { parts.push(cur.join("\n\n")); cur = []; n = 0; }
	}
	if (cur.length) { if (parts.length && n < words / 3) parts[parts.length - 1] += "\n\n" + cur.join("\n\n"); else parts.push(cur.join("\n\n")); }
	return parts;
}

/** Lower case, straight quotes, no Markdown marks, single spaces: so a quote can be matched against the text it was copied from. */
export function normalizeForProof(s: string): string {
	return s.toLowerCase().replace(/[\u2018\u2019\u201a\u201b]/g, "'").replace(/[\u201c\u201d\u201e]/g, '"').replace(/[\u2013\u2014]/g, "-")
		.replace(/[*_>`#]/g, " ").replace(/\s+/g, " ").trim();
}

/** Drop a label the model puts in front of a quote ("Story Bible: Mara - '...'") and the quote marks around it. */
function proofPieces(proof: string): string[] {
	return normalizeForProof(proof).split(/\s*(?:\.\.\.|\u2026)\s*/).map((x) => {
		const q = /['"]([^'"]{12,})['"]/.exec(x);                       // a quoted passage: that is the proof
		if (q) return q[1].trim();
		return x.replace(/^[^:'"]{1,40}:\s*/, "").replace(/^['"]|['"]$/g, "").trim();
	}).filter((x) => x.length >= 12);
}

/**
 * True when `proof` really occurs in the material the auditor was given: an error whose "proof" was made up is dropped.
 * Tolerates a label before the quote, quote marks, and pieces joined with "...".
 */
export function proofHolds(proof: string, material: string): boolean {
	const m = normalizeForProof(material);
	const whole = normalizeForProof(proof);
	if (whole.length >= 12 && m.includes(whole)) return true;
	const pieces = proofPieces(proof);
	return pieces.length > 0 && pieces.every((x) => m.includes(x));
}

/**
 * Edits that would undo an earlier repair (the same text put back) mean the established sources disagree with each other:
 * rewriting again and again would only flip the author's text. Returns the edits that are safe to apply.
 */
export function withoutFlipFlops(edits: Edit[], replacedBefore: string[]): { keep: Edit[]; contested: number } {
	const keep: Edit[] = [];
	for (const e of edits) {
		const r = normalizeForProof(e.replacement);
		const flips = r.length >= 8 && replacedBefore.some((d) => d.length >= 8 && (d.includes(r) || r.includes(d)));
		if (!flips) keep.push(e);
	}
	return { keep, contested: edits.length - keep.length };
}

/**
 * Issues about text that a repair itself wrote in an earlier round. The auditor disagreeing with our own fix means the sources
 * contradict each other: it must go to the author, not into another round of rewriting.
 */
export function touchesInserted<T extends { quote: string }>(issues: T[], inserted: string[]): T[] {
	return issues.filter((v) => {
		const q = normalizeForProof(v.quote);
		return q.length >= 8 && inserted.some((i) => i.length >= 8 && (i.includes(q) || q.includes(i)));
	});
}

// ---------- contradictions inside the story's own notes ----------

export interface Side { claim: string; where: string; quote: string; }
export interface Conflict { topic: string; a: Side; b: Side; question: string; /** false = might be reconcilable */ certain: boolean; }

const s = (x: unknown) => (typeof x === "string" ? x.trim() : "");
const side = (x: unknown): Side => { const o = (x ?? {}) as Record<string, unknown>; return { claim: s(o.claim), where: s(o.where), quote: s(o.quote) }; };

/** A stable key for a conflict, so one the author already dismissed isn't raised again. */
export function conflictKey(c: Conflict): string {
	return [normalizeForProof(c.a.quote), normalizeForProof(c.b.quote)].sort().join("|").slice(0, 200);
}

/** The AI's conflicts that are real: both sides quote the notes word for word, and the two sides differ. Duplicates are merged. */
export function validConflicts(raw: unknown[], material: string): Conflict[] {
	const out: Conflict[] = [];
	const seen = new Set<string>();
	for (const r of raw) {
		const o = (r ?? {}) as Record<string, unknown>;
		const c: Conflict = { topic: s(o.topic), a: side(o.a), b: side(o.b), question: s(o.question), certain: o.certain !== false };
		if (!c.a.claim || !c.b.claim || !c.a.quote || !c.b.quote) continue;
		if (normalizeForProof(c.a.quote) === normalizeForProof(c.b.quote)) continue;
		if (!proofHolds(c.a.quote, material) || !proofHolds(c.b.quote, material)) continue;
		const k = conflictKey(c);
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(c);
	}
	return out;
}
