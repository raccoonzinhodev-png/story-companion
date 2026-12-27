// Free: answers an AI really can give, and an Obsidian whose metadata cache is a moment behind. No network.
// node tests/live/run.mjs <plugin.cjs> <copy of a vault with written chapters> tests/live/review.mjs
export default async ({ app, plugin, story }) => {
	const w = plugin.writer, root = story(), say = (ok, what, more = "") => console.log(ok ? "PASS" : "FAIL", what, more);
	const files = app.vault.getMarkdownFiles().filter((f) => /\/Chapters\/\d/.test(f.path) && !/Backups/.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));
	const text = "Anna put the lamp on the table and looked at the door. The rain had stopped.\n\nBen came in with the letter in his hand. He did not sit down.\n\n" + "Nothing else moved in the house that night. ".repeat(20).trim();
	const m = { block: "", ctx: {}, previous: "", earlier: [], threads: [] }, realAsk = w.ask;
	const issue = (quote) => ({ quote, problem: "p " + quote, source: "", certainty: "ai" });

	w.ask = async () => ({ edits: [{ n: 1, quote: "The rain had stopped." }] });
	let r = await w.repair(m, files[1], text, [issue("The rain had stopped.")]);
	say(r.text.includes("The rain had stopped.") && r.open.length === 1, "repair without new wording deletes nothing and stays open");
	w.ask = async () => ({ edits: [{ quote: "The rain had stopped." }] });
	say((await w.lineEdit(m, text)).includes("The rain had stopped."), "line edit without new wording deletes nothing");
	w.ask = async () => ({ edits: [{ quote: "The rain had stopped.", replacement: "" }] });
	say(!(await w.lineEdit(m, text)).includes("The rain had stopped."), "line edit that asks for a cut still cuts");
	w.ask = async () => ({ edits: [{ n: 1, quote: "Ben came in with the letter in his hand.", replacement: "Ben came in with nothing." }, { n: 2, quote: "with the letter in his hand. He did not sit down.", replacement: "with a box. He sat." }] });
	r = await w.repair(m, files[1], text, [issue("Ben came in with the letter in his hand."), issue("He did not sit down.")]);
	say(r.open.length === 1, "a repair that could not be applied stays open", `| open ${r.open.length}`);
	w.ask = realAsk;

	const realText = plugin.ai.text, realEdit = w.lineEdit, realRecord = w.record; let drafts = 0;
	plugin.settings.verifyDrafts = false; w.lineEdit = async (_m, t) => t; w.record = async () => ({ summary: "", endState: "", threads: [], facts: [] });
	const count = async (t) => { drafts = 0; plugin.ai.text = async () => { drafts++; return t; }; await w.draft(root, files[1], "", () => {}); return drafts; };
	let n = await count("他把灯放在桌子上，看着门。雨已经停了。\n\n".repeat(200)); say(n === 1, "a full Chinese chapter is written once", `| ${n}`);
	n = await count("ฝนหยุดแล้วเขาวางตะเกียงไว้บนโต๊ะ\n\n".repeat(250)); say(n === 1, "a full Thai chapter is written once", `| ${n}`);
	n = await count("The rain had stopped and he went home. ".repeat(20)); say(n === 2, "a much too short chapter is still tried again", `| ${n}`);
	plugin.ai.text = realText; w.lineEdit = realEdit; w.record = realRecord;

	const cache = app.metadataCache.getFileCache, old = new Map(files.map((f) => [f.path, cache(f)]));
	app.metadataCache.getFileCache = (f) => old.get(f.path) ?? cache(f);          // as it was before the chapter was finished
	await app.fileManager.processFrontMatter(files[0], (fm) => { fm.summary = "NEW-SUMMARY"; fm["end-state"] = "NEW-END"; fm["open-threads"] = ["NEW-THREAD"]; });
	const mat = await w.material(root, files[1], await app.vault.read(files[1]));
	say(mat.block.includes("NEW-END") && mat.threads[0] === "NEW-THREAD", "the next chapter knows how the last one ended");
	say(mat.ctx.earlier.includes("NEW-SUMMARY"), "and has its summary");
	app.metadataCache.getFileCache = cache;

	// the author starts writing chapter 2 while the AI works on it
	for (const f of files.slice(0, 2)) await app.vault.process(f, (x) => { const i = x.indexOf("> [!note]"); return i < 0 ? x : x.slice(0, i); });
	const own = "This is my own first paragraph, and nobody else may touch it. ".repeat(6).trim(), draft = w.draft, read = w.readBook;
	plugin.settings.verifyDrafts = true; plugin.settings.apiKey = "test"; plugin.preflight = async () => true;
	globalThis.onModal ??= async (d) => { if (/remaining chapters/i.test(d.title)) await [...d.contentEl.find("button"), ...(d.contentEl.settings ?? []).flatMap((s) => s.controls)].find((b) => /write|start|go|continue/i.test(b.textContent ?? b.text ?? ""))?.fire?.("click"); };
	w.draft = async (_r, f) => { if (f === files[1]) await app.vault.process(f, (x) => `${x.trimEnd()}\n\n${own}\n`); return { text: "The AI wrote this chapter about the lamp. ".repeat(10), left: [], checked: true, summary: "s", endState: "e", threads: [], facts: [] }; };
	w.readBook = async () => [{ problem: "x", proof: "y", edits: [{ path: files[1].path, name: files[1].basename, quote: "This is my own first paragraph", replacement: "CHANGED" }] }];
	await plugin.writeRemaining(root);
	const after = await app.vault.read(files[1]);
	say((await app.vault.read(files[0])).includes("The AI wrote"), "the empty chapter was written");
	say(after.includes(own) && !after.includes("CHANGED"), "text the author typed meanwhile is never changed");
	w.draft = draft; w.readBook = read;

	// building the bible: the last step fails, the author runs it again (and once more later: nothing twice)
	const json = plugin.ai.json; let read1 = 0, fail = true;
	const people = app.vault.getMarkdownFiles().filter((f) => /Story Bible\/Characters\//.test(f.path)).map((f) => f.basename);
	for (const f of files) await app.vault.process(f, (x) => `${x.split("> [!note]")[0].trimEnd()}\n\n${"The lamp stood on the table and the rain went on. ".repeat(12)}\n`);
	for (const f of app.vault.getMarkdownFiles().filter((x) => /Story Bible\//.test(x.path))) await app.vault.process(f, (x) => x.split("## From the chapters")[0]);
	plugin.ai.json = async (sys, user) => {
		if (/^BOOK:/.test(user)) { if (fail) throw new Error("server down"); return { characters: people.map((name) => ({ name })), places: [] }; }
		read1++; return { summary: "A summary.", events: ["e"], characters: [{ name: people[0], facts: [`fact number ${read1}`] }], places: [], world: [], timeline: [] };
	};
	const facts = async () => ((await app.vault.read(app.vault.getMarkdownFiles().find((f) => f.basename === people[0]))).match(/fact number/g) ?? []).length;
	await plugin.buildBible(root, null); fail = false; await plugin.buildBible(root, null);
	say(await facts() === files.length && read1 === files.length, "a bible build that failed goes on with every chapter's facts", `| ${await facts()} of ${files.length} facts, ${read1} chapters read`);
	await plugin.buildBible(root, null); say(await facts() === files.length, "building it again files nothing twice", `| ${await facts()}`);
	plugin.ai.json = json;
};
