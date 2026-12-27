// What the AI gets to read, fitted to a size limit without losing whole notes. Pure (no Obsidian, no imports), so it can be tested with plain Node.

export type ReadSize = "full" | "medium" | "small";
export const READ_LIMITS: Record<ReadSize, { overview: number; bible: number; earlier: number; entries: number }> = {
	full: { overview: 20000, bible: 90000, earlier: 45000, entries: 14000 },
	medium: { overview: 6000, bible: 40000, earlier: 20000, entries: 9000 },
	small: { overview: 3000, bible: 12000, earlier: 7000, entries: 4000 },
};

/** How much of the book's own text (characters) goes with a request about a chapter. DeepSeek reads a million tokens and re-reads them almost for free; other models may not. */
export const TEXT_LIMITS: Record<ReadSize, { roomy: number; other: number }> = { full: { roomy: 700000, other: 90000 }, medium: { roomy: 45000, other: 45000 }, small: { roomy: 9000, other: 9000 } };

/**
 * From which chapter on the full text fits the limit (the last one always counts). Moves in steps of five chapters, so the start of the request
 * stays the same for a while and is served from the cache.
 */
export function chapterRange(sizes: number[], limit: number): number {
	const total = (from: number) => sizes.slice(from).reduce((n, s) => n + s, 0);
	if (total(0) <= limit) return 0;
	for (let from = 5; from < sizes.length; from += 5) if (total(from) <= limit) return from;
	let from = Math.max(0, sizes.length - 1);
	while (from > 0 && total(from - 1) <= limit) from--;
	return from;
}

/** The largest cap so that the sizes, each limited to the cap, add up to at most `budget`: short items stay whole, only long ones shrink. */
export function fairCap(sizes: number[], budget: number): number {
	const s = [...sizes].sort((a, b) => a - b);
	let left = Math.max(0, budget);
	for (let i = 0; i < s.length; i++) {
		const share = Math.floor(left / (s.length - i));
		if (s[i] > share) return share;
		left -= s[i];
	}
	return Infinity;
}

const GAP = "[... older details left out for length ...]";

/** Shorten one bible note: its description stays, and of the facts collected from the chapters the newest are kept. */
export function trimNote(text: string, max: number): string {
	if (text.length <= max) return text;
	const room = max - GAP.length - 2;
	if (room < 40) return text.slice(0, Math.max(0, max));
	const at = text.search(/^## From the chapters\s*$/m);
	const split = at >= 0 ? text.indexOf("\n", at) + 1 || text.length : Math.floor(room * 0.6);
	const head = text.slice(0, Math.min(split, Math.floor(room * 0.6)));
	const tailRoom = room - head.length;
	let tail = text.slice(Math.max(head.length, text.length - tailRoom));
	const nl = tail.indexOf("\n");
	if (nl >= 0 && nl < tail.length - 1) tail = tail.slice(nl + 1);          // start at a whole line
	return `${head.trimEnd()}\n${GAP}\n${tail.trimStart()}`;
}

/** Join notes under their headings within `budget`: every note is represented, the longest ones give way first. */
export function fitNotes(notes: { title: string; text: string }[], budget: number): string {
	const heads = notes.reduce((n, x) => n + x.title.length + 7, 0);          // "### " + title + newlines
	const cap = fairCap(notes.map((n) => n.text.length), budget - heads);
	return notes.map((n) => `### ${n.title}\n${trimNote(n.text, cap)}`).join("\n\n");
}

/** End a text at a sentence if there is one in its second half, otherwise at a word. */
function shorten(s: string, max: number): string {
	if (s.length <= max) return s;
	if (max < 2) return "";
	const t = s.slice(0, max - 1);
	const stop = Math.max(t.lastIndexOf(". "), t.lastIndexOf("! "), t.lastIndexOf("? "));
	if (stop > max / 2) return t.slice(0, stop + 1);
	const space = t.lastIndexOf(" ");
	return `${space > max / 2 ? t.slice(0, space) : t}…`;
}

/** Summaries of the earlier chapters within `budget`: the most recent ones stay whole, older ones are shortened, none disappears. */
export function fitSummaries(lines: string[], budget: number, recent = 12): string {
	if (lines.reduce((n, l) => n + l.length + 1, 0) <= budget) return lines.join("\n");
	const from = Math.max(0, lines.length - recent);
	const older = lines.slice(0, from);
	let last = lines.slice(from);
	const lastCap = fairCap(last.map((l) => l.length + 1), older.length ? budget * 0.6 : budget);
	last = last.map((l) => shorten(l, lastCap - 1));
	const used = last.reduce((n, l) => n + l.length + 1, 0);
	const cap = fairCap(older.map((l) => l.length + 1), budget - used);
	return [...older.map((l) => shorten(l, cap - 1)), ...last].join("\n");
}

/** A bible note without the facts that were collected from one chapter: when that chapter is checked, it must not prove itself right. */
export function withoutFactsFrom(text: string, chapter: string | null): string {
	if (!chapter || !text.includes(`[[${chapter}`)) return text;
	return text.split("\n").filter((l) => {
		if (!/^\s*[-*] /.test(l)) return true;
		const links = [...l.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1].trim());
		return !links.length || links.some((x) => x !== chapter);        // a fact that another chapter states too stays
	}).join("\n");
}

/** A renamed or moved note or folder: carry everything remembered under its old path over to the new one. */
export function movePaths<T>(map: Record<string, T>, from: string, to: string): boolean {
	let moved = false;
	for (const key of Object.keys(map)) {
		if (key !== from && !key.startsWith(from + "/")) continue;
		map[to + key.slice(from.length)] = map[key];
		delete map[key];
		moved = true;
	}
	return moved;
}

/** An AI running on this computer or in the home network: it needs no API key. */
export function isLocalAddress(url: string): boolean {
	const host = (/^[a-z]+:\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(url.trim())?.[1] ?? "").toLowerCase();
	return host === "localhost" || host === "[::1]" || host.endsWith(".local") || (/^\d+\.\d+\.\d+\.\d+$/.test(host) && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host));
}
