// A stand-in for Obsidian, backed by a real folder on disk, so the real plugin can be run from Node (see run.mjs).
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
const YAML = { parse: (t) => yaml.load(t, { schema: yaml.JSON_SCHEMA }), stringify: (o) => yaml.dump(o, { lineWidth: -1 }) };

const g = globalThis;
g.window = g; g.activeWindow = g;
export const Platform = { isMobile: false, isDesktop: true };
export const normalizePath = (p) => p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/|\/$/g, "") || "/";

// ---- a DOM that accepts everything ----
export class El {
	constructor(tag = "div") { this.tag = tag; this.children = []; this.value = ""; this.style = {}; this.dataset = {}; this.text = ""; this.on = {}; this.checked = false; this.files = []; this.settings = []; return new Proxy(this, { get: (o, k, r) => (k in o || typeof k !== "string" || k === "then" ? Reflect.get(o, k, r) : () => undefined) }); }          // any other DOM call: accepted, does nothing
	make(tag, o) { const e = new El(tag); const opt = typeof o === "string" ? { cls: o } : o ?? {}; e.text = typeof opt.text === "string" ? opt.text : ""; if (opt.value) e.value = opt.value; e.attr = opt.attr; this.children.push(e); return e; }
	createEl(tag, o, cb) { const e = this.make(tag, o); cb?.(e); return e; }
	createDiv(o, cb) { return this.createEl("div", o, cb); }
	createSpan(o, cb) { return this.createEl("span", o, cb); }
	appendText(t) { this.children.push(Object.assign(new El("#text"), { text: t })); }
	setText(t) { this.text = t; this.children = []; }
	set textContent(t) { this.setText(t); } get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); }
	addEventListener(k, f) { (this.on[k] ??= []).push(f); }
	async fire(k) { for (const f of this.on[k] ?? []) await f({ stopPropagation() {}, preventDefault() {}, target: this }); }
	appendChild(c) { this.children.push(c); return c; }
	append(...c) { this.children.push(...c); }
	empty() { this.children = []; this.text = ""; }
	find(tag, re) { const out = []; const walk = (e) => { for (const c of e.children ?? []) { if ((!tag || c.tag === tag) && (!re || re.test(c.textContent))) out.push(c); walk(c); } }; walk(this); return out; }
	addClass() {} removeClass() {} toggleClass() {} setAttribute() {} setAttr() {} removeAttribute() {} remove() {} focus() {} scrollIntoView() {} toggle() {} hide() {} show() {} setCssProps() {} setCssStyles() {}
	get classList() { return { add() {}, remove() {}, toggle() {} }; }
	querySelector() { return null; } querySelectorAll() { return []; }
}
g.createFragment = (cb) => { const e = new El("fragment"); cb?.(e); return e; };
g.createDiv = (o) => new El().createDiv(o);
g.createEl = (t, o) => new El().createEl(t, o);

// ---- files ----
export class TAbstractFile {}
export class TFile extends TAbstractFile {
	constructor(p, parent) { super(); this.path = p; this.name = path.posix.basename(p); this.extension = path.posix.extname(p).slice(1); this.basename = this.name.replace(/\.[^.]+$/, ""); this.parent = parent; }
}
export class TFolder extends TAbstractFile {
	constructor(p, parent) { super(); this.path = p || "/"; this.name = path.posix.basename(p); this.parent = parent; this.children = []; }
	isRoot() { return this.path === "/"; }
}
export class Vault {
	constructor(dir) { this.dir = dir; this.map = new Map(); this.root = new TFolder("", null); fs.mkdirSync(dir, { recursive: true }); this.scan("", this.root); }
	abs(p) { return path.join(this.dir, p); }
	scan(rel, folder) {
		for (const d of fs.readdirSync(this.abs(rel), { withFileTypes: true })) {
			if (d.name.startsWith(".")) continue;
			const p = rel ? `${rel}/${d.name}` : d.name;
			const f = d.isDirectory() ? new TFolder(p, folder) : new TFile(p, folder);
			folder.children.push(f); this.map.set(p, f);
			if (d.isDirectory()) this.scan(p, f);
		}
	}
	getRoot() { return this.root; }
	getAbstractFileByPath(p) { return p === "/" || p === "" ? this.root : this.map.get(p) ?? null; }
	getFileByPath(p) { const f = this.map.get(p); return f instanceof TFile ? f : null; }
	getMarkdownFiles() { return [...this.map.values()].filter((f) => f instanceof TFile && f.extension === "md"); }
	parentOf(p) { const i = p.lastIndexOf("/"); const f = i < 0 ? this.root : this.map.get(p.slice(0, i)); if (!f) throw new Error("No parent folder for " + p); return f; }
	async createFolder(p) { if (this.map.has(p)) throw new Error("Folder already exists."); fs.mkdirSync(this.abs(p), { recursive: true }); const par = this.parentOf(p); const f = new TFolder(p, par); par.children.push(f); this.map.set(p, f); return f; }
	async create(p, text) { if (this.map.has(p)) throw new Error("File already exists."); const par = this.parentOf(p); fs.writeFileSync(this.abs(p), text); const f = new TFile(p, par); par.children.push(f); this.map.set(p, f); return f; }
	async rename(f, to) { fs.renameSync(this.abs(f.path), this.abs(to)); this.map.delete(f.path); f.path = to; f.name = to.split("/").pop(); f.basename = f.name.replace(/\.[^.]+$/, ""); this.map.set(to, f); }
	async createBinary(p, data) { return this.create(p, Buffer.from(data)); }
	async modifyBinary(f, data) { fs.writeFileSync(this.abs(f.path), Buffer.from(data)); }
	async read(f) { return fs.readFileSync(this.abs(f.path), "utf8"); }
	cachedRead(f) { return this.read(f); }
	async readBinary(f) { const b = fs.readFileSync(this.abs(f.path)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
	async modify(f, t) { fs.writeFileSync(this.abs(f.path), t); }
	async process(f, fn) { const t = fn(await this.read(f)); await this.modify(f, t); return t; }
	on() { return {}; }
}
const FM = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const frontmatter = (t) => { const m = FM.exec(t); if (!m) return undefined; try { return YAML.parse(m[1]) ?? {}; } catch { return undefined; } };

export class View { constructor(leaf) { this.leaf = leaf; this.app = leaf?.app; this.contentEl = new El(); this.containerEl = new El(); } addAction() { return new El(); } registerEvent() {} register() {} registerDomEvent() {} }
export class ItemView extends View {}
export class MarkdownView extends View {}
export class MarkdownRenderer { static async render(_a, t, el) { el.appendText(t); } }
export class WorkspaceLeaf {}
export class Editor {}

export class App {
	constructor(dir) {
		this.vault = new Vault(dir);
		this.opened = [];
		this.metadataCache = { getFileCache: (f) => ({ frontmatter: frontmatter(fs.readFileSync(this.vault.abs(f.path), "utf8")) }), on: () => ({}) };
		this.fileManager = { renameFile: (f, to) => this.vault.rename(f, to), processFrontMatter: async (f, fn) => this.vault.process(f, (t) => { const fm = frontmatter(t) ?? {}; fn(fm); return `---\n${YAML.stringify(fm)}---\n${t.replace(FM, "")}`; }) };
		const self = this;
		this.workspace = {
			views: {}, leaf: null, active: null,
			onLayoutReady() {}, on: () => ({}),
			getLeavesOfType: (t) => t === "markdown" ? (self.mdView ? [{ view: self.mdView }] : []) : self.workspace.leaf && t !== "markdown" ? [self.workspace.leaf] : [],
			getRightLeaf: () => { const leaf = { app: self, loadIfDeferred: async () => {}, setViewState: async (s) => { leaf.view = self.workspace.views[s.type](leaf); self.workspace.leaf = leaf; await leaf.view.onOpen?.(); } }; return leaf; },
			revealLeaf: async () => {},
			getActiveViewOfType: () => self.mdView ?? null, getMostRecentLeaf: () => null,
			getActiveFile: () => self.workspace.active,
			getLeaf: () => ({ openFile: async (f) => { self.workspace.active = f; self.opened.push(f.path); } }),
		};
	}
	/** Pretend a note is open in the editor. */
	open(file) {
		const text = fs.readFileSync(this.vault.abs(file.path), "utf8");
		const v = new MarkdownView({ app: this }); v.file = file;
		const editor = { getValue: () => text, getSelection: () => editor.sel ?? "", posToOffset: (p) => p.o, getCursor: () => ({ o: editor.at ?? 0 }), cm: { state: { field: () => undefined, doc: { toString: () => text, sliceString: (a, b) => text.slice(a, b), length: text.length } } } };
		v.editor = editor; this.mdView = v; this.workspace.active = file; return editor;
	}
}
export class Component { registerEvent() {} register() {} registerDomEvent() {} registerInterval() {} }
export class Plugin extends Component {
	constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; this.commands = {}; }
	async loadData() { return this.app.data ?? null; }
	async saveData(d) { this.app.data = JSON.parse(JSON.stringify(d)); }
	addSettingTab(t) { this.settingTab = t; } registerView(t, f) { this.app.workspace.views[t] = f; } registerEditorExtension() {} addStatusBarItem() { return new El(); } addRibbonIcon() {}
	addCommand(c) { this.commands[c.id] = c; }
}
export const log = [];
export class Notice {
	constructor(m) { this.setMessage(m); }
	setMessage(m) { const t = typeof m === "string" ? m : m?.textContent ?? ""; this.message = t; if (t) { log.push(t); g.onNotice?.(t); } return this; }
	hide() {}
}
// a dialog answers itself: g.onModal can fill things in; then the main (CTA) button is pressed
export class Modal {
	constructor(app) { this.app = app; this.contentEl = new El(); this.modalEl = new El(); this.titleEl = new El(); this.scope = { register() {} }; }
	setTitle(t) { this.title = t; return this; }
	open() { g.modalNow = this; this.buttons = []; void (async () => { await this.onOpen?.(); if ((await g.onModal?.(this)) === false) return; const b = this.buttons.find((x) => x.cta) ?? this.buttons[0]; await b?.click?.(); })(); }
	close() { this.onClose?.(); }
}
class Control {
	constructor() { this.inputEl = new El("input"); this.buttonEl = new El("button"); this.selectEl = new El("select"); this.toggleEl = new El(); this.sliderEl = new El(); this.extraSettingsEl = new El(); }
	setButtonText(t) { this.label = t; return this; } setCta() { this.cta = true; return this; } setWarning() { return this; } setDisabled(d) { this.disabled = d; return this; } setIcon() { return this; } setTooltip() { return this; } setPlaceholder() { return this; }
	setValue(v) { this.value = v; this.inputEl.value = v; return this; } getValue() { return this.value; } setLimits() { return this; } setDynamicTooltip() { return this; } addOption() { return this; } addOptions() { return this; }
	onChange(f) { this.change = f; return this; } onClick(f) { this.click = f; return this; } then(f) { delete this.then; f(this); return this; }
}
delete Control.prototype.then;
export class Setting {
	constructor(el) { this.settingEl = new El(); this.nameEl = new El(); this.descEl = new El(); this.controlEl = new El(); this.infoEl = new El(); this.controls = []; (el.settings ??= []).push(this); }
	setName(n) { this.name = n; return this; } setDesc() { return this; } setHeading() { return this; } setClass() { return this; } setDisabled() { return this; }
	add(cb) { const c = new Control(); this.controls.push(c); cb(c); return this; }
	addButton(cb) { return this.add((c) => { c.isButton = true; cb(c); g.modalNow?.buttons?.push(c); }); }
	addText(cb) { return this.add(cb); } addTextArea(cb) { return this.add(cb); } addToggle(cb) { return this.add(cb); } addDropdown(cb) { return this.add(cb); } addSlider(cb) { return this.add(cb); } addExtraButton(cb) { return this.add(cb); } addColorPicker(cb) { return this.add(cb); }
}
export class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = new El(); } }
export class Menu {}
export const setIcon = () => {};
export const setTooltip = () => {};
export const debounce = (f) => f;
export const editorInfoField = {}, editorLivePreviewField = {};
export const parseYaml = YAML.parse, stringifyYaml = YAML.stringify;

// ---- the network: DeepSeek with a hard spending limit, every call written to a ledger ----
const PRICE = { flash: [0.003, 0.15, 0.6], pro: [0.022, 0.66, 1.98] };       // $ per million, off-peak: cached input, input, output
const peak = (d) => { const h = d.getUTCHours(), w = d.getUTCDay(); return w > 0 && w < 6 && ((h >= 1 && h < 4) || (h >= 6 && h < 10)); };
export const spent = () => { try { return fs.readFileSync(process.env.SC_LEDGER, "utf8").split("\n").filter(Boolean).reduce((n, l) => n + JSON.parse(l).cost, 0); } catch { return 0; } };
export async function requestUrl(o) {
	const limit = Number(process.env.SC_LIMIT ?? 0);
	if (spent() >= limit) throw new Error(`Spending limit reached ($${limit})`);
	const t0 = Date.now();
	const r = await fetch(o.url, { method: o.method, headers: { "Content-Type": o.contentType, ...o.headers }, body: o.body });
	const text = await r.text();
	let json; try { json = JSON.parse(text); } catch { json = null; }
	const u = json?.usage;
	if (u) {
		const req = JSON.parse(o.body);
		const p = PRICE[/pro/.test(json.model) ? "pro" : "flash"], hit = u.prompt_cache_hit_tokens ?? 0;
		const cost = (hit * p[0] + (u.prompt_tokens - hit) * p[1] + u.completion_tokens * p[2]) / 1e6 * (peak(new Date()) ? 2 : 1);
		fs.appendFileSync(process.env.SC_LEDGER, JSON.stringify({ at: new Date().toISOString(), run: process.env.SC_RUN, what: req.messages[0].content.replace(/^You are helping an author[\s\S]*?language\.\n+/, "").slice(0, 60), in: u.prompt_tokens, hit, out: u.completion_tokens, think: u.completion_tokens_details?.reasoning_tokens ?? 0, s: Math.round((Date.now() - t0) / 1000), end: json.choices?.[0]?.finish_reason, cost }) + "\n");
		if (process.env.SC_CALLS) fs.appendFileSync(process.env.SC_CALLS, JSON.stringify({ req, reply: json.choices?.[0]?.message }) + "\n");
	}
	return { status: r.status, text, get json() { if (json === null) throw new Error("not JSON"); return json; } };
}
export class FileSystemAdapter {}
