// Turns chapter notes into a clean book model for export. Pure functions (no Obsidian), unit-tested.

export interface Run { text: string; b?: boolean; i?: boolean; }
export type Block = { type: "p"; runs: Run[] } | { type: "break" } | { type: "h"; text: string };
export interface Chapter { title: string; blocks: Block[]; }
export interface BookMeta {
	title: string; subtitle: string; author: string; language: string;
	copyright: string; dedication: string;
}
export interface Book { meta: BookMeta; chapters: Chapter[]; }

/** Parse inline Markdown into runs: **bold**, *italic* / _italic_, ***both***. Links and embeds become plain text. */
export function inline(src: string): Run[] {
	let s = src
		.replace(/%%.*?%%/g, "")
		.replace(/!\[\[[^\]]*\]\]/g, "")
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]]+)\]\]/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/\[\^[^\]]*\]/g, "")
		.replace(/==([^=]+)==/g, "$1")
		.replace(/<[^>]+>/g, "");
	const runs: Run[] = [];
	let b = false, i = false, buf = "";
	const push = () => { if (buf) runs.push({ text: buf, ...(b ? { b } : {}), ...(i ? { i } : {}) }); buf = ""; };
	for (let k = 0; k < s.length; k++) {
		const c = s[k];
		if (c === "\\" && k + 1 < s.length) { buf += s[++k]; continue; }
		const prev = s[k - 1] ?? " ", next = s[k + 1] ?? " ";
		if ((c === "*" || c === "_") && next === c) {          // ** or __ = bold
			push(); b = !b; k++; continue;
		}
		if (c === "*") {                                         // * = italic
			if (!i && /\s/.test(next)) { buf += c; continue; }   // a lone "*" with a space after is just a star
			push(); i = !i; continue;
		}
		if (c === "_") {                                         // _ = italic only at word edges (snake_case stays)
			const opens = !i && !/\w/.test(prev) && !/\s/.test(next);
			const closes = i && !/\w/.test(next);
			if (opens || closes) { push(); i = !i; continue; }
		}
		buf += c;
	}
	push();
	// merge neighbours with the same style
	const out: Run[] = [];
	for (const r of runs) {
		const last = out[out.length - 1];
		if (last && !!last.b === !!r.b && !!last.i === !!r.i) last.text += r.text; else out.push({ ...r });
	}
	return out;
}

/** Parse one chapter note. Title = first "# " heading, else the file name without its number. */
export function parseChapter(doc: string, fileName: string): Chapter {
	const lines = doc.replace(/\r/g, "").split("\n").flatMap(separateBreaks);
	let i = 0;
	if (lines[0] === "---") { const end = lines.indexOf("---", 1); if (end > 0) i = end + 1; }
	let title = "";
	const blocks: Block[] = [];
	let inFence = false, inComment = false, inCallout = false;
	for (; i < lines.length; i++) {
		const raw = lines[i];
		const t = raw.trim();
		if (inFence) { if (/^(```|~~~)/.test(t)) inFence = false; continue; }
		if (/^(```|~~~)/.test(t)) { inFence = true; continue; }
		if (inComment) { if (t.includes("%%")) inComment = false; continue; }
		if (t.startsWith("%%") && !(t.length > 2 && t.endsWith("%%") && t.indexOf("%%", 2) === t.length - 2)) { inComment = true; continue; }
		if (inCallout) { if (t.startsWith(">")) continue; inCallout = false; }
		if (/^>\s*\[!/.test(t)) { inCallout = true; continue; }       // plan callouts and other callouts are notes, not prose
		if (!t) continue;
		const h = t.match(/^(#{1,6})\s+(.*)$/);
		if (h) {
			if (!title && h[1].length === 1) title = h[2].trim();
			else blocks.push({ type: "h", text: inline(h[2]).map((r) => r.text).join("") });
			continue;
		}
		if (/^(-{3,}|\*{3,}|_{3,}|\*\s\*\s\*|#)$/.test(t) || t === "* * *") {
			if (blocks.length && blocks[blocks.length - 1].type !== "break") blocks.push({ type: "break" });
			continue;
		}
		if (t.startsWith("|") || t.startsWith("![[")) continue;
		const text = t.replace(/^>\s?/, "");          // a plain quote line in prose = a normal paragraph
		const runs = inline(text);
		if (runs.some((r) => r.text.trim())) blocks.push({ type: "p", runs });
	}
	while (blocks.length && blocks[blocks.length - 1].type === "break") blocks.pop();
	if (!title) title = fileName.replace(/\.md$/i, "").replace(/^\d+[\s._-]*/, "").trim() || fileName;
	return { title, blocks };
}

export function wordCount(book: Book, count = (s: string) => s.split(/\s+/).filter(Boolean).length): number {
	let n = 0;
	for (const c of book.chapters) for (const b of c.blocks) if (b.type === "p") n += count(b.runs.map((r) => r.text).join(""));
	return n;
}

export function escapeXml(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Dashes and ellipses for print: -- -> —, ... -> … (these change the length of the text). */
export function dashes(s: string): string {
	return s.replace(/---/g, "—").replace(/--/g, "—").replace(/\.\.\./g, "…");
}

/** Straight quotes to curly ones. Never changes the length, so it can run over a paragraph made of several styles. */
export function curlyQuotes(s: string): string {
	return s
		.replace(/(^|[\s([{—–-])(['‘]?)"/g, "$1$2“").replace(/"/g, "”")
		.replace(/(^|[\s([{—–“-])'(?=(?:[Tt](?:is|was|were|will)|em|til|bout|cause|n|\d0s|\d\d)(?![\p{L}\p{N}]))/gu, "$1’")      // 'tis, 'em, '90s: an apostrophe, not an opening quote
		.replace(/(^|[\s([{—–“-])'/g, "$1‘").replace(/'/g, "’");
}

/** Smart quotes and dashes for print: "..." -> “...”, '...' -> ‘...’, -- -> —, ... -> … */
export function typographic(s: string): string { return curlyQuotes(dashes(s)); }

/** A scene break stuck to a paragraph ("* * * I woke up", "...the end. * * *") goes on its own line. Common in books imported from a PDF. */
export function separateBreaks(line: string): string[] {
	if (/^[\s*]+$/.test(line) && line.replace(/\s/g, "").length > 3) return ["* * *"];          // a break written twice
	const parts = line
		.replace(/^\s*(?:(?:\*[ \t]?\*[ \t]?\*|⁂)[ \t]+)+(?=\S)/, "\u0001")
		.replace(/(?:[ \t]+(?:\*[ \t]+\*[ \t]+\*|⁂)(?=[ \t]|$))+[ \t]*/g, "\u0001")
		.split("\u0001");
	if (parts.length === 1) return [line];
	const out: string[] = [];
	parts.forEach((p, i) => { if (i) out.push("* * *"); if (p.trim()) out.push(p.trim()); });
	return out;
}

const CHAPTER_WORD: Record<string, string> = { en: "Chapter", it: "Capitolo", es: "Capítulo", pt: "Capítulo", fr: "Chapitre", de: "Kapitel", nl: "Hoofdstuk", sv: "Kapitel", da: "Kapitel", no: "Kapittel", nb: "Kapittel", fi: "Luku", pl: "Rozdział", cs: "Kapitola", ro: "Capitolul", hu: "Fejezet", tr: "Bölüm", ru: "Глава", uk: "Розділ", bg: "Глава", el: "Κεφάλαιο" };
const UNNUMBERED = /^(prologue|epilogue|interlude|intermission|foreword|preface|introduction|afterword|prologo|epilogo|interludio|prefazione|introduzione|prólogo|epílogo|prefacio|introducción|introdução|prefácio|épilogue|préface|avant-propos|prolog|epilog|vorwort|nachwort|einleitung|proloog|epiloog|voorwoord|пролог|эпилог|епілог)(?![\p{L}])/iu;

/** The small line above each chapter title ("Chapter 3"). Empty for a prologue or epilogue (they aren't counted either) and when the title says it already. */
export function chapterLabels(titles: string[], language: string): string[] {
	const word = CHAPTER_WORD[language.toLowerCase().split(/[-_]/)[0]] ?? "";
	let n = 0;
	return titles.map((t) => {
		const title = t.trim();
		if (UNNUMBERED.test(title)) return "";
		n++;
		const low = title.toLowerCase();
		if (low === String(n) || [word, "Chapter"].some((w) => w && low.startsWith(w.toLowerCase() + " ") && /^\s*(\d+|[ivxlc]+|[\p{L}-]+)\s*([.:–—-]|$)/iu.test(title.slice(w.length)))) return "";
		return word ? `${word} ${n}` : String(n);
	});
}

/** A stable book id (in the form of a UUID) from the title and author. */
export function hashId(s: string): string {
	let hex = "";
	for (let k = 0; k < 4; k++) {
		let h = (0x811c9dc5 ^ (k * 0x9e3779b1)) >>> 0;
		for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
		h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
		hex += ((h ^ (h >>> 13)) >>> 0).toString(16).padStart(8, "0");
	}
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}
