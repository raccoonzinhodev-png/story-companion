import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type StoryCompanion from "./main";
import type { Usage } from "./ai";
import type { ReadSize } from "./context";
import type { SavedReview } from "./panel";

export interface Settings {
	apiKey: string;
	baseUrl: string;
	model: string;
	feedbackLanguage: string;
	liveCheck: boolean;
	liveDelayMs: number;
	liveStyle: number;          // max style/dialogue suggestions per paragraph (0 = grammar only)
	liveEverywhere: boolean;    // also check notes outside story folders
	ignored: string[];
	usage: Usage;
	tutorialShown: boolean;
	chapterWords: number;       // length of chapters the AI drafts
	verifyDrafts: boolean;      // fact-check and repair every chapter the AI writes
	reviewHash: Record<string, string>;     // per chapter: a fingerprint of the text at its last book review (unchanged chapters are skipped)
	conflictSeen: Record<string, string>;   // per story: a fingerprint of the notes at the last contradiction check (unchanged notes aren't checked again)
	conflictIgnored: Record<string, string[]>; // per story: contradictions the author said to ignore
	lastReview: SavedReview | null;        // the last book review, so closing the panel or Obsidian never loses it
	timeoutMin: number;                    // minutes to wait for a long answer
	parallel: number;                      // requests sent at the same time in big jobs
	readSize: ReadSize;                    // how much of the story goes with each request
	tutorialHash: string;                  // fingerprint of the tutorial note as the plugin wrote it
	reviewLog: Record<string, string[]>;   // per chapter: passages a book review already changed or that the author skipped
}

export const DEFAULT_SETTINGS: Settings = {
	apiKey: "",
	baseUrl: "https://api.deepseek.com",
	model: "deepseek-v4-flash",
	feedbackLanguage: "English",
	liveCheck: true,
	liveDelayMs: 2000,
	liveStyle: 1,
	liveEverywhere: false,
	ignored: [],
	usage: { requests: 0, promptTokens: 0, completionTokens: 0 },
	tutorialShown: false,
	chapterWords: 2500,
	verifyDrafts: true,
	reviewHash: {},
	reviewLog: {},
	lastReview: null,
	timeoutMin: 6,
	parallel: 3,
	readSize: "full",
	tutorialHash: "",
	conflictSeen: {},
	conflictIgnored: {},
};

export class SettingsTab extends PluginSettingTab {
	constructor(app: App, private plugin: StoryCompanion) { super(app, plugin); }

	display(): void {
		const { containerEl: el } = this;
		const s = this.plugin.settings;
		const save = () => { void this.plugin.saveSettings(); };
		el.empty();

		new Setting(el).setName("Tutorial").setDesc("How to use every feature, step by step.")
			.addButton((b) => b.setButtonText("Open the tutorial").onClick(() => { void this.plugin.openTutorial(); }));

		new Setting(el).setName("AI connection").setHeading();
		new Setting(el).setName("API key")
			.setDesc(`For DeepSeek, get one at platform.deepseek.com. An AI on your own computer needs none. It's stored in this vault's plugin data, so don't share the vault's ${this.app.vault.configDir} folder.`)
			.addText((t) => { t.inputEl.type = "password"; t.setPlaceholder("sk-...").setValue(s.apiKey).onChange((v) => { s.apiKey = v.trim(); save(); }); });
		new Setting(el).setName("Model").setDesc("The name of the model, exactly as the service or your local app lists it.")
			.addText((t) => t.setValue(s.model).onChange((v) => { s.model = v.trim() || DEFAULT_SETTINGS.model; save(); }));
		new Setting(el).setName("API address").setDesc("Leave as is for DeepSeek. Any OpenAI-compatible service works, also one on your own computer: http://localhost:11434/v1 for Ollama, http://localhost:1234/v1 for LM Studio.")
			.addText((t) => t.setValue(s.baseUrl).onChange((v) => { s.baseUrl = v.trim() || DEFAULT_SETTINGS.baseUrl; save(); }));
		new Setting(el).setName("Test the connection").setDesc("Sends one tiny request to see if the key, model and address work.")
			.addButton((b) => b.setButtonText("Test").onClick(() => void (async () => {
				b.setButtonText("Testing…").setDisabled(true);
				try { new Notice(`It works: the AI answered in ${(await this.plugin.ai.test()).toFixed(1)} seconds.`); }
				catch (e) { new Notice((e as Error).message, 10000); }
				b.setButtonText("Test").setDisabled(false);
			})()));
		new Setting(el).setName("How much of the story the AI reads")
			.setDesc("Everything: best for DeepSeek and other large models. Choose less for a small model on your own computer. When a story is longer than this, the longest notes and the oldest chapter summaries are shortened first.")
			.addDropdown((d) => d.addOptions({ full: "Everything (up to about 40k tokens)", medium: "Medium (about 18k tokens)", small: "Small (about 6k tokens)" })
				.setValue(s.readSize).onChange((v) => { s.readSize = v as ReadSize; save(); }));
		new Setting(el).setName("Requests at the same time").setDesc("For big jobs such as the book review. Use 1 for an AI on your own computer.")
			.addSlider((sl) => sl.setLimits(1, 6, 1).setValue(s.parallel).onChange((v) => { s.parallel = v; save(); }));
		new Setting(el).setName("Longest wait for an answer").setDesc("For an AI on your own computer, which can need much longer for a whole chapter.")
			.addDropdown((d) => d.addOptions({ "6": "6 minutes", "15": "15 minutes", "30": "30 minutes", "60": "1 hour" })
				.setValue(String(s.timeoutMin)).onChange((v) => { s.timeoutMin = Number(v); save(); }));
		new Setting(el).setName("Language for explanations")
			.setDesc("The language of feedback and reasons. Suggested text is always in the language you write in.")
			.addText((t) => t.setValue(s.feedbackLanguage).onChange((v) => { s.feedbackLanguage = v.trim() || "English"; save(); }));

		new Setting(el).setName("Suggestions as you write").setHeading();
		new Setting(el).setName("Check while I write")
			.setDesc("When you pause, the paragraph you just wrote is checked, and problems are underlined. Tap an underline to see the suggestion.")
			.addToggle((t) => t.setValue(s.liveCheck).onChange((v) => { s.liveCheck = v; save(); }));
		new Setting(el).setName("Pause before checking").setDesc("Seconds of no typing before the paragraph is checked.")
			.addSlider((sl) => sl.setLimits(1, 8, 0.5).setValue(s.liveDelayMs / 1000)
				.onChange((v) => { s.liveDelayMs = v * 1000; save(); }));
		new Setting(el).setName("Style suggestions per paragraph")
			.setDesc("How many \"this could be written better\" suggestions to show per paragraph. 0 = only grammar, spelling and punctuation.")
			.addDropdown((d) => d.addOptions({ "0": "0 (grammar only)", "1": "1", "2": "2", "3": "3" })
				.setValue(String(s.liveStyle)).onChange((v) => { s.liveStyle = Number(v); save(); }));
		new Setting(el).setName("Check every note")
			.setDesc("Off: only notes inside a story folder (one with a \"Story Bible\" folder) are checked. On: every note you write in.")
			.addToggle((t) => t.setValue(s.liveEverywhere).onChange((v) => { s.liveEverywhere = v; save(); }));
		new Setting(el).setName("Ignored suggestions").setDesc(`${s.ignored.length} suggestion(s) you chose to ignore.`)
			.addButton((b) => b.setButtonText("Forget them").onClick(() => { s.ignored = []; save(); this.display(); }));

		new Setting(el).setName("Chapters written by AI").setHeading();
		new Setting(el).setName("Chapter length")
			.setDesc("About how many words \"Write this chapter with AI\" aims for. AI drafts only go into chapters that have no text yet, and they are marked as AI-written.")
			.addDropdown((d) => d.addOptions({ "1500": "1,500 words", "2500": "2,500 words", "3500": "3,500 words", "5000": "5,000 words" })
				.setValue(String(s.chapterWords)).onChange((v) => { s.chapterWords = Number(v); save(); }));
		new Setting(el).setName("Fact-check AI chapters")
			.setDesc("After the AI writes a chapter, a second pass checks every claim against your story bible, the earlier chapters and the plan, and fixes errors before the chapter is saved (up to 3 rounds). Costs about 2 to 4 extra requests per chapter. Anything it can't fix is listed in a warning box at the top of the chapter.")
			.addToggle((t) => t.setValue(s.verifyDrafts).onChange((v) => { s.verifyDrafts = v; save(); }));

		new Setting(el).setName("Usage").setHeading();
		const u = s.usage;
		const hit = u.promptTokens > 0 ? Math.round(100 * (u.cacheHitTokens ?? 0) / u.promptTokens) : 0;
		new Setting(el).setName(`${u.requests} requests, ${(u.promptTokens / 1000).toFixed(0)}k tokens in (${hit}% served from DeepSeek's cheaper cache), ${(u.completionTokens / 1000).toFixed(0)}k out`)
			.setDesc("Counted on this device. Check the exact cost on platform.deepseek.com. Repeated context (your story bible) costs much less when the cache is used: running big jobs in one go helps.")
			.addButton((b) => b.setButtonText("Reset").onClick(() => { s.usage = { requests: 0, promptTokens: 0, completionTokens: 0, cacheHitTokens: 0 }; save(); this.display(); }));
		new Setting(el).setName("Support Story Companion").setDesc("Free plugin. Optional tip, never required.")
			.addButton((b) => b.setButtonText("Ko-fi").onClick(() => window.open("https://ko-fi.com/raccoonzinho")));
	}
}
