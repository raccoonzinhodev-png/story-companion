import { Editor, MarkdownView, Notice, Plugin, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { AiClient, NO_KEY, Usage } from "./ai";
import { separateBreaks } from "./book";
import { fitNotes, movePaths, withoutFactsFrom } from "./context";
import { DEFAULT_SETTINGS, Settings, SettingsTab } from "./settings";
import { LiveHost, checkerOf, liveExtension } from "./live";
import { CompanionPanel, PANEL_VIEW, PanelResult, SavedReview, editorView } from "./panel";
import { BrainstormModal, NewStoryModal } from "./modals";
import * as P from "./prompts";
import { PlacedIssue, RawIssue, arr, cut, findQuote, dropConflicting, hash, obj, objs, placeIssues, chapterFromReply, proseBlocks, proseOnly, str, strs } from "./text";
import { BIBLE, ImportedMeta, StoryContext, addFact, appendToStory, bibleNames, chapterFiles, contextBlock, createImportedStory, readLimits, setReadSize, storyContext, storyRoot, writeReconstruction, writeStory } from "./story";
import { IMPORT_EXTENSIONS, ImportModal, ImportRequest } from "./importer";
import { ChapterAnalysis, chapterFacts, digest, parseAnalysis } from "./analysis";
import { storyNote } from "./publish";
import { CoverModal, ExportModal, PUBLISH, excerpt, marketingNote, saveStoryMeta, storyMeta, writeText } from "./publish";
import { TUTORIAL, TUTORIAL_NAME } from "./tutorial";
import { ChangeItem, ChangeModal, ChangeRequest, ConfirmModal, Question, QuestionsModal, ReviewModal, ReviewOptions, Scope, applyChanges, filesForScope, stamp } from "./changes";
import { Corpus, Entry, Violation, applyEdits, buildCorpus, localChecks, mentioned, nameHints, nameMatcher, normalizeForProof, partsOf, passagesMentioning, proofHolds, relatedEvidence, touchesInserted, validConflicts, withoutFlipFlops, conflictKey } from "./verify";
import type { Conflict } from "./verify";
import { styleChecks, endingOf } from "./style";
import { ChapterText, BookChecks, checkBook, overused, scrubNotes, strayNotes } from "./bookcheck";

/** Bump REVIEW_VERSION when the review itself gets a new kind of check: chapters reviewed by the old version are then reviewed again. */
const REVIEW_VERSION = 5;
const reviewKey = (raw: string) => `${hash(raw)}|r${REVIEW_VERSION}`;

export default class StoryCompanion extends Plugin {
	settings!: Settings;
	ai!: AiClient;
	private cache = new Map<string, PlacedIssue[]>();
	private statusEl: HTMLElement | null = null;
	private lastView: MarkdownView | null = null;
	private saveTimer: number | null = null;
	private lastErrorAt = 0;

	async onload() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<Settings> | null);
		setReadSize(this.settings.readSize);
		this.ai = new AiClient(() => this.settings, (u) => this.addUsage(u));
		this.addSettingTab(new SettingsTab(this.app, this));
		this.registerView(PANEL_VIEW, (leaf) => new CompanionPanel(leaf, this));
		this.registerEditorExtension(liveExtension(this.liveHost()));
		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass("sc-status");

		this.addRibbonIcon("feather", "Story Companion", () => this.openPanel());
		this.app.workspace.onLayoutReady(async () => {
			if (!this.settings.tutorialShown) {
				this.settings.tutorialShown = true;
				await this.saveSettings();
				await this.openTutorial();
			}
		});
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			if (leaf?.view instanceof MarkdownView) this.lastView = leaf.view;
			this.panel()?.renderLive();
		}));
		this.registerEvent(this.app.vault.on("rename", (f, old) => this.onRename(f.path, old)));
		this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
			if (file instanceof TFile && IMPORT_EXTENSIONS.includes(file.extension.toLowerCase()) && file.extension.toLowerCase() !== "md")
				menu.addItem((i) => i.setTitle("Import as a Story Companion story").setIcon("book-open").onClick(() => this.importBook(file)));
		}));
		this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor) => {
			if (!editor.getSelection().trim()) return;
			menu.addItem((i) => i.setTitle("Improve this passage").setIcon("wand-2").onClick(() => this.improve(editor)));
		}));

		this.addCommand({ id: "open-panel", name: "Open the companion panel", callback: () => this.openPanel() });
		this.addCommand({ id: "new-story", name: "Plan a new story from an idea", callback: () => this.newStory() });
		this.addCommand({ id: "improve-passage", name: "Improve the selected passage (or the current paragraph)", editorCallback: (e) => this.improve(e) });
		this.addCommand({ id: "review-chapter", name: "Review this chapter", callback: () => this.review() });
		this.addCommand({ id: "check-continuity", name: "Check this chapter's continuity", callback: () => this.continuity() });
		this.addCommand({ id: "finish-chapter", name: "Finish chapter (summary and new facts for the bible)", callback: () => this.finish() });
		this.addCommand({ id: "brainstorm", name: "Get ideas", callback: () => this.brainstorm() });
		this.addCommand({ id: "check-whole-note", name: "Check the whole note for grammar and style", callback: () => this.checkWholeNote() });
		this.addCommand({ id: "design-cover", name: "Design a cover", callback: () => this.withStory((root) => new CoverModal(this.app, root).open()) });
		this.addCommand({ id: "export-book", name: "Export book (EPUB, print PDF, DOCX)", callback: () => this.withStory((root) => new ExportModal(this.app, root).open()) });
		this.addCommand({ id: "marketing-pack", name: "Create the marketing pack", callback: () => this.withStory((root) => this.marketing(root)) });
		this.addCommand({ id: "write-chapter-ai", name: "Write this chapter with AI (empty chapters only)", callback: () => this.writeThisChapter() });
		this.addCommand({ id: "write-all-ai", name: "Write all remaining empty chapters with AI", callback: () => this.withStory((root) => void this.writeRemaining(root)) });
		this.addCommand({ id: "check-notes", name: "Check my notes for contradictions (bible, overview, chapter summaries)", callback: () => this.withStory((root) => void this.checkNotes(root)) });
		this.addCommand({ id: "review-book", name: "Review the whole book (what is written so far)", callback: () => this.withStory((root) => this.reviewBook(root)) });
		this.addCommand({ id: "reopen-review", name: "Reopen the last book review", callback: async () => {
			const saved = this.settings.lastReview;
			if (!saved) { new Notice("There is no saved book review yet."); return; }
			(await this.openPanel()).show(saved.result);
		} });
		this.addCommand({ id: "book-checks", name: "Check the book for repeated phrases, repeated titles and leftover notes (free)", callback: () => this.withStory((root) => void this.bookChecks(root)) });
		this.addCommand({ id: "change-story", name: "Ask the AI to change the story (chapters, whole book or bible)", callback: () => this.changeDialog() });
		this.addCommand({ id: "answer-questions", name: "Answer the story's open questions", callback: () => this.withStory((root) => void this.answerQuestions(root)) });
		this.addCommand({ id: "import-book", name: "Import a book I already wrote (PDF, EPUB, DOCX, text)", callback: () => this.importBook() });
		this.addCommand({ id: "build-bible", name: "Build the story bible and chapter summaries from the written chapters (AI)", callback: () => this.withStory((root) => void this.buildBible(root, null)) });
		this.addCommand({ id: "open-tutorial", name: "Open the tutorial", callback: () => this.openTutorial() });
		this.addCommand({ id: "toggle-live", name: "Turn checking while I write on or off", callback: async () => {
			this.settings.liveCheck = !this.settings.liveCheck;
			await this.saveSettings();
			new Notice(`Checking while you write: ${this.settings.liveCheck ? "on" : "off"}`);
		} });
	}

	onunload() { if (this.saveTimer !== null) { window.clearTimeout(this.saveTimer); void this.saveData(this.settings); } }

	/** How many requests big jobs send at the same time. */
	private get lanes(): number { return Math.min(6, Math.max(1, Math.round(this.settings.parallel) || 3)); }

	/** A renamed chapter or story keeps its review history (otherwise the next review would pay for it again). */
	private onRename(path: string, old: string) {
		const s = this.settings;
		let moved = false;
		for (const map of [s.reviewHash, s.reviewLog, s.conflictSeen, s.conflictIgnored] as Record<string, unknown>[]) moved = movePaths(map, old, path) || moved;
		const r = s.lastReview?.result;
		const to = (p: string) => p === old || p.startsWith(old + "/") ? path + p.slice(old.length) : p;
		if (r) { r.rootPath = to(r.rootPath); for (const i of r.items) i.path = to(i.path); moved = true; }
		if (moved) this.saveSoon();
	}

	/** Passages of the last book review that are still open. */
	reviewLeft(): number { return this.settings.lastReview?.result.items.filter((i) => !i.state).length ?? 0; }

	async saveSettings() { setReadSize(this.settings.readSize); await this.saveData(this.settings); this.panel()?.renderLive(); }

	private saveSoon() {
		if (this.saveTimer !== null) return;
		this.saveTimer = window.setTimeout(() => { this.saveTimer = null; void this.saveData(this.settings); }, 5000);
	}

	private addUsage(u: Usage) {
		const s = this.settings.usage;
		s.requests += u.requests; s.promptTokens += u.promptTokens; s.completionTokens += u.completionTokens; s.cacheHitTokens = (s.cacheHitTokens ?? 0) + (u.cacheHitTokens ?? 0);
		this.saveSoon();
	}

	ignore(key: string) {
		if (!this.settings.ignored.includes(key)) this.settings.ignored.push(key);
		if (this.settings.ignored.length > 2000) this.settings.ignored.splice(0, 500);
		this.saveSoon();
	}

	/** The note the author is working on, even when the companion panel has focus. */
	lastMarkdownView(): MarkdownView | null {
		const ws = this.app.workspace;
		const active = ws.getActiveViewOfType(MarkdownView);
		if (active?.file) return active;
		const leaves = ws.getLeavesOfType("markdown");
		if (this.lastView?.file && leaves.some((l) => l.view === this.lastView)) return this.lastView;
		const recent = ws.getMostRecentLeaf();
		if (recent?.view instanceof MarkdownView && recent.view.file) return recent.view;
		const any = leaves.find((l) => (l.view as MarkdownView).file);
		return any ? (any.view as MarkdownView) : null;
	}

	// ---------- live checking ----------

	private liveHost(): LiveHost {
		return {
			enabledFor: (file) => this.settings.liveCheck && this.ai.ready && !!file &&
				(this.settings.liveEverywhere || !!storyRoot(this.app, file)),
			delayMs: () => this.settings.liveDelayMs,
			maxAtOnce: () => this.lanes,
			cached: (text) => this.cache.get(hash(text)),
			isIgnored: (key) => this.settings.ignored.includes(key),
			ignore: (key) => this.ignore(key),
			onIssuesChanged: () => this.panel()?.renderLive(),
			setBusy: (n) => this.statusEl?.setText(n > 0 ? "✎ Checking…" : ""),
			checkParagraph: async (file, text) => {
				const root = storyRoot(this.app, file);
				const names = root ? bibleNames(this.app, root) : [];
				try {
					const res = await this.ai.json<{ issues?: RawIssue[] }>(
						P.liveCheckPrompt(this.settings.feedbackLanguage, this.settings.liveStyle),
						`${names.length ? `Character and place names (correct as written): ${names.join(", ")}\n\n` : ""}PARAGRAPH:\n${text}`,
						{ maxTokens: 1500, temperature: 0.1 });
					const issues = placeIssues(text, res.issues ?? []);
					this.cache.set(hash(text), issues);
					if (this.cache.size > 3000) { const oldest = this.cache.keys().next(); if (!oldest.done) this.cache.delete(oldest.value); }
					return issues;
				} catch (e) {
					// don't flood the screen while typing: one notice per minute at most
					if (Date.now() - this.lastErrorAt > 60000) { this.lastErrorAt = Date.now(); new Notice(`Story Companion: ${(e as Error).message}`, 8000); }
					throw e;
				}
			},
		};
	}

	private activeCm(): { view: EditorView; mv: MarkdownView } | null {
		const mv = this.lastMarkdownView();
		const cm = mv ? editorView(mv) : undefined;
		return mv && cm ? { view: cm, mv } : null;
	}

	private checkWholeNote() {
		const a = this.activeCm();
		if (!a) { new Notice("Open a note first."); return; }
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		if (!this.liveHost().enabledFor(a.mv.file)) {
			new Notice("This note isn't in a story folder. Turn on \"Check every note\" in settings, or plan a story first.");
			return;
		}
		const n = proseBlocks(a.view.state.doc.toString()).length;
		new Notice(`Checking ${n} paragraph${n === 1 ? "" : "s"}…`);
		checkerOf(a.view)?.checkAll();
	}

	// ---------- panel ----------

	panel(): CompanionPanel | null {
		const leaf = this.app.workspace.getLeavesOfType(PANEL_VIEW)[0];
		return leaf && leaf.view instanceof CompanionPanel ? leaf.view : null;          // a panel restored with the workspace may still be a placeholder until it's loaded
	}

	async openPanel(): Promise<CompanionPanel> {
		let leaf: WorkspaceLeaf | null = this.app.workspace.getLeavesOfType(PANEL_VIEW)[0] ?? null;
		if (!leaf) {
			leaf = this.app.workspace.getRightLeaf(false);
			if (!leaf) throw new Error("Couldn't open the companion panel.");
			await leaf.setViewState({ type: PANEL_VIEW, active: true });
		}
		await leaf.loadIfDeferred();
		await this.app.workspace.revealLeaf(leaf);
		if (!(leaf.view instanceof CompanionPanel)) throw new Error("Couldn't open the companion panel.");
		return leaf.view;
	}

	/** Run an action: show "Thinking…" in the panel, then the result or a friendly error. */
	private async run(title: string, work: () => Promise<PanelResult | null>) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		const panel = await this.openPanel();
		panel.show({ kind: "loading", title });
		try {
			const r = await work();
			if (r) panel.show(r);
		} catch (e) {
			panel.show({ kind: "error", title, message: (e as Error).message });
		}
	}

	private currentChapter(): { file: TFile; text: string; root: TFolder | null } | null {
		const a = this.activeCm();
		if (!a?.mv.file) { new Notice("Open a chapter first."); return null; }
		return { file: a.mv.file, text: a.view.state.doc.toString(), root: storyRoot(this.app, a.mv.file) };
	}

	// ---------- actions ----------

	private improve(editor: Editor) {
		let text = editor.getSelection();
		let from = editor.posToOffset(editor.getCursor("from"));
		if (!text.trim()) {
			const pos = editor.posToOffset(editor.getCursor());
			const b = proseBlocks(editor.getValue()).find((x) => x.from <= pos && pos <= x.to);
			if (!b) { new Notice("Select a passage, or put the cursor in a paragraph."); return; }
			text = b.text; from = b.from;
		}
		if (text.length > 12000) { new Notice("That's a long selection. Choose a scene or a few paragraphs at a time."); return; }
		const file = this.activeCm()?.mv.file;
		if (!file) return;
		const full = editor.getValue();
		const before = full.slice(Math.max(0, from - 1500), from);
		const after = full.slice(from + text.length, from + text.length + 800);
		void this.run("Improve passage", async () => {
			const root = storyRoot(this.app, file);
			const ctx = root ? await storyContext(this.app, root, file, full) : null;
			const res = obj(await this.ai.json(P.improvePrompt(this.settings.feedbackLanguage),
				[ctx?.overview && `STORY OVERVIEW:\n${ctx.overview}`,
					ctx?.names.length && `Character and place names: ${ctx.names.join(", ")}`,
					`TEXT BEFORE THE PASSAGE (context only, don't rewrite):\n${before}`,
					`PASSAGE TO IMPROVE:\n${text}`,
					`TEXT AFTER (context only):\n${after}`].filter(Boolean).join("\n\n"),
				{ maxTokens: Math.min(8000, 1500 + Math.ceil(text.length / 2) * 3), temperature: 0.6 }));
			const options = objs(res.options).map((o) => ({ label: str(o.label), text: strayNotes(text).length ? str(o.text) : scrubNotes(str(o.text)).text, why: str(o.why) })).filter((o) => o.text.trim());
			return { kind: "improve", file, original: text, from, feedback: str(res.feedback), options };
		});
	}

	private review() {
		const c = this.currentChapter();
		if (!c) return;
		const prose = proseOnly(c.text);
		if (prose.length < 200) { new Notice("This chapter is too short to review yet."); return; }
		void this.run(`Reviewing ${c.file.basename}`, async () => {
			const ctx = c.root ? contextBlock(await storyContext(this.app, c.root, c.file, c.text, true)) : "";
			const res = obj(await this.ai.json(P.reviewPrompt(this.settings.feedbackLanguage),
				`${ctx}\n\nCHAPTER "${c.file.basename}":\n${prose}`, { maxTokens: 8000, temperature: 0.4 }));
			return {
				kind: "review", file: c.file, summary: str(res.summary),
				strengths: strs(res.strengths),
				notes: objs(res.notes).map((n) => ({ area: str(n.area), note: str(n.note) })),
				passages: objs(res.passages).filter((p) => str(p.quote)).map((p) => ({ quote: str(p.quote), problem: str(p.problem), suggestion: str(p.suggestion) })),
			};
		});
	}

	private continuity() {
		const c = this.currentChapter();
		if (!c) return;
		if (!c.root) { new Notice("Continuity needs a story folder with a Story Bible. Plan a story first."); return; }
		const root = c.root;
		void this.run(`Checking continuity of ${c.file.basename}`, async () => {
			const ctx = await storyContext(this.app, root, c.file, c.text, true);
			const chapters = chapterFiles(this.app, root);
			let previous = "";
			for (let i = chapters.findIndex((f) => f.path === c.file.path) - 1; i >= 0 && !previous; i--) {
				const p = proseOnly(await this.app.vault.read(chapters[i])).trim();
				if (p) previous = `END OF THE PREVIOUS CHAPTER ("${chapters[i].basename}"):\n${p.slice(-3000)}`;
			}
			// the same three-layer audit the AI's own chapters get (whole chapter, one narrow pass per character and place, free checks); it only reports
			const found = await this.auditChapter(root, c.file, proseOnly(c.text), contextBlock(ctx), previous, await this.bibleEntries(root, c.file), ctx.earlier, await this.earlierCorpus(root, c.file));
			return {
				kind: "continuity", file: c.file,
				issues: found.filter((i) => i.quote).map((i) => ({ quote: i.quote, problem: i.problem, source: i.source, suggestion: i.fix ?? "" })),
			};
		});
	}

	private finish() {
		const c = this.currentChapter();
		if (!c) return;
		if (!c.root) { new Notice("This needs a story folder with a Story Bible. Plan a story first."); return; }
		const file = c.file, root = c.root;
		void this.run(`Finishing ${file.basename}`, async () => {
			const ctx = await storyContext(this.app, root, file, c.text);
			const res = obj(await this.ai.json(P.finishChapterPrompt(this.settings.feedbackLanguage),
				`NAMES ALREADY IN THE BIBLE: ${ctx.names.join(", ") || "(none)"}\n\nSTORY BIBLE:\n${ctx.bible}\n\nCHAPTER "${file.basename}":\n${proseOnly(c.text)}`,
				{ maxTokens: 4000, temperature: 0.2 }));
			const summary = str(res.summary).trim();
			if (summary) await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm.summary = summary; fm.status = "written"; });
			const conflicts = strs(res.conflicts).filter(Boolean);
			const facts = objs(res.facts).filter((f) => str(f.subject) && str(f.fact)).map((f) => ({ subject: str(f.subject), kind: str(f.kind, "world"), fact: str(f.fact), isNew: !!f.isNew }));
			return { kind: "finish", file, summary, conflicts, facts: dropConflicting(facts, conflicts) };
		});
	}

	// ---------- changes the author asks the AI for ----------

	private changing = false;
	private stopChanging = false;

	/** The suggestions currently shown in the panel (a review or a continuity check), as text for the AI. */
	private panelSuggestions(): { text: string; label: string; file: TFile } | null {
		const r = this.panel()?.result;
		if (!r) return null;
		if (r.kind === "review") {
			const text = [...r.notes.map((n) => `- ${n.area}: ${n.note}`),
				...r.passages.map((p) => `- Passage: "${p.quote}"\n  Problem: ${p.problem}\n  Suggested: "${p.suggestion}"`)].join("\n");
			return text ? { text, label: `The review of ${r.file.basename}`, file: r.file } : null;
		}
		if (r.kind === "continuity" && r.issues.length) {
			const text = r.issues.map((i) => `- Passage: "${i.quote}"\n  Problem: ${i.problem} (${i.source})\n  Suggested: ${i.suggestion ? `"${i.suggestion}"` : "(the author must decide)"}`).join("\n");
			return { text, label: `The continuity check of ${r.file.basename}`, file: r.file };
		}
		return null;
	}

	changeDialog(preset = "", presetScope?: Scope) {
		this.withStory((root) => {
			const current = this.lastMarkdownView()?.file ?? null;
			const sug = this.panelSuggestions();
			const inStory = !!current && current.path.startsWith(root.path + "/");
			new ChangeModal(this.app, { hasChapter: inStory, suggestionsLabel: sug?.label ?? null, preset, presetScope: presetScope ?? (sug && inStory ? "chapter" : undefined) },
				(req) => void this.changeStory(root, req, inStory ? current : sug?.file ?? null, sug?.text ?? "")).open();
		});
	}

	/** Ask the AI for edits across notes, then show them for review (or apply them right away, with backups). */
	private async changeStory(root: TFolder, req: ChangeRequest, current: TFile | null, suggestions: string) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		if (this.changing || this.writing) { new Notice("The AI is already busy with another request."); return; }
		const files = await filesForScope(this.app, root, req.scope, current);
		if (!files.length) { new Notice("There is nothing to change in that selection."); return; }
		this.changing = true; this.stopChanging = false;
		const panel = await this.openPanel();
		panel.show({ kind: "loading", title: "Finding the changes…" });
		let done = 0;
		const notice = new Notice("", 0);
		const progress = () => notice.setMessage(createFragment((d) => {
			d.createDiv({ text: `Looking through ${files.length} note${files.length === 1 ? "" : "s"}… ${done} done` });
			const b = d.createEl("button", { text: "Stop", cls: "mod-warning" });
			b.addEventListener("click", (ev) => { ev.stopPropagation(); this.stopChanging = true; b.setText("Stopping…"); b.disabled = true; });
		}));
		progress();
		const found: ChangeItem[][] = files.map(() => []);
		const failed: string[] = [];
		try {
			const ctx = contextBlock(await storyContext(this.app, root, null));
			const instruction = [req.instruction && `THE AUTHOR'S INSTRUCTION:\n${req.instruction}`,
				req.useSuggestions && suggestions && `SUGGESTIONS TO APPLY (the author asks you to apply these where they concern this note):\n${suggestions}`].filter(Boolean).join("\n\n");
			let next = 0;
			const worker = async () => {
				for (;;) {
					const i = next++;
					if (i >= files.length || this.stopChanging) return;
					const f = files[i];
					try {
						const text = await this.app.vault.read(f);
						const rel = f.path.startsWith(root.path + "/") ? f.path.slice(root.path.length + 1) : f.path;
						const res = obj(await this.ai.json(P.editNotePrompt(this.settings.feedbackLanguage),
							`${instruction}\n\n${ctx}\n\nTHE NOTE TO EDIT: "${rel}"\n${cut(text, 60000)}`,
							{ maxTokens: Math.min(16000, Math.round(text.length / 2) + 1500), temperature: 0.3 }));
						for (const e of objs(res.edits)) {
							const quote = str(e.quote);
							let replacement = str(e.replacement);
							if (strayNotes(quote).length === 0) replacement = scrubNotes(replacement).text;      // never paste a note to the author into the book
							if (!quote.trim() || quote === replacement || !findQuote(text, quote)) continue;
							found[i].push({ path: f.path, name: f.basename, quote, replacement, reason: str(e.reason) });
						}
					} catch (e) {
						const msg = (e as Error).message;
						failed.push(`${f.basename}: ${msg}`);
						if (/API key|balance/i.test(msg)) this.stopChanging = true;
					}
					done++; progress();
				}
			};
			await Promise.all(Array.from({ length: this.lanes }, worker));
			const items = found.flat();
			const st = stamp();
			if (req.auto && items.length) {
				const r = await applyChanges(this.app, root, items, st);
				new Notice(`${r.done} change${r.done === 1 ? "" : "s"} applied.${r.missing ? ` ${r.missing} couldn't be placed.` : ""} Originals are in "${root.name}/Backups/${st}".`, 10000);
			}
			panel.show({ kind: "changes", rootPath: root.path, instruction: req.instruction || "Apply the suggestions", items, failed, stamp: st, stopped: this.stopChanging });
		} catch (e) {
			panel.show({ kind: "error", title: "Changes", message: (e as Error).message });
		} finally {
			notice.hide();
			this.changing = false;
		}
	}

	/** The written chapters as plain prose, with their titles (for the free checks and the review). */
	private async chapterTexts(root: TFolder): Promise<(ChapterText & { file: TFile; raw: string })[]> {
		const out: (ChapterText & { file: TFile; raw: string })[] = [];
		for (const f of chapterFiles(this.app, root)) {
			const raw = await this.app.vault.read(f);
			const text = proseOnly(raw);
			if (text.trim().length < 200) continue;
			const title = /^#\s+(.+)$/m.exec(raw)?.[1]?.trim() ?? f.basename.replace(/^\d+\s*/, "");
			out.push({ name: f.basename, title, text, path: f.path, file: f, raw });
		}
		return out;
	}

	/** Free checks, no AI: leftover notes, phrases the book leans on, repeated chapter titles. */
	private async bookChecks(root: TFolder) {
		const chapters = await this.chapterTexts(root);
		if (!chapters.length) { new Notice("There are no written chapters to check yet."); return; }
		const panel = await this.openPanel();
		panel.show({ kind: "bookcheck", rootPath: root.path, checks: checkBook(chapters), chapters: chapters.length, stuckBreaks: this.stuckBreaks(chapters).length });
	}

	/** The bible notes of the characters and places named in a chapter (so the check compares against exactly those). */
	private async bibleEntriesIn(root: TFolder, text: string, except: TFile | null = null, title = "BIBLE ENTRIES OF THE CHARACTERS AND PLACES IN THIS CHAPTER (check the chapter against these first)"): Promise<string> {
		const here = mentioned(await this.bibleEntries(root, except), text);
		return here.length ? `\n\n${title}:\n${fitNotes(here.map((e) => ({ title: `${e.kind}/${e.name}`, text: e.text.trim() })), readLimits().entries)}` : "";
	}

	/** New titles for chapters that share one: the first keeps it, the later ones get a fresh title (a change to the "# Title" line). */
	async proposeRetitles(chapters: (ChapterText & { file: TFile; raw: string })[], checks: BookChecks): Promise<ChangeItem[]> {
		const groups = checks.duplicateTitles.map((d) => `Title "${d.title}" is used by: ${d.names.join(", ")}`).join("\n");
		const sums = chapters.filter((c) => checks.duplicateTitles.some((d) => d.names.includes(c.name))).map((c) => `${c.name}: ${str(obj(this.app.metadataCache.getFileCache(c.file)?.frontmatter).summary) || c.text.slice(0, 500)}`).join("\n");
		const taken = chapters.map((c) => c.title).join("; ");
		const res = obj(await this.ai.json(P.retitlePrompt(this.settings.feedbackLanguage), `DUPLICATED TITLES:\n${groups}\n\nSUMMARIES OF THOSE CHAPTERS:\n${sums}\n\nALL TITLES IN THE BOOK (don't reuse any): ${taken}`, { maxTokens: 1500, temperature: 0.6 }));
		const out: ChangeItem[] = [];
		for (const t of objs(res.titles)) {
			const c = chapters.find((x) => x.name === str(t.chapter));
			const title = str(t.title).trim();
			if (!c || !title || title.toLowerCase() === c.title.toLowerCase() || chapters.some((x) => x.title.toLowerCase() === title.toLowerCase())) continue;
			const first = checks.duplicateTitles.find((d) => d.names.includes(c.name))?.names[0];
			if (c.name === first) continue;                                    // the first chapter keeps the title
			out.push({ path: c.file.path, name: c.name, quote: `# ${c.title}`, replacement: `# ${title}`, reason: str(t.reason) || "This title is already used by another chapter.", kind: "title" });
		}
		return out;
	}

	/** The "Suggest new titles" button of the free checks. */
	async suggestTitles(rootPath: string): Promise<void> {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		if (!(root instanceof TFolder)) throw new Error("The story folder is gone.");
		if (!this.ai.ready) throw new Error(NO_KEY);
		const chapters = await this.chapterTexts(root);
		const checks = checkBook(chapters);
		const items = await this.proposeRetitles(chapters, checks);
		(await this.openPanel()).show({ kind: "changes", rootPath, title: `New chapter titles (${items.length})`, instruction: "Titles used twice get a new title for the later chapter. The file name keeps the old title; only the heading changes.", items, failed: [], stamp: stamp(), stopped: false });
	}

	/** Lines with a scene break stuck to the text, as changes that put it on its own line. */
	private stuckBreaks(chapters: { path?: string; name: string; raw: string }[]): ChangeItem[] {
		return chapters.flatMap((c) => c.raw.split("\n").filter((l) => !/^[>#|]/.test(l) && separateBreaks(l).length > 1)
			.map((l) => ({ path: c.path ?? "", name: c.name, quote: l, replacement: separateBreaks(l).join("\n\n"), reason: "" })));
	}

	/** Put every stuck scene break of the book on its own line (originals are backed up). Returns how many. */
	async fixBreaks(rootPath: string): Promise<number> {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		if (!(root instanceof TFolder)) throw new Error("The story folder is gone.");
		return (await applyChanges(this.app, root, this.stuckBreaks(await this.chapterTexts(root)), stamp())).done;
	}

	/** Remove a leftover note from a chapter (the original is backed up first). */
	async removeStray(rootPath: string, path: string, full: string): Promise<boolean> {
		const res = await this.applyChangeItems(rootPath, [{ path, name: path, quote: full, replacement: "", reason: "" }], stamp());
		return res.done > 0;
	}

	private reviewBook(root: TFolder) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		if (this.changing || this.writing) { new Notice("The AI is already busy with another request."); return; }
		void (async () => {
			const all = await this.chapterTexts(root);
			if (!all.length) { new Notice("There are no written chapters to review yet."); return; }
			const unchanged = all.filter((c) => this.settings.reviewHash[c.path ?? ""] === reviewKey(c.raw)).length;
			const tokensK = Math.round(all.reduce((n, c) => n + c.text.length / 3.5 + 4000, 0) / 1000);
			new ReviewModal(this.app, { chapters: all.length, unchanged, tokensK }, (o) => void this.runBookReview(root, all, o)).open();
		})();
	}

	/** Read every written chapter against the bible and the plan, then list what doesn't match (and optionally what could be written better). */
	private async runBookReview(root: TFolder, all: (ChapterText & { file: TFile; raw: string })[], opt: ReviewOptions) {
		const skipped = opt.again ? [] : all.filter((c) => this.settings.reviewHash[c.path ?? ""] === reviewKey(c.raw));
		const written = all.filter((c) => !skipped.includes(c));
		this.changing = true; this.stopChanging = false;
		const panel = await this.openPanel();
		panel.show({ kind: "loading", title: `Reviewing ${written.length} chapter${written.length === 1 ? "" : "s"}…` });
		let done = 0;
		const notice = new Notice("", 0);
		const progress = () => notice.setMessage(createFragment((d) => {
			d.createDiv({ text: `Reviewing the book… ${done} of ${written.length} chapters` });
			const b = d.createEl("button", { text: "Stop", cls: "mod-warning" });
			b.addEventListener("click", (ev) => { ev.stopPropagation(); this.stopChanging = true; b.setText("Stopping…"); b.disabled = true; });
		}));
		progress();
		const found: ChangeItem[][] = written.map(() => []);
		const failed: string[] = [];
		try {
			const lang = this.settings.feedbackLanguage;
			const corpus = buildCorpus(all.map((c) => ({ name: c.name, text: c.text })));          // the real wording of every chapter, to look details up in
			const checks = checkBook(all);                      // free: measured on the whole book
			let next = 0;
			const worker = async () => {
				for (;;) {
					const i = next++;
					if (i >= written.length || this.stopChanging) return;
					const c = written[i];
					const f = c.file;
					try {
						const text = c.raw;
						const ctx = contextBlock(await storyContext(this.app, root, f, text, true));
						const log = this.settings.reviewLog[f.path] ?? [];
						const handled = log.length ? `\n\nALREADY HANDLED IN EARLIER REVIEWS (the author applied or declined these; don't raise them again, and don't suggest further changes to them):\n${log.slice(-25).map((x) => `- "${x.slice(0, 120)}"`).join("\n")}` : "";
						const present = await this.bibleEntriesIn(root, c.text, f);
						const k = all.indexOf(c);                                      // only chapters BEFORE this one count as established
						const ev = relatedEvidence(corpus, c.text, 40, 9000, k);
						const earlierText = ev ? `\n\nEARLIER TEXT (the real wording of earlier chapters that relates to this chapter; what it states is canon):\n${ev}` : "";
						const material = `${ctx}${handled}${present}\n${relatedEvidence(corpus, c.text, 400, 400000, k)}\n${c.text}`;
						const res = obj(await this.ai.json(P.bookChapterReviewPrompt(lang, log.length > 0, opt.wording), `${ctx}${handled}${present}${earlierText}\n\nCHAPTER "${f.basename}":\n${cut(c.text, 60000)}`,
							{ maxTokens: opt.wording ? 6000 : 3500, temperature: 0.2, patient: true }));
						const toJudge: { quote: string; problem: string; proof: string; item: ChangeItem }[] = [];
						for (const e of objs(res.issues)) {
							if (str(e.type) !== "writing" && !proofHolds(str(e.proof), material)) continue;        // a contradiction with no verbatim proof is invented canon
							const quote = str(e.quote), del = e.delete === true;
							let suggestion = del ? "" : str(e.suggestion);
							if (!quote.trim() || quote === suggestion || !findQuote(text, quote)) continue;
							if (!opt.wording && str(e.type) === "writing" && !suggestion.trim() && !del) continue;
							if (strayNotes(quote).length === 0) suggestion = scrubNotes(suggestion).text;       // never paste a note to the author into the book
							const q = quote.trim();
							if (log.some((x) => x.includes(q) || (x.length >= 30 && q.includes(x)))) continue;     // already handled
							const item: ChangeItem = { path: f.path, name: f.basename, quote, replacement: suggestion, reason: str(e.problem), kind: str(e.type, "writing"), manual: !del && !suggestion.trim() };
							// "bible" and "plan" contradictions get a strict second reading; a misplaced scene is removed paragraph by paragraph, so those aren't split up
							if (item.kind === "bible" || item.kind === "plan") toJudge.push({ quote, problem: item.reason, proof: str(e.proof), item });
							else found[i].push(item);
						}
						for (const j of await this.judgeIssues(toJudge, c.text)) found[i].push(j.item);
						this.settings.reviewHash[f.path] = reviewKey(c.raw);
					} catch (e) {
						const msg = (e as Error).message;
						failed.push(`${f.basename}: ${msg}`);
						if (/API key|balance/i.test(msg)) this.stopChanging = true;
					}
					done++; progress();
				}
			};
			// the first request alone: it makes DeepSeek cache the story bible, so the others read it at the cheaper cached rate
			if (written.length) await worker();
			await Promise.all(Array.from({ length: this.lanes }, worker));
			const seams = await this.seamItems(all, written);          // where chapters meet: an event told twice, a jump in place or state
			found.push(seams.items);
			failed.push(...seams.failed);
			let notes: { area: string; note: string }[] = [];
			const measured = measuredText(checks);
			if (measured) notes.push({ area: "Counted (free)", note: measured });
			if (written.length && (!this.stopChanging || done === written.length)) {       // nothing new to read = no big-picture request either
				try {
					const ctx = await storyContext(this.app, root, null);
					const chapters = chapterFiles(this.app, root);
					const summaries = chapters.map((f) => `${f.basename}: ${str(obj(this.app.metadataCache.getFileCache(f)?.frontmatter).summary) || (all.some((c) => c.file === f) ? "(written, no summary yet)" : "(not written yet)")}`).join("\n");
					const res = obj(await this.ai.json(P.bookOverviewPrompt(lang), `STORY OVERVIEW:\n${ctx.overview}\n\nSTORY BIBLE:\n${ctx.bible}\n\nCHAPTERS:\n${cut(summaries, 30000)}${measured ? `\n\nMEASURED PROBLEMS:\n${measured}` : ""}`, { maxTokens: 3000, temperature: 0.3, patient: true }));
					notes = notes.concat(objs(res.notes).map((n) => ({ area: str(n.area), note: str(n.note) })).filter((n) => n.note));
				} catch (e) { failed.push(`Big-picture notes: ${(e as Error).message}`); }
			}
			this.saveSoon();
			const items = found.flat();
			// leftover notes are certain, so they come with a one-tap removal
			for (const n of checks.notes) items.unshift({ path: n.path, name: n.chapter, quote: n.full, replacement: "", reason: `A leftover note to the author (${n.why}). Remove it.`, kind: "note" });
			if (checks.duplicateTitles.length && !this.stopChanging) {
				try { items.unshift(...await this.proposeRetitles(all, checks)); } catch (e) { failed.push(`New titles: ${(e as Error).message}`); }
			}
			const result: SavedReview["result"] = { kind: "changes", rootPath: root.path, title: `Book review (${items.length} passages)`, notes,
				instruction: `${done} of ${written.length} chapters reviewed${skipped.length ? `; ${skipped.length} unchanged since the last review skipped (free)` : ""}. ${opt.wording ? "With wording suggestions." : "Contradictions and real mistakes only."}`,
				items, failed, stamp: stamp(), stopped: this.stopChanging };
			if (items.length || notes.length) { this.settings.lastReview = { at: new Date().toISOString(), result }; await this.saveData(this.settings); }        // reviewed chapters are skipped next time, so the result must not be lost
			panel.show(result);
		} catch (e) {
			panel.show({ kind: "error", title: "Book review", message: (e as Error).message });
		} finally {
			notice.hide();
			this.changing = false;
		}
	}

	/**
	 * The seam between each chapter and the next: the same event narrated twice, or a character/time/state that jumps at the break.
	 * Each report needs a verbatim proof from the other chapter and passes the second reader.
	 */
	seamStats = { read: 0, badProof: 0, judged: 0, kept: 0 };
	private async seamItems(all: (ChapterText & { file: TFile; raw: string })[], written: (ChapterText & { file: TFile; raw: string })[]): Promise<{ items: ChangeItem[]; failed: string[] }> {
		const items: ChangeItem[] = [], failed: string[] = [];
		const lang = this.settings.feedbackLanguage;
		const todo: number[] = [];
		const stats = { read: 0, badProof: 0, judged: 0, kept: 0 };
		this.seamStats = stats;
		for (let k = 0; k + 1 < all.length; k++) if (written.includes(all[k]) || written.includes(all[k + 1])) todo.push(k);
		let next = 0;
		const worker = async () => {
			for (;;) {
				const k = todo[next++];
				if (k === undefined || this.stopChanging) return;
				const a = all[k], b = all[k + 1];
				const tailA = a.text.slice(-3500), headB = b.text.slice(0, 5000);
				try {
					// three independent readings (the AI misses a seam now and then); the second reader throws out what isn't real
					const readings: Record<string, unknown>[] = [];
					for (const temperature of [0, 0.3, 0.6]) {
						const res = obj(await this.ai.json(P.seamReviewPrompt(lang),
							`END OF CHAPTER A ("${a.file.basename}"):\n${tailA}\n\nSTART OF CHAPTER B ("${b.file.basename}"):\n${headB}`,
							{ maxTokens: 3000, temperature, patient: true }));
						readings.push(...objs(res.issues));
					}
					const cands: { quote: string; problem: string; proof: string; item: ChangeItem; text: string }[] = [];
					for (const e of readings) {
						const type = str(e.type) === "repeat" ? "repeat" : "handoff";
						const targetIsA = str(e.target).toUpperCase() === "A";
						const tgt = targetIsA ? a : b, other = targetIsA ? b : a;
						const shown = targetIsA ? tailA : headB, otherShown = targetIsA ? headB : tailA;
						stats.read++;
						if (!proofHolds(str(e.proof), otherShown)) { stats.badProof++; continue; }
						const edits = objs(e.edits).slice(0, 8).map((x) => ({ quote: str(x.quote), replacement: str(x.replacement) }))
							.filter((x) => x.quote.trim() && x.quote !== x.replacement && findQuote(tgt.text, x.quote) && findQuote(shown, x.quote))
							.filter((x) => !cands.some((c) => c.item.path === tgt.file.path && (c.quote.includes(x.quote) || x.quote.includes(c.quote))));        // the other reading already covers this spot
						void other;
						edits.forEach((x, n) => {
							if (strayNotes(x.quote).length === 0) x.replacement = scrubNotes(x.replacement).text;
							const item: ChangeItem = { path: tgt.file.path, name: tgt.file.basename, quote: x.quote, replacement: x.replacement, reason: n === 0 ? str(e.problem) : `${str(e.problem)} (part ${n + 1} of ${edits.length})`, kind: type };
							cands.push({ quote: x.quote, problem: str(e.problem), proof: str(e.proof), item, text: tgt.text });
						});
					}
					// the second reader judges the first edit of each report; the others stand or fall with it
					const byText = new Map<string, typeof cands>();
					for (const c of cands) byText.set(c.text, [...(byText.get(c.text) ?? []), c]);
					for (const group of byText.values()) {
						const firsts = group.filter((c) => !c.item.reason.includes(" (part "));
						// the second reader decides contradictions (handoff); a retold event has its proof and quotes checked verbatim, which is all a judge could add
						const judged = await this.judgeIssues(firsts.filter((c) => c.item.kind === "handoff"), group[0].text);
						const reps = firsts.filter((c) => c.item.kind === "repeat");
						const real = new Set<string>(reps.map((c) => c.problem));
						if (reps.length) {
							try {
								const body = reps.map((c, n) => `ITEM ${n + 1}\nAUDITOR'S CLAIM: ${c.problem}\nPASSAGE TO CHANGE: ${c.quote}\nTHE OTHER CHAPTER SAYS: ${c.proof}`).join("\n\n");
								const res = obj(await this.ai.json(P.seamJudgePrompt(), `END OF A ("${a.file.basename}"):\n${tailA}\n\nSTART OF B ("${b.file.basename}"):\n${headB}\n\n${body}`, { maxTokens: 1500, temperature: 0, patient: true }));
								for (const v of objs(res.verdicts)) { const c = reps[Number(v.id) - 1]; if (c && v.real !== true) real.delete(c.problem); }
							} catch { /* the judge couldn't be reached: keep these */ }
						}
						const kept = new Set([...judged.map((c) => c.problem), ...real]);
						stats.judged += firsts.length; stats.kept += kept.size;
						for (const c of group) if (kept.has(c.problem) && !items.some((x) => x.path === c.item.path && x.quote === c.item.quote)) items.push(c.item);
					}
				} catch (e) { failed.push(`${a.file.basename} → ${b.file.basename}: ${(e as Error).message}`); if (/API key|balance/i.test((e as Error).message)) this.stopChanging = true; }
			}
		};
		await Promise.all(Array.from({ length: this.lanes }, worker));
		// one edit per spot: drop overlapping quotes
		return { items, failed };
	}

	/** A passage the review left for the author to decide: have the AI rewrite the CHAPTER so it agrees with the bible. */
	async fixInChapter(rootPath: string, item: ChangeItem): Promise<void> {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		const file = this.app.vault.getAbstractFileByPath(item.path);
		if (!(root instanceof TFolder) || !(file instanceof TFile)) throw new Error("The chapter is gone.");
		if (!this.ai.ready) throw new Error(NO_KEY);
		const text = await this.app.vault.read(file);
		const ctx = contextBlock(await storyContext(this.app, root, file, text, true));
		const res = obj(await this.ai.json(P.fixPassagePrompt(this.settings.feedbackLanguage),
			`${ctx}\n\nPROBLEM FOUND: ${item.reason}\n\nCHAPTER "${file.basename}":\n${cut(proseOnly(text), 40000)}\n\nPASSAGE TO FIX (exactly this text):\n${item.quote}`,
			{ maxTokens: 3000, temperature: 0.3, patient: true }));
		const del = res.delete === true;
		const rep = del ? "" : (strayNotes(item.quote).length ? str(res.replacement) : scrubNotes(str(res.replacement)).text);
		if (!del && !rep.trim()) throw new Error("The AI came back without a fix. Please try again.");
		item.replacement = rep;
		item.manual = false;
		if (str(res.note)) item.reason = `${item.reason}\n→ ${str(res.note)}`;
		this.saveSoon();
	}

	/** The chapter is right: propose edits to the story bible (one call over all its notes). Returns the new items. */
	async fixInBible(rootPath: string, item: ChangeItem): Promise<ChangeItem[]> {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		if (!(root instanceof TFolder)) throw new Error("The story folder is gone.");
		if (!this.ai.ready) throw new Error(NO_KEY);
		const files = await filesForScope(this.app, root, "bible", null);
		const texts = new Map<string, string>();
		let notes = "";
		for (const f of files) { const t = await this.app.vault.read(f); texts.set(f.path, t); notes += `=== ${f.path} ===\n${t.trim()}\n\n`; }
		const chapter = this.app.vault.getAbstractFileByPath(item.path);
		const res = obj(await this.ai.json(P.fixBiblePrompt(this.settings.feedbackLanguage),
			`THE CHAPTER PASSAGE THE AUTHOR WANTS TO KEEP (from "${item.name}"):\n${item.quote}\n\nWHAT THE REVIEW FOUND: ${item.reason}\n\nBIBLE NOTES:\n${cut(notes, 90000)}`,
			{ maxTokens: 4000, temperature: 0.2, patient: true }));
		void chapter;
		const out: ChangeItem[] = [];
		for (const e of objs(res.edits)) {
			const path = str(e.note), quote = str(e.quote), replacement = str(e.replacement);
			const text = texts.get(path);
			if (text === undefined || !quote.trim() || quote === replacement || !findQuote(text, quote)) continue;
			const f = files.find((x) => x.path === path);
			out.push({ path, name: f?.basename ?? path, quote, replacement, reason: str(e.reason) });
		}
		return out;
	}

	async applyChangeItems(rootPath: string, items: ChangeItem[], st: string): Promise<{ done: number; missing: number; overlap: number }> {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		if (!(root instanceof TFolder)) throw new Error("The story folder is gone.");
		const res = await applyChanges(this.app, root, items, st);
		for (const i of items) if (i.state === "applied" && i.replacement.trim().length >= 20) this.logReviewed(i.path, i.replacement);
		this.saveSoon();
		return res;
	}

	/** Remember a passage the author has dealt with (applied or skipped), so the next book review doesn't raise it again. */
	logReviewed(path: string, passage: string) {
		const log = (this.settings.reviewLog[path] ??= []);
		const p = passage.trim().slice(0, 300);
		if (p.length < 12 || log.includes(p)) return;
		log.push(p);
		if (log.length > 80) log.splice(0, log.length - 80);
		this.saveSoon();
	}

	// ---------- open questions ----------

	private async answerQuestions(root: TFolder) {
		const story = this.app.vault.getAbstractFileByPath(`${root.path}/Story.md`);
		if (!(story instanceof TFile)) { new Notice("This story has no Story.md note."); return; }
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		const lines = (await this.app.vault.read(story)).split("\n");
		const start = lines.findIndex((l) => /^##\s+Questions to decide\s*$/i.test(l.trim()));
		const questions: Question[] = [];
		for (let i = start + 1; start >= 0 && i < lines.length && !/^#{1,2} /.test(lines[i]); i++) {
			const m = /^\s*[-*]\s+\[ \]\s+(.+)$/.exec(lines[i]);
			if (m) questions.push({ text: m[1].trim(), answer: "" });
		}
		if (!questions.length) { new Notice("No open questions in Story.md. Every checkbox under \"Questions to decide\" is already ticked."); return; }
		const ctx = contextBlock(await storyContext(this.app, root, null));
		new QuestionsModal(this.app, questions,
			async (q) => strs(obj(await this.ai.json(P.suggestAnswersPrompt(this.settings.feedbackLanguage), `${ctx}\n\nQUESTION: ${q}`, { maxTokens: 800, temperature: 0.9 })).options).slice(0, 4),
			(answered, update) => void (async () => {
				await this.app.vault.process(story, (t) => t.split("\n").map((l) => {
					const m = /^(\s*[-*]\s+)\[ \]\s+(.+)$/.exec(l);
					const a = m && answered.find((q) => q.text === m[2].trim());
					return m && a ? `${m[1]}[x] ${a.text} → **${a.answer.trim().replace(/\s*\n\s*/g, " ")}**` : l;
				}).join("\n"));
				new Notice(`${answered.length} answer${answered.length === 1 ? "" : "s"} saved in Story.md.`);
				if (update) await this.changeStory(root, {
					instruction: `The author has just decided these open questions about the story:\n${answered.map((q) => `- ${q.text} → ${q.answer.trim()}`).join("\n")}\n\nUpdate the story bible, the premise and the chapter plans (the "[!plan]" callouts) of chapters that are not written yet so they agree with these decisions. Don't touch the "Questions to decide" section of Story.md (it already has the answers) and don't rewrite finished prose.`,
					scope: "planning", auto: false, useSuggestions: false }, null, "");
			})()).open();
	}

	// ---------- contradictions inside the story's own notes ----------

	/** The contradictions between the overview, the bible and the chapter summaries (the ones the author has not dismissed). */
	private async findConflicts(root: TFolder): Promise<{ conflicts: Conflict[]; fingerprint: string }> {
		const material = contextBlock(await storyContext(this.app, root, null));
		const res = obj(await this.ai.json(P.notesConflictsPrompt(this.settings.feedbackLanguage), material, { maxTokens: 5000, temperature: 0, patient: true }));
		const ignored = new Set(this.settings.conflictIgnored[root.path] ?? []);
		return { conflicts: validConflicts(arr(res.conflicts), material).filter((c) => !ignored.has(conflictKey(c))), fingerprint: hash(material) };
	}

	private async checkNotes(root: TFolder) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		const panel = await this.openPanel();
		panel.show({ kind: "loading", title: "Checking your notes for contradictions…" });
		try {
			const { conflicts, fingerprint } = await this.findConflicts(root);
			if (!conflicts.some((c) => c.certain)) { this.settings.conflictSeen[root.path] = fingerprint; this.saveSoon(); }
			panel.show({ kind: "conflicts", rootPath: root.path, conflicts });
		} catch (e) { panel.show({ kind: "error", title: "Checking the notes", message: (e as Error).message }); }
	}

	/**
	 * Before the AI writes chapters: do the notes it will build on agree with each other? If not, the author decides first
	 * (or goes ahead anyway). Checked once per state of the notes. A check that can't run never blocks writing.
	 */
	private async preflight(root: TFolder): Promise<boolean> {
		if (!this.settings.verifyDrafts || !this.ai.ready) return true;
		let found: { conflicts: Conflict[]; fingerprint: string };
		try {
			const material = contextBlock(await storyContext(this.app, root, null));
			if (this.settings.conflictSeen[root.path] === hash(material)) return true;
			new Notice("Checking your notes for contradictions first…");
			found = await this.findConflicts(root);
		} catch { return true; }
		const sure = found.conflicts.filter((c) => c.certain);      // only the clear ones hold writing up; the rest are in "Check my notes for contradictions"
		if (!sure.length) { this.settings.conflictSeen[root.path] = found.fingerprint; this.saveSoon(); return true; }
		const panel = await this.openPanel();
		panel.show({ kind: "conflicts", rootPath: root.path, conflicts: sure });
		const go = await new Promise<boolean>((resolve) => {
			new ConfirmModal(this.app, "Your notes disagree with each other", `${sure.length} contradiction${sure.length === 1 ? "" : "s"} found, for example: ${sure.slice(0, 3).map((c) => c.topic || c.question).join("; ")}. Chapters written on top of them will come out wrong. They are listed in the side panel: decide which side is right first, or write anyway.`, "Write anyway", () => resolve(true), () => resolve(false)).open();
		});
		if (go) { this.settings.conflictSeen[root.path] = found.fingerprint; this.saveSoon(); }
		return go;
	}

	/** After a run of AI chapters: do the notes (bible and the new chapter summaries) still agree with each other? Quiet when they do. */
	private async afterWriting(root: TFolder) {
		try {
			const { conflicts } = await this.findConflicts(root);
			const sure = conflicts.filter((c) => c.certain);
			if (!sure.length) return;
			const panel = await this.openPanel();
			panel.show({ kind: "conflicts", rootPath: root.path, conflicts: sure });
			new Notice(`The new chapters left ${sure.length} contradiction${sure.length === 1 ? "" : "s"} in your notes. They're listed in the side panel.`, 10000);
		} catch { /* a check that can't run is not worth interrupting for */ }
	}

	/** The author says which side is right: the AI proposes the edits that make every note and chapter agree (the author approves them). */
	async resolveConflict(rootPath: string, c: Conflict, pick: "a" | "b") {
		const root = this.app.vault.getAbstractFileByPath(rootPath);
		if (!(root instanceof TFolder)) return;
		const right = pick === "a" ? c.a : c.b, wrong = pick === "a" ? c.b : c.a;
		await this.changeStory(root, {
			instruction: `The story's notes contradicted each other about "${c.topic}". The author has decided: "${right.claim}" is RIGHT (${right.where}: "${right.quote}"). Make everything agree with it: change every passage that says "${wrong.claim}" (${wrong.where}: "${wrong.quote}") or that depends on it. Don't touch passages that already agree.`,
			scope: "all", auto: false, useSuggestions: false }, null, "");
	}

	ignoreConflict(rootPath: string, c: Conflict) {
		(this.settings.conflictIgnored[rootPath] ??= []).push(conflictKey(c));
		this.saveSoon();
	}

	// ---------- chapters written by the AI (only when asked, only into empty chapters) ----------

	private writing = false;
	private stopWriting = false;

	private writeThisChapter() {
		const c = this.currentChapter();
		if (!c) return;
		if (!c.root) { new Notice("This needs a story folder with a Story Bible. Plan a story first."); return; }
		if (proseOnly(c.text).trim()) { new Notice("This chapter already has text. The AI only writes chapters that are still empty, so your own writing is never replaced."); return; }
		if (this.writing || this.changing) { new Notice("The AI is already busy with another request."); return; }
		const file = c.file, root = c.root;
		void (async () => {
			if (!(await this.preflight(root))) return;
			await this.run(`Writing ${file.basename}`, async () => {
				this.writing = true;
				try { await this.draftChapter(root, file); } finally { this.writing = false; }
				new Notice(`${file.basename} is written. It's marked as an AI draft: read it and make it your own.`, 8000);
				return null;
			});
		})();
	}

	private async writeRemaining(root: TFolder) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		if (this.writing || this.changing) { new Notice("The AI is already busy with another request."); return; }
		const todo: TFile[] = [];
		for (const f of chapterFiles(this.app, root)) if (!proseOnly(await this.app.vault.read(f)).trim()) todo.push(f);
		if (!todo.length) { new Notice("Every chapter already has text. Nothing to write."); return; }
		if (!(await this.preflight(root))) return;
		const go = await new Promise<boolean>((resolve) => {
			new ConfirmModal(this.app, "Write all remaining chapters", `${todo.length} empty chapter${todo.length === 1 ? "" : "s"} will be drafted one after another (about ${this.settings.chapterWords} words each). It takes a few minutes per chapter and uses your DeepSeek balance; you can stop at any time and continue later.`, "Start writing", () => resolve(true), () => resolve(false)).open();
		});
		if (!go) return;
		this.writing = true;
		this.stopWriting = false;
		const notice = new Notice("", 0);
		const show = (msg: string) => {
			const frag = createFragment((d) => {
				d.createDiv({ text: msg });
				const b = d.createEl("button", { text: "Stop after this chapter", cls: "mod-warning" });
				b.addEventListener("click", (ev) => { ev.stopPropagation(); this.stopWriting = true; b.setText("Stopping…"); b.disabled = true; });
			});
			notice.setMessage(frag);
		};
		let done = 0;
		// keep the phone screen on while writing: a locked screen suspends the app and the request dies
		let lock: { release(): Promise<void> } | null = null;
		try { lock = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null; } catch { /* not allowed: fine */ }
		try {
			for (const f of todo) {
				if (this.stopWriting) break;
				show(`Writing ${f.basename} (${done + 1} of ${todo.length})…`);
				const left = await this.draftChapter(root, f, (m) => show(`${m} (${done + 1} of ${todo.length})`));
				done++;
				// a mistake in a chapter carries into every later one: when the fact check left something open, the author decides
				if (left > 0 && f !== todo[todo.length - 1] && !this.stopWriting) {
					const keep = await new Promise<boolean>((resolve) => {
						new ConfirmModal(this.app, "A chapter has facts to check", `${f.basename} is written, but the fact check could not settle ${left} thing${left === 1 ? "" : "s"} in it (listed in a warning box at the top of the chapter). The next chapters would be built on it, so a mistake would carry forward. "Keep writing" goes on; "Cancel" stops here so you can fix it first (nothing is lost: run "Write all" again to continue).`, "Keep writing", () => resolve(true), () => resolve(false)).open();
					});
					if (!keep) this.stopWriting = true;
				}
			}
			notice.hide();
			new Notice(this.stopWriting
				? `Stopped: ${done} of ${todo.length} chapters written.`
				: `All ${done} chapters are written. They're marked as AI drafts: read them and make them your own.`, 10000);
			if (done > 0 && this.settings.verifyDrafts) void this.afterWriting(root);
		} catch (e) {
			notice.hide();
			new Notice(`Writing stopped after ${done} chapter${done === 1 ? "" : "s"}, ${todo.length - done} still empty: ${(e as Error).message}\n\nNothing is lost. Run "Write all remaining empty chapters with AI" again to continue. (Tap to dismiss.)`, 0);
		} finally {
			this.writing = false;
			void lock?.release().catch(() => undefined);
		}
	}

	/** Draft one empty chapter from the plan, the bible, the earlier chapters and a sample of the author's own voice. */
	/** Returns how many facts the fact check could not settle (0 = clean). */
	private async draftChapter(root: TFolder, file: TFile, step?: (m: string) => void): Promise<number> {
		const text = await this.app.vault.read(file);
		if (proseOnly(text).trim()) return 0;                 // written meanwhile: never overwrite
		const ctx = await storyContext(this.app, root, file, text, true);
		const chapters = chapterFiles(this.app, root);
		const idx = chapters.findIndex((f) => f.path === file.path);
		let previous = "", threadsBefore: string[] = [], prevEnding = "";
		for (let i = idx - 1; i >= 0 && !previous; i--) {
			const p = proseOnly(await this.app.vault.read(chapters[i])).trim();
			if (!p) continue;
			prevEnding = endingOf(p);
			threadsBefore = strs(obj(this.app.metadataCache.getFileCache(chapters[i])?.frontmatter)["open-threads"]);
			const end = str(obj(this.app.metadataCache.getFileCache(chapters[i])?.frontmatter)["end-state"]).trim();
			previous = `END OF THE PREVIOUS CHAPTER ("${chapters[i].basename}"):\n${p.slice(-3000)}${end ? `\n\nWHERE THE PREVIOUS CHAPTER LEFT THINGS (continue from exactly here): ${end}` : ""}`;
		}
		let voice = "";
		for (const f of chapters) {
			if (f.path === file.path || this.isAiWritten(f)) continue;
			const p = proseOnly(await this.app.vault.read(f)).trim();
			if (p.length > 800) { voice = `A SAMPLE OF THE AUTHOR'S OWN WRITING (match this voice):\n${p.slice(0, 2500)}`; break; }
		}
		let avoid = "";
		const written = (await this.chapterTexts(root)).filter((c) => c.file.path !== file.path);
		if (written.length >= 4) {
			const chk = checkBook(written);
			const list = [...overused(chk, 10), ...chk.openers.slice(0, 4).map((o) => `${o.phrase} …`)];
			if (list.length) avoid = `OVERUSED PHRASES AND SENTENCE OPENERS IN THE BOOK SO FAR (do not use any of them in this chapter):\n${list.map((x) => `- "${x}"`).join("\n")}`;
		}
		const words = this.settings.chapterWords || 2500;
		// the facts about everyone in this chapter's plan go LAST, right before the instruction, where the model weighs them most
		const canon = await this.bibleEntriesIn(root, `${file.basename}\n${ctx.plan}\n${previous}`, file, "CANON CHECKLIST: what the bible says about the characters and places of this chapter. Every detail you state about them must match this");
		// the real wording of earlier chapters about the places, objects and people this chapter's plan names (summaries lose these details)
		const corpus = await this.earlierCorpus(root, file);
		const evidence = relatedEvidence(corpus, `${file.basename}\n${ctx.plan}\n${previous}`, 30, 6000);
		const earlierText = evidence ? `THE REAL WORDING OF EARLIER CHAPTERS THAT RELATES TO THIS CHAPTER (what it states is canon: keep to it):\n${evidence}` : "";
		const setups = threadsBefore.length ? `OPEN SETUPS BEFORE THIS CHAPTER (promises already made to the reader):\n${threadsBefore.map((t) => `- ${t}`).join("\n")}` : "";
		const ask = async (again = false, extra = "") => obj(await this.ai.json(P.writeChapterPrompt(words),
			[contextBlock(ctx), previous, voice, avoid, earlierText, setups, canon, `WRITE THE CHAPTER "${file.basename}": put its complete prose (about ${words} words) in the "chapter" field.`,
				extra,
				again && `Your previous reply had no chapter text (the "chapter" field was only a title or far too short). Write the whole chapter now.`].filter(Boolean).join("\n\n"),
			{ maxTokens: Math.min(16000, Math.round(words * 2.4) + 1700), temperature: 0.65, patient: true }));
		const generate = async (extra = "") => {
			let res = await ask(false, extra);
			let chapter = scrubNotes(chapterFromReply(res)).text;
			if (chapter.length < 200) { res = await ask(true, extra); chapter = scrubNotes(chapterFromReply(res)).text; }       // one quiet retry: an empty reply is usually a one-off
			if (chapter.length < 200) {
				console.warn("Story Companion: empty chapter reply:", this.ai.lastReply.slice(0, 1500));
				throw new Error(`The AI didn't return any chapter text for ${file.basename}, twice in a row (its reply had: ${Object.keys(res).join(", ") || "nothing"}). This can happen when the plan has a sensitive scene. Try again, or open the developer console (Ctrl+Shift+I) and send me the "empty chapter reply" line.`);
			}
			return { res, chapter };
		};
		// up to two drafts: when the fact check can't settle a draft, the chapter is written once more with those errors named, and the better draft is kept
		let best: { res: Record<string, unknown>; chapter: string; left: Violation[]; checked: boolean; changed: boolean } | null = null;
		for (let attempt = 0; attempt < 2; attempt++) {
			const extra = best ? `A PREVIOUS DRAFT OF THIS CHAPTER GOT THESE FACTS WRONG. Don't repeat them; check every detail against the canon:\n${best.left.map((v) => `- ${v.problem}`).join("\n")}` : "";
			let g: Awaited<ReturnType<typeof generate>>;
			try { g = await generate(extra); } catch (e) { if (best) break; throw e; }        // a failed second try must not lose the first draft
			let cand = { ...g, left: [] as Violation[], checked: false, changed: false };
			if (this.settings.verifyDrafts) {
				const v = await this.verifyAndRepair(root, file, g.chapter, ctx, previous, step, corpus);
				cand = { ...g, chapter: v.text, left: v.left, checked: v.checked, changed: v.changed };
			}
			if (!best || cand.left.length < best.left.length) best = cand;
			if (!this.settings.verifyDrafts || !best.left.length || best.left.some((v) => v.unchecked)) break;
		}
		if (!best) throw new Error("No chapter was written.");
		const res = best.res;
		let left = best.left, checked = best.checked, changedText = best.changed;
		let chapter = best.chapter;
		// the writing-habit check: stock words, "not X but Y", the same ending as last chapter. One light edit pass; kept only if the facts still hold
		const habits = styleChecks(chapter, prevEnding);
		if (habits.length && !left.some((v) => v.unchecked)) {
			try {
				step?.(`Polishing the prose of ${file.basename}…`);
				const pol = obj(await this.ai.json(P.polishChapterPrompt(),
					`PROBLEMS FOUND:\n${habits.slice(0, 14).map((h, i) => `${i + 1}. ${h.quote ? `QUOTE: ${h.quote}\n   ` : ""}PROBLEM: ${h.problem}`).join("\n")}\n\nCHAPTER "${file.basename}":\n${chapter}`,
					{ maxTokens: Math.min(12000, Math.round(chapter.length / 2) + 1500), temperature: 0.4, patient: true }));
				const polished = applyEdits(chapter, objs(pol.edits).map((e) => ({ quote: str(e.quote), replacement: str(e.replacement) })), findQuote);
				if (polished.applied) {
					const next = scrubNotes(polished.text).text;
					if (this.settings.verifyDrafts) {
						const v = await this.verifyAndRepair(root, file, next, ctx, previous, step, corpus);
						// the polished text is kept only when it is at least as clean as the unpolished one
						if (v.left.length <= left.length) { chapter = v.text; left = v.left; checked = v.checked; changedText = true; }
					} else { chapter = next; changedText = true; }
				}
			} catch { /* the polish is a bonus: the checked chapter stands */ }
		}
		let summary = str(res.summary).trim();
		let endState = str(res.endState).trim();
		let facts = objs(res.facts).slice(0, 8);
		let threads = strs(res.threads).slice(0, 12);
		// the summary, end state and new facts are read from the FINAL text, so a fact the repairs removed never reaches the bible
		if (this.settings.verifyDrafts && changedText) {
			step?.(`Recording ${file.basename}…`);
			const rec = await this.recordChapter(root, file, chapter, ctx, threadsBefore);
			if (rec) { summary = rec.summary; endState = rec.endState; facts = rec.facts; threads = rec.threads; } else { summary = ""; endState = ""; facts = []; threads = []; }
		}
		let wrote = false;
		await this.app.vault.process(file, (t) => {
			if (proseOnly(t).trim()) return t;                   // the author started writing while we waited
			wrote = true;
			const warn = left.length
				? `\n\n> [!warning]- Check these facts (${left.length})\n> The fact check could not settle these. Fix them, or update the bible if the chapter is right, then delete this box.\n${left.map((v) => `> - ${v.quote ? `"${v.quote.replace(/\s+/g, " ").slice(0, 160)}": ` : ""}${v.problem.replace(/\s+/g, " ")}`).join("\n")}`
				: "";
			return `${t.replace(/\s*$/, "")}\n\n> [!note] AI draft\n> Written by Story Companion from your plan. Read it and make it your own.${warn}\n\n${chapter}\n`;
		});
		if (!wrote) return 0;
		// what the chapter established goes into the bible, so the next chapters are written with it (this is what keeps a long book from drifting)
		// facts go into the bible only from a chapter that passed: an unsettled claim must not become canon
		for (const f of left.length ? [] : facts) {
			if (!str(f.subject).trim() || !str(f.fact).trim()) continue;
			try { await addFact(this.app, root, { subject: str(f.subject).trim(), kind: str(f.kind, "world"), fact: str(f.fact).trim() }, file); } catch { /* a fact that can't be filed isn't worth stopping for */ }
		}
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm["ai-written"] = true;
			fm.status = "ai draft";
			if (summary) fm.summary = summary;
			if (endState) fm["end-state"] = endState;
			if (threads.length) fm["open-threads"] = threads;
			if (this.settings.verifyDrafts) fm["fact-check"] = left.length ? `${left.length} to check` : checked ? "passed" : "not checked";
		});
		return left.filter((v) => !v.unchecked).length;
	}

	/** The prose of every chapter before this one, indexed by sentence, so the audit can look up the real earlier wording of a detail. */
	private async earlierCorpus(root: TFolder, file: TFile): Promise<Corpus> {
		const out: { name: string; text: string }[] = [];
		for (const f of chapterFiles(this.app, root)) {
			if (f.path === file.path) break;
			out.push({ name: f.basename, text: proseOnly(await this.app.vault.cachedRead(f)) });
		}
		return buildCorpus(out);
	}

	/** All characters and places of the bible with their notes. */
	private async bibleEntries(root: TFolder, except: TFile | null = null): Promise<Entry[]> {
		const out: Entry[] = [];
		for (const kind of ["Characters", "Places"]) {
			const dir = this.app.vault.getAbstractFileByPath(`${root.path}/${BIBLE}/${kind}`);
			const folders = dir instanceof TFolder ? [dir] : [];
			for (const d of folders) for (const f of d.children) {                 // `folders` grows while walking: notes in subfolders count too
				if (f instanceof TFolder) folders.push(f);
				else if (f instanceof TFile && f.extension === "md") out.push({ name: f.basename, text: withoutFactsFrom(await this.app.vault.cachedRead(f), except?.basename ?? null), kind });
			}
		}
		return out;
	}

	/**
	 * Audit a drafted chapter against everything established, fix the errors with minimal edits, and audit again.
	 * Up to 3 repair rounds. What can't be fixed is returned in `left` (and shown in the chapter), never hidden.
	 */
	private async verifyAndRepair(root: TFolder, file: TFile, chapter: string, ctx: StoryContext, previous: string, step?: (m: string) => void, known?: Corpus): Promise<{ text: string; left: Violation[]; checked: boolean; changed: boolean }> {
		const lang = this.settings.feedbackLanguage;
		const entries = await this.bibleEntries(root, file);
		const corpus = known ?? await this.earlierCorpus(root, file);
		const base = contextBlock(ctx);
		let text = chapter, changed = false;
		let issues: Violation[] = [];
		const replaced: string[] = [];                          // what earlier rounds replaced, to notice a repair that flips it back
		const inserted: string[] = [];                          // what earlier rounds wrote, to notice the audit disagreeing with our own fix
		const DISAGREE = " (The story's own notes seem to disagree about this: decide which is right. It was not changed again.)";
		for (let round = 0; round <= 3; round++) {
			step?.(round ? `Checking ${file.basename} again (round ${round + 1})…` : `Fact-checking ${file.basename}…`);
			try {
				issues = await this.auditChapter(root, file, text, base, previous, entries, ctx.earlier, corpus);
			} catch (e) {
				return { text, left: [{ quote: "", problem: `The fact check could not run (${(e as Error).message}). Run "Check this chapter's continuity" yourself.`, source: "", certainty: "ai", unchecked: true }], checked: false, changed };
			}
			if (!issues.length) return { text, left: [], checked: true, changed };
			// the audit flags a sentence our own repair wrote: the sources contradict each other, so stop rewriting and leave it to the author
			if (touchesInserted(issues, inserted).length) { issues = issues.map((v) => ({ ...v, problem: v.problem.endsWith(DISAGREE) ? v.problem : v.problem + DISAGREE })); break; }
			if (round === 3) break;
			step?.(`Fixing ${issues.length} fact error${issues.length === 1 ? "" : "s"} in ${file.basename}…`);
			const list = issues.map((v, i) => `${i + 1}. ${v.quote ? `QUOTE: ${v.quote}\n   ` : ""}PROBLEM: ${v.problem}${v.source ? `\n   ESTABLISHED IN: ${v.source}` : ""}${v.fix ? `\n   SUGGESTED FIX: ${v.fix}` : ""}`).join("\n");
			const present = await this.bibleEntriesIn(root, text, file);
			let rep: Record<string, unknown>;
			try { rep = obj(await this.ai.json(P.repairChapterPrompt(lang), `${base}${present}\n\nERRORS FOUND IN THE CHAPTER:\n${list}\n\nCHAPTER "${file.basename}":\n${text}`,
				{ maxTokens: Math.min(16000, Math.round(text.length / 2) + 1500), temperature: 0.2, patient: true }));
			} catch (e) {                                       // the repair failed: keep the chapter and list what was found, don't throw the draft away
				console.warn("Story Companion: the repair could not run:", (e as Error).message);
				break;
			}
			const proposed = objs(rep.edits).map((e) => ({ quote: str(e.quote), replacement: str(e.replacement) }));
			// a repair that would put back what an earlier round removed means the sources disagree: stop and leave it to the author
			const { keep, contested } = withoutFlipFlops(proposed, replaced);
			const r = applyEdits(text, keep, findQuote);
			for (const e of keep) { const n = normalizeForProof(e.quote); if (n.length >= 15) replaced.push(n); }
			for (const e of keep) { const n = normalizeForProof(e.replacement); if (n.length >= 8) inserted.push(n); }
			if (contested) { issues = issues.map((v) => ({ ...v, problem: v.problem + DISAGREE })); break; }       // the repair wanted to undo an earlier one: stop
			if (!r.applied) break;                              // nothing could be applied: stop, don't loop
			text = scrubNotes(r.text).text;
			changed = true;
		}
		return { text, left: issues, checked: false, changed };
	}

	/**
	 * One audit, three layers: the AI's claim-by-claim pass over the whole chapter, a narrow pass for each character and
	 * place in it (only their passages against only their facts), and free local checks. Returns real, located problems only.
	 */
	private async auditChapter(root: TFolder, file: TFile, text: string, base: string, previous: string, entries: Entry[], earlier: string, corpus: Corpus): Promise<Violation[]> {
		const here = mentioned(entries, text);
		const local = [...localChecks(text, here.filter((e) => e.kind === "Characters")), ...nameHints(text, entries)];
		const present = await this.bibleEntriesIn(root, text, file);
		const hints = local.length ? `\n\nSOFTWARE FOUND THESE POSSIBLE ERRORS (confirm each against the established facts; report the real ones):\n${local.map((v) => `- "${v.quote}": ${v.problem}`).join("\n")}` : "";
		const lang = this.settings.feedbackLanguage;
		const out: Violation[] = [];
		// everything the auditor was given: an error is only accepted when its "proof" is copied from this (invented canon is dropped)
		const material = `${base}\n${previous}${present}\n${relatedEvidence(corpus, text, 400, 400000)}\n${text}`;
		const take = (list: Record<string, unknown>[]) => {
			for (const e of list) {
				const quote = str(e.quote), problem = str(e.problem);
				if (!problem || !proofHolds(str(e.proof), material)) continue;
				if (quote && !findQuote(text, quote)) continue;         // a quote that isn't in the chapter is a hallucinated error
				if (!quote && str(e.type) !== "plan") continue;         // only a missing plan event may have no place in the text
				const q = quote.replace(/\s+/g, " ").trim();
				if (q && out.some((o) => { const oq = o.quote.replace(/\s+/g, " ").trim(); return oq && (oq.includes(q) || q.includes(oq)); })) continue;      // already reported
				out.push({ quote, problem, source: str(e.source), certainty: "ai", fix: str(e.fix), proof: str(e.proof) });
			}
		};
		const evidence = relatedEvidence(corpus, text);
		const earlierText = evidence ? `\n\nEARLIER TEXT (the real wording of earlier chapters that relates to this chapter; what it states is canon):\n${evidence}` : "";
		const res = obj(await this.ai.json(P.verifyChapterPrompt(lang),
			`${base}${earlierText}\n\n${previous}${present}${hints}\n\nCHAPTER "${file.basename}" (audit this):\n${text}`,
			{ maxTokens: 7000, temperature: 0, patient: true }));
		take(objs(res.issues));
		// focused passes: each part of a long chapter on its own, so every sentence gets full attention (a failed one is skipped)
		const parts = partsOf(text);
		if (parts.length >= 2) for (let i = 0; i < parts.length; i += this.lanes) {
			const batch = await Promise.all(parts.slice(i, i + this.lanes).map(async (part, k) => {
				const ev = relatedEvidence(corpus, part, 25, 6000);
				try {
					const r = obj(await this.ai.json(P.verifyPartPrompt(lang),
						`${base}${ev ? `\n\nEARLIER TEXT (the real wording of earlier chapters that relates to this part; what it states is canon):\n${ev}` : ""}\n\n${previous}${present}${hints}\n\nFULL CHAPTER "${file.basename}" (context only):\n${text}\n\nFOCUS PART ${i + k + 1} OF ${parts.length} (audit this):\n${part}`,
						{ maxTokens: 4000, temperature: 0, patient: true }));
					return objs(r.issues).filter((e) => !str(e.quote) || part.includes(str(e.quote).slice(0, 60)) || !!findQuote(part, str(e.quote)));
				} catch { return []; }
			}));
			for (const list of batch) take(list);
		}
		// one narrow pass per character or place, the most present first (a failed one is skipped: the whole-chapter pass above has already run)
		const queue = here.map((e) => ({ e, ...passagesMentioning(text, e) })).filter((x) => x.count > 0).sort((a, b) => b.count - a.count).slice(0, 8);
		const earlierLines = earlier.split("\n");
		for (let i = 0; i < queue.length; i += this.lanes) {
			const batch = await Promise.all(queue.slice(i, i + this.lanes).map(async ({ e, text: passages }) => {
				const re = nameMatcher(e.name);
				const lines = earlierLines.filter((l) => l.search(re) >= 0).join("\n");
				const ev = relatedEvidence(corpus, passages, 20, 5000);
				try {
					const r = obj(await this.ai.json(P.verifyEntityPrompt(lang),
						`ESTABLISHED ABOUT "${e.name}" (${e.kind === "Places" ? "place" : "character"}):\n${cut(e.text.trim(), 6000)}\n\nEARLIER CHAPTERS, LINES THAT MENTION THEM:\n${cut(lines, 6000) || "(none)"}${ev ? `\n\nEARLIER TEXT (real wording that relates to these passages):\n${ev}` : ""}\n\n${previous ? `${cut(previous, 3500)}\n\n` : ""}PASSAGES OF THE NEW CHAPTER "${file.basename}" THAT MENTION THEM:\n${passages}`,
						{ maxTokens: 2500, temperature: 0, patient: true }));
					return objs(r.issues);
				} catch { return []; }
			}));
			for (const list of batch) take(list);
		}
		// an independent strict second reader rejects the reports that don't truly clash, so correct text is never "repaired"
		const kept = await this.judgeIssues(out, text);
		// colours that contradict the bible are certain, even when the AI missed them
		for (const v of local) {
			if (v.certainty !== "certain") continue;
			if (kept.some((o) => o.quote && (o.quote.includes(v.quote) || v.quote.includes(o.quote)))) continue;
			kept.push(v);
		}
		return kept;
	}

	/**
	 * A strict second reader over reported contradictions (each with its quote and proof): returns only the ones that really clash.
	 * Reports without a quote (a missing plan event) pass. If the judge can't be reached, nothing is dropped.
	 */
	private async judgeIssues<T extends { quote: string; problem: string; proof?: string }>(list: T[], text: string): Promise<T[]> {
		const judged = list.filter((v) => v.quote && v.proof);
		if (!judged.length) return list;
		const verdict = new Map<T, boolean>();
		for (let i = 0; i < judged.length; i += 10) {
			const batch = judged.slice(i, i + 10);
			const items = batch.map((e, k) => {
				const r = findQuote(text, e.quote);
				const from = Math.max(0, (r?.[0] ?? 0) - 500), to = Math.min(text.length, (r?.[1] ?? 0) + 300);
				return `ITEM ${k + 1}\nAUDITOR'S CLAIM: ${e.problem}\nPASSAGE: ${text.slice(from, to)}\nQUOTED: ${e.quote}\nPROOF: ${e.proof}`;
			}).join("\n\n");
			try {
				const res = obj(await this.ai.json(P.judgeIssuesPrompt(), items, { maxTokens: 2500, temperature: 0, patient: true }));
				for (const v of objs(res.verdicts)) { const e = batch[Number(v.id) - 1]; if (e) verdict.set(e, v.real === true); }
			} catch { /* the judge couldn't be reached: keep these */ }
		}
		return list.filter((v) => verdict.get(v) !== false);
	}

	/** Summary, end state and new facts from the final text of a chapter. null when the AI can't be reached (then nothing is filed). */
	private async recordChapter(root: TFolder, file: TFile, chapter: string, ctx: StoryContext, threadsBefore: string[] = []): Promise<{ summary: string; endState: string; threads: string[]; facts: Record<string, unknown>[] } | null> {
		try {
			const res = obj(await this.ai.json(P.chapterRecordPrompt(this.settings.feedbackLanguage),
				`NAMES ALREADY IN THE BIBLE: ${ctx.names.join(", ") || "(none)"}${threadsBefore.length ? `\n\nOPEN SETUPS BEFORE THIS CHAPTER:\n${threadsBefore.map((t) => `- ${t}`).join("\n")}` : ""}\n\nSTORY BIBLE:\n${ctx.bible}\n\nEARLIER CHAPTERS (summaries):\n${ctx.earlier}\n\nCHAPTER "${file.basename}":\n${chapter}`,
				{ maxTokens: 3000, temperature: 0.1, patient: true }));
			const facts = objs(res.facts).filter((f) => str(f.subject) && str(f.fact)).map((f) => ({ subject: str(f.subject), kind: str(f.kind, "world"), fact: str(f.fact) }));
			void root;
			return { summary: str(res.summary).trim(), endState: str(res.endState).trim(), threads: strs(res.threads).slice(0, 12), facts: dropConflicting(facts, strs(res.conflicts)).slice(0, 8) };
		} catch { return null; }
	}

	isAiWritten(f: TFile): boolean {
		return this.app.metadataCache.getFileCache(f)?.frontmatter?.["ai-written"] === true;
	}

	async addFact(chapter: TFile, fact: { subject: string; kind: string; fact: string }): Promise<string> {
		const root = storyRoot(this.app, chapter);
		if (!root) throw new Error("No story folder");
		return addFact(this.app, root, fact, chapter);
	}

	async saveIdea(file: TFile | null, line: string): Promise<boolean> {
		const root = file ? storyRoot(this.app, file) : null;
		if (!root) { new Notice("Open a note inside a story folder to save ideas to it."); return false; }
		await appendToStory(this.app, root, "Ideas", `- ${line}`);
		return true;
	}

	/** Run an action for the story of the open note (or the only story in the vault). */
	private withStory(fn: (root: TFolder) => void) {
		const file = this.lastMarkdownView()?.file ?? this.app.workspace.getActiveFile();
		let root = storyRoot(this.app, file ?? null);
		if (!root) {
			const roots = new Set<TFolder>();
			for (const f of this.app.vault.getMarkdownFiles()) { const r = storyRoot(this.app, f); if (r) roots.add(r); }
			if (roots.size === 1) root = [...roots][0];
		}
		if (!root) { new Notice("Open a note inside your story folder first (one with a \"Story Bible\" folder)."); return; }
		fn(root);
	}

	async openTutorial() {
		const found = this.app.vault.getAbstractFileByPath(TUTORIAL_NAME);
		const f = found instanceof TFile ? found : await this.app.vault.create(TUTORIAL_NAME, TUTORIAL);
		const now = found instanceof TFile ? await this.app.vault.read(f) : TUTORIAL;
		if (now !== TUTORIAL && hash(now) === this.settings.tutorialHash) await this.app.vault.modify(f, TUTORIAL);        // an untouched older tutorial: bring it up to date
		else if (now !== TUTORIAL) new Notice("The tutorial has been updated since this note was made. To get the new one, delete or rename this note and open the tutorial again.", 10000);
		if (now === TUTORIAL || hash(now) === this.settings.tutorialHash) { this.settings.tutorialHash = hash(TUTORIAL); this.saveSoon(); }
		await this.app.workspace.getLeaf(false).openFile(f);
	}

	private marketing(root: TFolder) {
		void this.run("Marketing pack", async () => {
			const chapters = chapterFiles(this.app, root);
			if (!chapters.length) throw new Error("Write some chapters first.");
			const ctx = await storyContext(this.app, root, null);
			const first = await this.app.vault.read(chapters[0]);
			const opening = excerpt(this.app, first, chapters[0].name, 1200);
			const meta = storyMeta(this.app, root);
			const m = obj(await this.ai.json(P.marketingPrompt(this.settings.feedbackLanguage),
				[`BOOK TITLE: ${str(meta.title, root.name)}${str(meta.subtitle) ? ` (${str(meta.subtitle)})` : ""}${str(meta.author) ? `, by ${str(meta.author)}` : ""}`,
					`STORY OVERVIEW:\n${ctx.overview}`, `CHAPTER SUMMARIES:\n${ctx.earlier}`, `THE OPENING OF CHAPTER 1:\n${opening}`].join("\n\n"),
				{ maxTokens: 6000, temperature: 0.7 }));
			const dir = `${root.path}/${PUBLISH}`;
			const note = await writeText(this.app, `${dir}/Marketing pack.md`, marketingNote(meta, m, str(obj(meta.cover).palette, "night"), chapters.filter((f) => this.isAiWritten(f)).map((f) => f.basename)));
			await writeText(this.app, `${dir}/Excerpt.md`, excerpt(this.app, first, chapters[0].name));
			await saveStoryMeta(this.app, root, { tagline: str(m.tagline), blurb: str(m.blurb) });
			await this.app.workspace.getLeaf(false).openFile(note);
			new Notice("Marketing pack ready: read and edit it before using it. The blurb is now on the back of the paperback cover too (save the covers again).", 10000);
			return null;
		});
	}

	private brainstorm() {
		const a = this.activeCm();
		const file = a?.mv.file ?? null;
		const text = a?.view.state.doc.toString() ?? "";
		new BrainstormModal(this.app, (request) => void this.run("Ideas", async () => {
			const root = file ? storyRoot(this.app, file) : null;
			const ctx = root ? contextBlock(await storyContext(this.app, root, file, text)) : "";
			const current = file ? `CURRENT NOTE "${file.basename}" (most recent part):\n${proseOnly(text).slice(-12000)}` : "";
			const res = obj(await this.ai.json(P.brainstormPrompt(this.settings.feedbackLanguage),
				`${ctx}\n\n${current}\n\nTHE AUTHOR ASKS: ${request}`, { maxTokens: 3000, temperature: 0.9 }));
			return { kind: "ideas", file, request, ideas: objs(res.ideas).map((i) => ({ title: str(i.title), idea: str(i.idea), why: str(i.why) })) };
		})).open();
	}

	// ---------- importing a book that was written elsewhere ----------

	private importBook(preset?: TFile) {
		if (this.changing || this.writing) { new Notice("The AI is busy with another request. Try again in a moment."); return; }
		const active = this.app.workspace.getActiveFile();
		const folder = active?.parent && !active.parent.isRoot() ? (storyRoot(this.app, active)?.parent?.path ?? active.parent.path) : "";
		new ImportModal(this.app, { folder: folder === "/" ? "" : folder, aiReady: this.ai.ready, preset }, (r) => void this.runImport(r)).open();
	}

	private async runImport(r: ImportRequest) {
		const notice = new Notice("Creating your story folder…", 0);
		try {
			const meta: ImportedMeta = { title: r.title || r.book.title || "Untitled story", author: r.author, language: r.book.language, source: r.book.source, fileName: r.fileName };
			const imp = await createImportedStory(this.app, r.folder, meta, r.book.chapters);
			notice.hide();
			await this.app.workspace.getLeaf(false).openFile(imp.story);
			new Notice(`"${meta.title}" imported: ${imp.files.length} chapter${imp.files.length === 1 ? "" : "s"}. ${r.useAi ? "Now building the story bible…" : "Your text is untouched."}`, 8000);
			if (r.useAi) await this.buildBible(imp.root, meta);
		} catch (e) {
			notice.hide();
			new Notice(`Couldn't import the book: ${(e as Error).message}`, 10000);
		}
	}

	/** Read every written chapter once (summary, people, places, facts), then build the bible from all of it. Chapters are never changed. */
	private async buildBible(root: TFolder, importMeta: ImportedMeta | null) {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		if (this.changing || this.writing) { new Notice("The AI is already busy with another request."); return; }
		const files = chapterFiles(this.app, root);
		if (!files.length) { new Notice("There are no chapters in this story yet."); return; }
		this.changing = true; this.stopChanging = false;
		const lang = this.settings.feedbackLanguage;
		const story = storyNote(this.app, root);
		const titles: string[] = [], summaries: string[] = [];
		const analyses: (ChapterAnalysis | null)[] = files.map(() => null);
		let done = 0;
		const failed: string[] = [];
		const notice = new Notice("", 0);
		const progress = () => notice.setMessage(createFragment((d) => {
			d.createDiv({ text: `Reading your book… ${done} of ${files.length} chapters` });
			const b = d.createEl("button", { text: "Stop", cls: "mod-warning" });
			b.addEventListener("click", (ev) => { ev.stopPropagation(); this.stopChanging = true; b.setText("Stopping…"); b.disabled = true; });
		}));
		progress();
		try {
			const raws = await Promise.all(files.map((f) => this.app.vault.read(f)));
			files.forEach((f, i) => {
				titles[i] = /^#\s+(.+)$/m.exec(raws[i])?.[1]?.trim() ?? f.basename.replace(/^\d+\s*/, "");
				summaries[i] = str(obj(this.app.metadataCache.getFileCache(f)?.frontmatter).summary);
			});
			let next = 0;
			const worker = async () => {
				for (;;) {
					const i = next++;
					if (i >= files.length || this.stopChanging) return;
					const text = proseOnly(raws[i]).trim();
					try {
						if (text.length >= 200 && !summaries[i]) {
							const a = parseAnalysis(await this.ai.json(P.analyzeChapterPrompt(lang), `CHAPTER "${titles[i]}":\n${cut(text, 60000)}`, { maxTokens: 2500, temperature: 0.2, patient: true }));
							analyses[i] = a;
							if (a.summary) {
								summaries[i] = a.summary;
								await this.app.fileManager.processFrontMatter(files[i], (fm: Record<string, unknown>) => { fm.summary = a.summary; if (!fm.status) fm.status = "written"; });
							}
						}
					} catch (e) {
						const msg = (e as Error).message;
						failed.push(`${files[i].basename}: ${msg}`);
						if (/API key|balance/i.test(msg)) this.stopChanging = true;
					}
					done++; progress();
				}
			};
			await worker();     // the first alone: DeepSeek caches the shared start of the request, the others are cheaper
			await Promise.all(Array.from({ length: this.lanes }, worker));
			if (this.stopChanging) {
				notice.hide();
				new Notice(`Stopped after ${done} of ${files.length} chapters. The summaries so far are saved. Run "Build the story bible and chapter summaries" again to continue where it stopped.`, 12000);
				return;
			}
			notice.setMessage("Building the story bible from all the chapters… this takes a minute.");
			const rows = files.map((f, i) => ({ title: titles[i], summary: summaries[i], a: analyses[i] }));
			const plan = obj(await this.ai.json(P.reconstructBiblePrompt(lang), `BOOK: ${importMeta?.title ?? root.name}\n\n${digest(rows)}`, { maxTokens: 14000, temperature: 0.3, patient: true }));
			const placeholder = story ? (await this.app.vault.read(story)).includes("has not been built yet") : false;
			const meta: ImportedMeta = importMeta ?? { title: root.name, author: str(storyMeta(this.app, root).author), language: str(storyMeta(this.app, root).language), source: "", fileName: "" };
			await writeReconstruction(this.app, root, importMeta || placeholder ? story : null, meta, plan,
				files.map((f, i) => ({ name: f.basename, title: titles[i], summary: summaries[i], events: analyses[i]?.events ?? [] })));
			// file each chapter's main facts under the people and places that now have a note
			const chars = new Set(objs(plan.characters).map((c) => str(c.name).toLowerCase().replace(/\s+/g, " ").trim()));
			const places = new Set(objs(plan.places).map((c) => str(c.name).toLowerCase().replace(/\s+/g, " ").trim()));
			let filed = 0;
			for (let i = 0; i < files.length; i++) {
				const a = analyses[i];
				if (!a) continue;
				for (const f of chapterFacts(a, chars, places)) { try { await addFact(this.app, root, f, files[i]); filed++; } catch { /* a note that can't be written is skipped */ } }
			}
			notice.hide();
			if (story) await this.app.workspace.getLeaf(false).openFile(story);
			new Notice(`Story bible built: ${arr(plan.characters).length} characters, ${arr(plan.places).length} places, ${filed} facts filed, ${files.length} chapter summaries.${failed.length ? ` ${failed.length} chapter${failed.length === 1 ? "" : "s"} couldn't be read (run it again to retry).` : ""} Check it and fix what's wrong: it is a first draft from the AI.`, 15000);
			if (failed.length) console.warn("Story Companion: bible build problems:\n" + failed.join("\n"));
		} catch (e) {
			notice.hide();
			new Notice(`Couldn't finish the story bible: ${(e as Error).message} The chapter summaries so far are saved; run "Build the story bible and chapter summaries" again to continue.`, 15000);
		} finally {
			this.changing = false;
		}
	}

	private newStory() {
		if (!this.ai.ready) { new Notice(NO_KEY); return; }
		const active = this.app.workspace.getActiveFile();
		const def = active?.parent && !active.parent.isRoot() ? active.parent.path : "";
		new NewStoryModal(this.app, def, (v) => void (async () => {
			const notice = new Notice("Planning your story… this can take a minute.", 0);
			try {
				const plan = obj(await this.ai.json(P.planStoryPrompt(this.settings.feedbackLanguage),
					[`THE AUTHOR'S STORY:\n${v.idea.trim()}`,
						v.title.trim() && `TITLE: ${v.title.trim()}`,
						v.chapters.trim() && `NUMBER OF CHAPTERS: ${v.chapters.trim()}`,
						v.notes.trim() && `OTHER NOTES FROM THE AUTHOR: ${v.notes.trim()}`].filter(Boolean).join("\n\n"),
					{ maxTokens: 16000, temperature: 0.7 }));
				if (v.title.trim()) plan.title = v.title.trim();
				if (!arr(plan.chapters).length) throw new Error("The plan came back without chapters. Please try again.");
				const story = await writeStory(this.app, v.folder, plan, v.idea);
				notice.hide();
				await this.app.workspace.getLeaf(false).openFile(story);
				new Notice(`"${str(plan.title)}" is ready: ${arr(plan.chapters).length} chapters and a story bible. Change anything you like.`, 8000);
			} catch (e) {
				notice.hide();
				new Notice(`Couldn't plan the story: ${(e as Error).message}`, 10000);
			}
		})()).open();
	}
}

/** The measured problems of a book as a short text. */
export function measuredText(c: BookChecks): string {
	const lines: string[] = [];
	if (c.notes.length) lines.push(`Leftover notes to the author in the text: ${c.notes.map((n) => `${n.chapter}: "${n.line.slice(0, 80)}"`).join("; ")}.`);
	if (c.duplicateTitles.length) lines.push(`Chapter titles used more than once: ${c.duplicateTitles.map((d) => `"${d.title}" (${d.names.join(", ")})`).join("; ")}.`);
	if (c.repeats.length) lines.push(`Phrases the book leans on: ${c.repeats.slice(0, 8).map((r) => `"${r.phrase}" ×${r.count} in ${r.chapters} chapters`).join("; ")}.`);
	if (c.openers.length) lines.push(`Sentences that start the same way: ${c.openers.slice(0, 5).map((r) => `"${r.phrase}…" ×${r.count}`).join("; ")}.`);
	return lines.join("\n");
}
