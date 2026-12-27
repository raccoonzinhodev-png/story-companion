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

const COMMON = new Set("the and that this with from have has had was were are been his her hers him she they them their there then than what when where which while would could should into onto over under down back out off for but not all any one two its you your our who how did does done just only like said asked".split(" "));

/** Phrases of this chapter that an earlier chapter already used (five words or more, with at least three that carry meaning), longest first. */
export function usedBefore(text: string, earlier: { name: string; text: string }[], max = 14): StyleIssue[] {
	const grams = (t: string, n: number) => { const w = wordsOf(t); const out: string[] = []; for (let i = 0; i + n <= w.length; i++) { const g = w.slice(i, i + n); if (g.filter((x) => x.length > 2 && !COMMON.has(x)).length >= 3) out.push(g.join(" ")); } return out; };
	const seen = new Map<string, string>();
	for (const c of earlier) for (const n of [5, 6]) for (const g of grams(c.text, n)) if (!seen.has(g)) seen.set(g, c.name);
	const out: StyleIssue[] = [];
	for (const s of sentencesOf(text)) {
		const hit = [...grams(s, 6), ...grams(s, 5)].find((g) => seen.has(g));
		if (hit && !out.some((o) => o.quote === clip(s))) out.push({ kind: "used before", quote: clip(s), problem: `"${hit}" already stands in ${seen.get(hit)} (fine if it's a name or a quotation)` });
	}
	return out.slice(0, max);
}

const SAY = "said|says|asked|asks|answered|replied|told|called|whispered|shouted|added|murmured|disse|chiese|rispose|domandò|dit|demanda|répondit|dijo|preguntó|respondió|sagte|fragte|antwortete";
const NOT_NAMES = ["He", "She", "They", "It", "The", "Then", "And", "But", "I", "We", "You", "Who", "Nobody", "Somebody", "Lui", "Lei", "Il", "Elle", "Er", "Sie"];

/**
 * Talk between two people in which the turns don't add up: counting from the last line whose speaker is named, a line belongs to one person,
 * and the next one is said by that same person. Somewhere before it, somebody has two paragraphs in a row and nothing shows it.
 */
export function turnBreaks(text: string): { quote: string; who: string; lines: string[] }[] {
	const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
	const end = "[\"'\u201d\u2019\u00bb]", letter = "[\\p{L}]";
	const names = new Set<string>();
	for (const m of text.matchAll(new RegExp(`(\\p{Lu}${letter}+) (?:${SAY})(?!${letter})|(?:^|[^\\p{L}])(?:${SAY}) (\\p{Lu}${letter}+)`, "gu"))) names.add(m[1] ?? m[2]);
	for (const w of NOT_NAMES) names.delete(w);
	const tag = new RegExp(`${end},?\\s+(?:(\\p{Lu}${letter}+)|(?:${SAY}) (\\p{Lu}${letter}+))(?![\\p{L}'\u2019])`, "u");
	const bare = new RegExp(`^["'\u201c\u2018\u00ab][^\\n]*${end}$`, "u");
	const out: { quote: string; who: string; lines: string[] }[] = [];
	let first = "", second = "", turn = 0, guessed = 0;          // turn: 1 = the last line was `first`'s, 2 = the other one's, 0 = nobody known
	const reset = () => { first = second = ""; turn = guessed = 0; };
	paras.forEach((p, i) => {
		if (!/^["'\u201c\u2018\u00ab]/.test(p)) { reset(); return; }          // a line of action: who goes on after it is anybody's guess
		const m = tag.exec(p), who = m ? m[1] ?? m[2] : "";
		if (who && names.has(who)) {
			if (guessed && ((turn === 1 && who === first) || (turn === 2 && who === second))) out.push({ quote: p.split("\n")[0].slice(0, 160), who, lines: paras.slice(Math.max(0, i - guessed - 1), i + 1) });
			if (!first || (second && who !== first && who !== second)) { first = who; second = ""; }
			else if (who !== first) second = who;
			turn = who === first ? 1 : 2; guessed = 0;
		} else if (m || !bare.test(p)) reset();          // "she said", "the clerk said": not somebody we can count
		else if (turn) { turn = turn === 1 ? 2 : 1; guessed++; }
	});
	return out;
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
	const similes = sents.filter((s) => /\b(?:as if|as though|like (?:a|an|the|something|someone|one))\b/i.test(s) && !/["\u201c]/.test(s));
	const pages = Math.max(1, wordsOf(text).length / 300);
	if (similes.length > Math.max(3, pages)) for (const s of similes.slice(0, 12)) out.push({ kind: "comparisons", quote: clip(s), problem: `one of ${similes.length} comparisons in this chapter; keep only the best few` });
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
