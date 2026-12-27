// No AI: every kind of result can be shown in the panel, and every dialog opens. Run before spending anything.
export default async ({ app, plugin, story }) => {
	globalThis.onModal = () => false;
	const root = story(), file = app.vault.getMarkdownFiles().find((f) => /Chapters\//.test(f.path));
	app.open(file);
	const p = await plugin.openPanel();
	const item = { path: file.path, name: file.basename, quote: "a", replacement: "b", reason: "c", kind: "book" };
	const kinds = [{ kind: "loading", title: "x" }, { kind: "error", title: "x", message: "y" }, { kind: "improve", file, original: "a", from: 0, feedback: "f", options: [{ label: "l", text: "t", why: "w" }] },
		{ kind: "review", file, summary: "s", strengths: ["a"], notes: [{ area: "a", note: "n" }], passages: [{ quote: "q", problem: "p", suggestion: "s" }] },
		{ kind: "continuity", file, issues: [{ quote: "q", problem: "p", source: "s", suggestion: "x" }] }, { kind: "finish", file, summary: "s", conflicts: ["c"], facts: [{ subject: "a", kind: "world", fact: "f", isNew: true }] },
		{ kind: "changes", rootPath: root.path, instruction: "i", title: "t", notes: [{ area: "a", note: "n" }], items: [item, { ...item, state: "applied" }, { ...item, manual: true }], failed: ["f"], stamp: "s", stopped: false },
		{ kind: "conflicts", rootPath: root.path, conflicts: [{ topic: "t", a: { claim: "a", where: "w", quote: "q" }, b: { claim: "b", where: "w", quote: "q" }, question: "?", certain: true }] }, { kind: "ideas", file, request: "r", ideas: [{ title: "t", idea: "i", why: "w" }] }];
	for (const k of kinds) { p.show(k); console.log("shown", k.kind, p.contentEl.textContent.length > 0 ? "" : "EMPTY"); }
	for (const id of ["new-story", "write-all-ai", "review-book", "change-story", "brainstorm", "book-checks", "import-book", "export-book"]) { try { plugin.commands[id].callback(); await new Promise((r) => setTimeout(r, 30)); console.log("ran", id, "|", globalThis.modalNow?.title ?? ""); globalThis.modalNow = null; } catch (e) { console.log("BROKEN", id, e.message); } }
	plugin.settingTab.display(); console.log("settings ok");
};
