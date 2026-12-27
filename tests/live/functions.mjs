// Run the other AI functions on a written story and check what comes back. args: chapter number, json file with planted mistakes [{find, replace, look}]
import fs from "node:fs";
export default async ({ app, plugin, story, args }) => {
	const root = story(), files = () => app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(`${root.path}/Chapters/`)).sort((a, b) => a.path.localeCompare(b.path));
	const file = files()[Number(args[0]) - 1];
	const planted = args[1] ? JSON.parse(fs.readFileSync(args[1], "utf8")) : [];
	const only = args[2]?.split(",");
	const original = await app.vault.read(file);
	let bad = 0;
	const ok = (name, good, note = "") => { if (!good) bad++; console.log(`${good ? "PASS" : "FAIL"} ${name}${note ? ` | ${note}` : ""}`); };
	const result = async () => { const t = Date.now(); for (;;) { const r = plugin.panel()?.result; if (r && r.kind !== "loading") return [r, `${Math.round((Date.now() - t) / 1000)}s`]; await new Promise((x) => setTimeout(x, 200)); } };
	const command = async (id) => { plugin.panel()?.show({ kind: "loading", title: "" }); plugin.commands[id].callback(); return result(); };
	const inText = (q, t) => t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").includes(q.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"));
	const run = async (name, fn) => { if (only && !only.includes(name)) return; try { await fn(); } catch (e) { ok(name, false, e.stack.slice(0, 300)); } };

	await run("live", async () => {
		const host = plugin.liveHost();
		const a = await host.checkParagraph(file, "Their was no body in the harbour when she arived, and the boats was already gone.");
		ok("live check finds planted slips", a.length >= 3, a.map((i) => `${i.quote}→${i.suggestion}`).join("; "));
		const good = original.split("\n\n").filter((p) => p.length > 150 && !/^[>#-]/.test(p)).slice(0, 5);
		const n = (await Promise.all(good.map((p) => host.checkParagraph(file, p)))).flat().filter((i) => /spelling|grammar/.test(i.type));
		ok("live check leaves correct paragraphs alone", n.length <= 1, n.map((i) => `${i.quote}→${i.suggestion}`).join("; "));
	});
	await run("improve", async () => {
		const ed = app.open(file); const p = original.split("\n\n").filter((x) => x.length > 200 && !/^[>#-]/.test(x))[1];
		ed.sel = p; ed.at = original.indexOf(p); plugin.panel()?.show({ kind: "loading", title: "" });
		plugin.commands["improve-passage"].editorCallback(ed);
		const [r, s] = await result();
		ok("improve: feedback and 3 rewrites", r.kind === "improve" && r.options.length === 3 && r.feedback.length > 40 && r.options.every((o) => o.text.length > p.length * 0.3), `${s} ${r.message ?? r.options.map((o) => o.label).join(", ")}`);
	});
	await run("review", async () => {
		app.open(file); const [r, s] = await command("review-chapter");
		const found = r.passages?.filter((x) => inText(x.quote, original)).length;
		ok("review: strengths, notes, passages that exist in the chapter", r.kind === "review" && r.strengths.length >= 2 && r.notes.length >= 1 && found >= r.passages.length * 0.8, `${s} ${r.message ?? `${r.strengths.length} strengths, ${r.notes.length} notes, ${found}/${r.passages.length} passages placed`}`);
		for (const n of r.notes ?? []) console.log(`     ${n.area}: ${n.note.slice(0, 200)}`);
	});
	await run("continuity", async () => {
		let t = original; for (const p of planted) { if (!t.includes(p.find)) { ok(`plant "${p.find}"`, false, "not in the text"); continue; } t = t.replace(p.find, p.replace); }
		await app.vault.modify(file, t); app.open(file);
		const [r, s] = await command("check-continuity");
		await app.vault.modify(file, original);
		if (r.kind !== "continuity") return ok("continuity", false, r.message);
		for (const p of planted) ok(`continuity catches: ${p.look}`, r.issues.some((i) => inText(i.quote, p.replace) || inText(p.replace, i.quote) || new RegExp(p.look, "i").test(`${i.quote} ${i.problem}`)));
		console.log(`     ${s}, ${r.issues.length} reported:`); for (const i of r.issues) console.log(`     - "${i.quote.slice(0, 120)}" ${i.problem.slice(0, 220)}`);
	});
	await run("finish", async () => {
		app.open(file); const [r, s] = await command("finish-chapter");
		ok("finish: summary and facts", r.kind === "finish" && r.summary.length > 100, `${s} ${r.message ?? `${r.facts.length} facts, ${r.conflicts.length} conflicts ${r.conflicts.join(" | ").slice(0, 300)}`}`);
		await app.vault.modify(file, original);
	});
	await run("ideas", async () => {
		app.open(file); const [r, s] = await command("brainstorm");
		ok("ideas: 6 with reasons", r.kind === "ideas" && r.ideas.length === 6 && r.ideas.every((i) => i.idea && i.why), `${s} ${r.message ?? r.ideas.map((i) => i.title).join(", ")}`);
	});
	await run("notes", async () => {
		const [r, s] = await command("check-notes");
		ok("notes check runs", r.kind === "conflicts", `${s} ${r.message ?? r.conflicts.map((c) => `${c.certain ? "" : "(maybe) "}${c.topic}: ${c.a.claim} / ${c.b.claim}`).join(" | ").slice(0, 900)}`);
	});
	await run("change", async () => {
		const who = args[3], to = args[4]; plugin.panel()?.show({ kind: "loading", title: "" });
		await plugin.changeStory(root, { instruction: `Rename ${who} to ${to} everywhere.`, scope: "all", auto: true, useSuggestions: false }, file, "");
		const r = plugin.panel().result; const rest = [];
		for (const f of app.vault.getMarkdownFiles().filter((f) => f.path.startsWith(root.path) && !/Backups/.test(f.path))) { const t = (await app.vault.read(f)).split("## My original idea")[0]; const n = t.replace(/^---\n[\s\S]*?\n---/, "").split(new RegExp(`\\b${who}\\b`)).length - 1; if (n) rest.push(`${f.basename} ×${n}`); }
		ok(`change: ${who} → ${to} everywhere`, !rest.length && !r.failed?.length, `${r.items?.length} edits; left: ${rest.join(", ") || "none"} ${r.failed?.join("; ") ?? ""}`);
	});
	await run("marketing", async () => {
		await new Promise((res) => { const w = setInterval(() => { if (app.opened.some((p) => /Marketing pack/.test(p)) || plugin.panel()?.result?.kind === "error") { clearInterval(w); res(); } }, 200); plugin.marketing(root); });
		const f = app.vault.getAbstractFileByPath(`${root.path}/Publish/Marketing pack.md`); const t = f ? await app.vault.read(f) : "";
		ok("marketing pack", t.length > 1500, plugin.panel()?.result?.message ?? `${t.length} characters`); console.log(t.slice(0, 1500).replace(/^/gm, "     "));
	});
	await run("bookreview", async () => {
		const all = await plugin.chapterTexts(root); const t = Date.now();
		await plugin.runBookReview(root, all, { again: true, wording: false });
		const r = plugin.panel().result;
		ok("book review", r.kind === "changes" && !r.failed.length, `${Math.round((Date.now() - t) / 1000)}s ${r.message ?? `${r.items.length} passages, ${r.notes.length} notes ${r.failed.join("; ")}`}`);
		for (const i of r.items ?? []) console.log(`     [${i.kind}] ${i.name}: "${i.quote.slice(0, 100)}" → "${i.replacement.slice(0, 100)}" ${i.reason.slice(0, 220)}`);
		for (const n of r.notes ?? []) console.log(`     ${n.area}: ${n.note.slice(0, 250)}`);
	});
	console.log(bad ? `${bad} FAILED` : "ALL PASSED");
};
