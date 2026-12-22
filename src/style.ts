/**
 * Free, local checks for the habits that make AI prose read as AI (stock words, "not just X but Y", the same ending twice,
 * the same sentence shape again and again). No AI, no imports. Ideas from the autonovel project's anti-slop lists.
 */

export interface StyleIssue { kind: string; quote: string; problem: string }

const WORDS = ["delve", "delves", "delving", "tapestry", "testament", "myriad", "plethora", "multifaceted", "juxtapose", "juxtaposition", "palpable", "symphony", "kaleidoscope", "intricate", "unbeknownst", "orchestrated"];
const PHRASES = [
	"it's worth noting", "it is worth noting", "it's important to note", "little did she know", "little did he know", "little did they know", "little did i know",
	"a testament to", "sent shivers down", "a shiver ran down", "time seemed to stand still", "the weight of the world", "let out a breath she didn't know she", "let out a breath he didn't know he", "a mix of fear and",
	"in that moment, she realized", "in that moment, he realized", "couldn't help but", "heart pounded in her chest", "heart pounded in his chest", "heart hammered in",
];
const NEG = /^["'\u201c]?(?:he|she|they|i|it|we)\s+(?:did not|didn't|could not|couldn't|would not|wouldn't|never|was not|wasn't|had not|hadn't)\b/i;

const sentencesOf = (t: string): string[] => t.split(/\n{2,}/).flatMap((p) => p.match(/[^.!?\u2026]+[.!?\u2026]*["'\u201d\u2019)]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

/** The last real paragraph of a chapter. */
export function endingOf(text: string): string {
	const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p && !/^(\*\s*){3,}$|^-{3,}$/.test(p));
	return paras.length ? paras[paras.length - 1] : "";
}

/** How alike two endings are, 0 to 1 (shared words in the last 25 words). */
export function endingSimilarity(a: string, b: string): number {
	const tail = (s: string) => new Set(wordsOf(s).slice(-25).filter((w) => w.length > 3));
	const x = tail(a), y = tail(b);
	if (x.size < 5 || y.size < 5) return 0;
	let both = 0;
	for (const w of x) if (y.has(w)) both++;
	return both / Math.min(x.size, y.size);
}

export function styleChecks(text: string, previousEnding = ""): StyleIssue[] {
	const out: StyleIssue[] = [];
	const sents = sentencesOf(text);
	const low = text.toLowerCase();
	for (const w of WORDS) {
		const m = new RegExp(`\\b${w}\\b`, "i").exec(text);
		if (m) out.push({ kind: "stock word", quote: clip(sents.find((s) => s.toLowerCase().includes(m[0].toLowerCase())) ?? m[0]), problem: `"${m[0]}" is a word AI prose overuses; say it plainly` });
	}
	for (const p of PHRASES) {
		const i = low.indexOf(p);
		if (i >= 0) out.push({ kind: "stock phrase", quote: clip(sents.find((s) => s.toLowerCase().includes(p)) ?? p), problem: `"${p}" is a stock phrase; cut or rewrite it` });
	}
	// "not just X, but Y" / "It wasn't X. It was Y." : once is fine, a habit is not
	const contrast = sents.filter((s) => /\bnot (?:just|only|merely|simply)\b[^.!?]{2,80}\bbut\b/i.test(s) || /\b(?:wasn't|isn't|weren't|was not|is not) (?:just |only |merely )?[^.!?]{2,50}[.;\u2014-]\s*(?:it|he|she|that|this) (?:was|is)\b/i.test(s));
	if (contrast.length >= 2) for (const s of contrast.slice(1)) out.push({ kind: "contrast crutch", quote: clip(s), problem: `the "not X but Y" construction is used ${contrast.length} times in this chapter; keep one and say the others directly` });
	const neg = sents.filter((s) => NEG.test(s));
	if (neg.length > 3) for (const s of neg.slice(3)) out.push({ kind: "repeated negation", quote: clip(s), problem: `${neg.length} sentences say what a character did NOT do; keep at most 3, replace the rest with an action or cut them` });
	const way = sents.filter((s) => /\bthe way\b/i.test(s) && /\b(?:like|as if|the way (?:a|an|the|his|her|their|someone|something)\b)/i.test(s));
	if (way.length > 2) for (const s of way.slice(2)) out.push({ kind: "simile crutch", quote: clip(s), problem: `"the way … " comparisons appear ${way.length} times; keep two at most` });
	const breaks = (text.match(/^\s*(?:(?:\*\s*){3,}|-{3,})\s*$/gm) ?? []).length;
	if (breaks > 3) out.push({ kind: "scene breaks", quote: "", problem: `${breaks} scene breaks in one chapter: it reads as separate vignettes. Join scenes that don't need a jump in time or place` });
	// runs of three short fragments ("Linseed oil. Cold bronze. The faint char.")
	let run = 0, runs: string[] = [];
	for (let i = 0; i < sents.length; i++) {
		if (wordsOf(sents[i]).length <= 4 && !/["\u201c\u201d]/.test(sents[i])) run++; else run = 0;
		if (run === 3) runs.push(`${sents[i - 2]} ${sents[i - 1]} ${sents[i]}`);
	}
	if (runs.length >= 3) for (const r of runs.slice(2)) out.push({ kind: "fragment lists", quote: clip(r), problem: `lists of three short fragments appear ${runs.length} times; merge or vary them` });
	if (previousEnding) {
		const end = endingOf(text);
		if (endingSimilarity(end, previousEnding) >= 0.5) out.push({ kind: "same ending", quote: clip(end), problem: "this chapter ends almost like the previous one; end on something specific to this chapter" });
	}
	return out;
}
