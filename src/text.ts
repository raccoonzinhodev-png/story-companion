// Pure text helpers (no Obsidian imports), so they can be unit-tested with plain Node.

export interface Block { from: number; to: number; text: string; }

/** Parse a model reply as JSON, tolerating code fences and text around the object. */
export function parseJsonLoose(reply: string): unknown {
	let t = reply.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();          // some local models think out loud first
	const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
	if (fence) t = fence[1].trim();
	try { return JSON.parse(t) as unknown; } catch { /* fall through */ }
	const s = t.indexOf("{"), e = t.lastIndexOf("}");
	if (s >= 0 && e > s) {
		try { return JSON.parse(t.slice(s, e + 1)) as unknown; } catch { /* fall through */ }
	}
	if (s >= 0) {
		const fixed = lenientJson(t.slice(s));
		if (fixed !== null) return fixed;
	}
	throw new Error("The AI's reply wasn't in the expected format. Please try again.");
}

/**
 * Read an object from almost-JSON. Models slip now and then: `"age": 62 (at time of death)"`, a quote mark inside a text that isn't escaped,
 * a real line break in a string, a missing or extra comma. null when it is broken beyond that (also when it stops half way: half a reply must not pass for a whole one).
 */
export function lenientJson(t: string): unknown {
	let i = 0;
	const ws = () => { while (i < t.length && /\s/.test(t[i])) i++; };
	const fail = (): never => { throw new Error("broken"); };
	const string = (inObject: boolean, key: boolean): string => {
		let out = "";
		for (i++; ; i++) {
			if (i >= t.length) return fail();
			const c = t[i];
			if (c === "\\") {
				const n = t[++i];
				if (n === "u" && /^[0-9a-f]{4}$/i.test(t.slice(i + 1, i + 5))) { out += String.fromCharCode(parseInt(t.slice(i + 1, i + 5), 16)); i += 4; }
				else out += ({ n: "\n", t: "\t", r: "", b: "", f: "" } as Record<string, string>)[n] ?? n ?? "";
				continue;
			}
			if (c === '"') {
				// the end of the string only if what follows can follow a string here; otherwise it is a quote mark inside the text
				const rest = t.slice(i + 1, i + 90);
				const ends = key ? /^\s*:/ : inObject ? /^\s*(?:\}|$|,\s*(?:"[^"\n]{1,50}"\s*:|\}))|^\s*\n\s*"[^"\n]{1,50}"\s*:/ : /^\s*(?:\]|$|,\s*(?:["{[\]]|-?\d))|^\s*\n\s*"/;
				if (ends.test(rest)) { i++; return out; }
			}
			out += c;
		}
	};
	const value = (inObject: boolean): unknown => {
		ws();
		if (t[i] === "{") return object();
		if (t[i] === "[") return array();
		if (t[i] === '"') return string(inObject, false);
		const plain = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?=\s*[,}\]])/.exec(t.slice(i, i + 40));
		if (plain) { i += plain[0].length; return JSON.parse(plain[0]) as unknown; }
		const m = /^[^\n]*?(?=,?[ \t]*\n|,\s*["{[]|[}\]]|$)/.exec(t.slice(i));          // a bare value: a number, true, null, or a number with a remark after it
		const raw = m?.[0] ?? "";
		if (!raw.trim()) return fail();
		i += raw.length;
		const v = raw.trim().replace(/"$/, "").trim();
		if (v === "true") return true;
		if (v === "false") return false;
		if (v === "null") return null;
		return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
	};
	const object = (): Record<string, unknown> => {
		const o: Record<string, unknown> = {};
		for (i++; ;) {
			ws();
			if (t[i] === ",") { i++; continue; }
			if (t[i] === "}") { i++; return o; }
			if (t[i] !== '"') return fail();
			const k = string(true, true);
			ws();
			if (t[i] !== ":") return fail();
			i++;
			o[k] = value(true);
		}
	};
	const array = (): unknown[] => {
		const a: unknown[] = [];
		for (i++; ;) {
			ws();
			if (t[i] === ",") { i++; continue; }
			if (t[i] === "]") { i++; return a; }
			if (i >= t.length) return fail();
			a.push(value(false));
		}
	};
	try { ws(); return t[i] === "{" ? object() : null; } catch { return null; }
}

// ---------- reading untyped JSON (AI replies, note properties) safely ----------

/** A JSON object, or an empty one for anything else. */
export function obj(v: unknown): Record<string, unknown> {
	return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** A JSON array, or an empty one for anything else. */
export function arr(v: unknown): unknown[] {
	return Array.isArray(v) ? (v as unknown[]) : [];
}

/** Text from a string, number or boolean; `def` for anything else. */
export function str(v: unknown, def = ""): string {
	if (typeof v === "string") return v;
	if (typeof v === "number" || typeof v === "boolean") return String(v);
	return def;
}

/** A list of texts (non-text items become ""). */
export function strs(v: unknown): string[] {
	return arr(v).map((x) => str(x));
}

/** The objects of a JSON array. */
export function objs(v: unknown): Record<string, unknown>[] {
	return arr(v).filter((x) => x !== null && typeof x === "object" && !Array.isArray(x)).map(obj);
}

/** The edits of an answer that say what to write instead. An edit without its new wording is a slip of the AI: taken for "", it would delete the passage. */
export function editsOf(v: unknown): Record<string, unknown>[] {
	return objs(v).filter((e) => typeof e.replacement === "string" || typeof e.replacement === "number");
}

/** How many words a text has. Chinese, Japanese, Thai, Lao, Khmer and Burmese don't put spaces between words: there it is an estimate from the letters. */
export function wordsIn(text: string): number {
	let han = 0, thai = 0;
	const rest = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, () => { han++; return " "; })
		.replace(/[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu, () => { thai++; return " "; });
	return rest.split(/\s+/).filter((w) => (han || thai ? /[\p{L}\p{N}]/u.test(w) : w)).length + Math.round(han / 1.6 + thai / 5);
}

const CHAR_MAP: Record<string, string> = {
	"‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
	"“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
	"«": '"', "»": '"', "…": "...", " ": " ",
};

/** Normalize quotes, ellipses and whitespace, keeping a map from each normalized char to its source index. */
function normalizeWithMap(s: string, lower: boolean): { text: string; map: number[] } {
	let text = "";
	const map: number[] = [];
	let lastSpace = false;
	for (let i = 0; i < s.length; i++) {
		let c = CHAR_MAP[s[i]] ?? s[i];
		if (/\s/.test(c)) {
			if (lastSpace) continue;
			c = " ";
			lastSpace = true;
		} else lastSpace = false;
		if (lower) c = c.toLowerCase();
		for (const ch of c) { text += ch; map.push(i); }
	}
	return { text, map };
}

function nearest(positions: number[], hint: number): number {
	let best = positions[0];
	for (const p of positions) if (Math.abs(p - hint) < Math.abs(best - hint)) best = p;
	return best;
}

function allIndexes(hay: string, needle: string): number[] {
	const out: number[] = [];
	if (!needle) return out;
	let i = hay.indexOf(needle);
	while (i !== -1) { out.push(i); i = hay.indexOf(needle, i + 1); }
	return out;
}

/**
 * Find `quote` in `text` and return its [from, to] range. Tries an exact match first, then one that
 * ignores curly-vs-straight quotes and whitespace differences, then a case-insensitive one.
 * With several matches, picks the one nearest `hint`.
 */
export function findQuote(text: string, quote: string, hint = 0): [number, number] | null {
	if (!quote || !quote.trim()) return null;
	const exact = allIndexes(text, quote);
	if (exact.length) { const f = nearest(exact, hint); return [f, f + quote.length]; }
	for (const lower of [false, true]) {
		const nt = normalizeWithMap(text, lower);
		const nq = normalizeWithMap(quote.trim(), lower).text;
		const hits = allIndexes(nt.text, nq);
		if (!hits.length) continue;
		// map the hint into normalized space
		let nh = 0;
		while (nh < nt.map.length && nt.map[nh] < hint) nh++;
		const s = nearest(hits, nh);
		const from = nt.map[s];
		const to = nt.map[s + nq.length - 1] + 1;
		return [from, to];
	}
	return null;
}

/** One speech broken in two inside a paragraph ('That's a plan.' 'He tells you the hour.') is one speech: a new speaker always gets a new paragraph. */
export const joinTalk = (t: string): string => t.replace(/([.!?,\u2026\u2014])(?:['\u2019] ['\u2018]|["\u201d] ["\u201c]|\u00bb \u00ab)(?=\p{Lu})/gu, "$1 ");

/**
 * The AI often quotes part of a speech and closes it with a quote mark that isn't in the text there.
 * Take such a mark off the quote, and off its replacement on the same side, so the passage is found and no stray mark is written.
 */
export function fitQuote(text: string, quote: string, replacement = ""): { quote: string; replacement: string } {
	if (!quote.trim() || findQuote(text, quote)) return { quote, replacement };
	const MARK = "[\"'\u201c\u201d\u2018\u2019\u00ab\u00bb\u201e]", head = new RegExp(`^\\s*${MARK}`), tail = new RegExp(`${MARK}\\s*$`);
	for (const sides of [[tail], [head], [head, tail]]) {
		if (!sides.every((r) => r.test(quote))) continue;
		const cut = (s: string) => sides.reduce((x, r) => x.replace(r, ""), s);
		if (cut(quote).trim() && findQuote(text, cut(quote))) return { quote: cut(quote), replacement: cut(replacement) };
	}
	return { quote, replacement };
}

/**
 * Split a note into prose paragraphs, skipping frontmatter, headings, callouts/quotes, code blocks,
 * tables, comments and embeds. Positions are offsets into `doc`.
 */
export function proseBlocks(doc: string): Block[] {
	const blocks: Block[] = [];
	const lines = doc.split("\n");
	let pos = 0;
	let i = 0;
	let inFence = false, inComment = false;
	let cur: Block | null = null;
	const flush = () => { if (cur && cur.text.trim()) blocks.push(cur); cur = null; };

	// frontmatter
	if (lines[0] === "---") {
		let j = 1;
		while (j < lines.length && lines[j] !== "---") j++;
		if (j < lines.length) {
			for (let k = 0; k <= j; k++) pos += lines[k].length + 1;
			i = j + 1;
		}
	}
	for (; i < lines.length; i++) {
		const line = lines[i];
		const start = pos;
		pos += line.length + 1;
		const t = line.trim();
		if (inFence) { if (/^(```|~~~)/.test(t)) inFence = false; continue; }
		if (/^(```|~~~)/.test(t)) { flush(); inFence = true; continue; }
		if (inComment) { if (t.includes("%%")) inComment = false; continue; }
		if (t.startsWith("%%")) { flush(); if (!(t.length > 2 && t.endsWith("%%"))) inComment = true; continue; }
		if (!t || t.startsWith("#") || t.startsWith(">") || t.startsWith("|") || t.startsWith("![[") ||
			/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); continue; }
		if (!cur) cur = { from: start, to: start + line.length, text: line };
		else { cur.text += "\n" + line; cur.to = start + line.length; }
	}
	flush();
	return blocks;
}

/** The note's prose only, without frontmatter, plan callouts, comments or code. */
export function proseOnly(doc: string): string {
	return proseBlocks(doc).map((b) => b.text).join("\n\n");
}

/** Text of a "> [!plan]" callout (the chapter plan written when the story was planned). */
export function planCallout(doc: string): string {
	const lines = doc.split("\n");
	const out: string[] = [];
	let inside = false;
	for (const l of lines) {
		if (/^>\s*\[!plan\]/i.test(l)) { inside = true; continue; }
		if (inside) {
			if (!l.startsWith(">")) break;
			out.push(l.replace(/^>\s?/, ""));
		}
	}
	return out.join("\n").trim();
}

/** Small stable string hash (FNV-1a), for caching paragraph results. */
export function hash(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
	return (h >>> 0).toString(36) + ":" + s.length;
}

/** Make a string safe as a file name on Windows, Mac, Linux, Android and iOS. */
export function safeFileName(name: string): string {
	const s = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "");
	return s.slice(0, 80) || "Untitled";
}

export function cut(s: string, max: number): string {
	return s.length <= max ? s : s.slice(0, max) + "\n[... cut for length ...]";
}

export interface RawIssue { type?: string; quote?: string; suggestion?: string; reason?: string; }
export interface PlacedIssue { from: number; to: number; type: string; quote: string; suggestion: string; reason: string; }

const TYPES = ["grammar", "spelling", "punctuation", "dialogue", "style"];

/** Place the model's issues inside one paragraph: find each quote, drop no-ops, duplicates and overlaps. */
export function placeIssues(paragraph: string, raw: RawIssue[]): PlacedIssue[] {
	const out: PlacedIssue[] = [];
	let hint = 0;
	for (const r of raw ?? []) {
		if (!r || typeof r.quote !== "string" || typeof r.suggestion !== "string") continue;
		const range = findQuote(paragraph, r.quote, hint);
		if (!range) continue;
		const original = paragraph.slice(range[0], range[1]);
		if (original.trim() === r.suggestion.trim()) continue;
		if (out.some((o) => range[0] < o.to && range[1] > o.from)) continue;
		const type = TYPES.includes(String(r.type)) ? String(r.type) : "style";
		out.push({ from: range[0], to: range[1], type, quote: original, suggestion: r.suggestion, reason: String(r.reason ?? "") });
		hint = range[1];
	}
	return out.sort((a, b) => a.from - b.from);
}

const STOP = new Set(["that", "this", "with", "from", "have", "has", "had", "the", "and", "but", "chapter", "bible", "says", "said", "describes", "described", "about", "their", "they", "there", "when", "which", "while", "into", "only", "than", "then"]);
const words = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 3 && !STOP.has(w)));

/** Drop "facts" that repeat a listed conflict (contradictions must never be offered as new canon). */
export function dropConflicting<T extends { fact: string }>(facts: T[], conflicts: string[]): T[] {
	const cw = conflicts.map(words);
	return facts.filter((f) => {
		if (/\b(contrary to|contradict|instead of|not as (previously )?described|unlike the bible)\b/i.test(f.fact)) return false;
		const fw = words(f.fact);
		return !cw.some((c) => [...fw].filter((w) => c.has(w)).length >= 3);
	});
}

/**
 * Prose from the AI, ready for a note: no heading or code fence around it, one blank line between paragraphs (a single line break
 * would melt two speakers into one paragraph), and scene breaks written the same way.
 */
export function tidyProse(s: string): string {
	let t = s.replace(/\r/g, "").trim().replace(/^```[a-z]*\n([\s\S]*?)\n?```$/i, "$1").trim();
	t = t.replace(/^#{1,6} .*\n+/, "").replace(/^\*\*(?:chapter|capitolo|capítulo|chapitre|kapitel)\b[^\n]*\*\*\s*\n+/i, "");
	const paras = t.split(/\n+/).map((p) => p.trim()).filter(Boolean).map((p) => (/^(?:[*\-_~#•⁂]\s*){1,7}$/.test(p) ? "* * *" : p));
	while (paras[0] === "* * *") paras.shift();
	while (paras[paras.length - 1] === "* * *") paras.pop();
	return paras.filter((p, i) => p !== "* * *" || paras[i - 1] !== "* * *").join("\n\n");
}

/**
 * Every line of a note where a renamed name stands, as one change each: nothing is left to the AI's patience.
 * In a line that another change already touches ("taken"), only the mentions outside that change. The author's own idea stays as they wrote it.
 */
export function renameLines(text: string, renames: { from: string; to: string }[], taken: [number, number][] = []): { quote: string; replacement: string; at: number }[] {
	const list = renames.filter((r) => r.from.trim().length > 1 && r.to.trim() && r.from !== r.to).sort((a, b) => b.from.length - a.from.length);
	if (!list.length) return [];
	const re = new RegExp("(^|[^\\p{L}\\p{N}])(" + list.map((r) => r.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\p{L}\\p{N}])", "gu");
	const to = new Map(list.map((r) => [r.from, r.to]));
	const out: { quote: string; replacement: string; at: number }[] = [];
	let at = 0;
	for (const line of text.split(/^## My original idea/m)[0].split("\n")) {
		const start = at, end = at + line.length;
		at = end + 1;
		if (!taken.some(([a, b]) => a < end && b > start)) {
			const next = line.replace(re, (_, before: string, name: string) => before + (to.get(name) ?? name));
			if (next !== line) out.push({ quote: line, replacement: next, at: start });
			continue;
		}
		for (const m of line.matchAll(re)) {
			const a = start + m.index + m[1].length, b = a + m[2].length;
			if (!taken.some(([x, y]) => x < b && y > a)) out.push({ quote: m[2], replacement: to.get(m[2]) ?? m[2], at: a });
		}
	}
	return out;
}

/** Give a text the kind of quotation marks (straight or curly) the chapter before it has; straight when there is none. */
export function sameQuotes(text: string, sample: string): string {
	const n = (re: RegExp) => (sample.match(re) ?? []).length;
	if (n(/[“”‘’]/g) <= n(/["']/g)) return text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
	return text.replace(/(^|[\s([{—–-])"/g, "$1“").replace(/"/g, "”").replace(/(^|[\s([{—–“])'(?=\S)/g, "$1‘").replace(/'/g, "’");
}

const nameKey = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\([^)]*\)/g, " ").replace(/\b(?:dr|mr|mrs|ms|miss|sir|lady|signora?|dott)\b\.?/g, " ")
	.replace(/^\s*(?:the|an?|il|lo|la|le|gli|i|el|los|las|les|der|die|das)\s+/, "").replace(/^\s*l'/, "").replace(/\s+/g, " ").trim();

/** The note that already is about this person or place: "the Bridge" is "Bridge", and "Nora" is "Nora Quill" when she's the only Nora. */
export function sameEntry(names: string[], wanted: string, person: boolean): string | null {
	const key = nameKey(wanted);
	if (!key) return null;
	const exact = names.find((n) => n.toLowerCase() === wanted.toLowerCase()) ?? names.find((n) => nameKey(n) === key);
	if (exact || !person) return exact ?? null;
	const words = (s: string) => nameKey(s).split(" ");
	const inside = (a: string[], b: string[]) => a.every((w) => b.includes(w));
	const hits = names.filter((n) => inside(words(wanted), words(n)) || inside(words(n), words(wanted)));
	return hits.length === 1 ? hits[0] : null;
}

/** The name alone, when the AI answers with a path or a label: "Characters/Nora Quill", "Story Bible: Places: The Mill", "[[Nora]]". */
export const plainSubject = (s: string): string => s.replace(/[[\]]/g, "").replace(/\.md$/i, "").replace(/^(?:\s*(?:story bible|bible|characters?|places?)\s*[/\\:>]+)+/i, "").trim() || s.trim();
