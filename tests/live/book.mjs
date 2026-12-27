// Plan a short book from an idea and write every chapter, through the same dialogs a user goes through.
import fs from "node:fs";
export default async ({ app, plugin, args, story }) => {
	const spec = JSON.parse(fs.readFileSync(args[0], "utf8"));
	const set = (m, name, v) => m.contentEl.settings.find((s) => s.name === name).controls[0].change(v);
	const errors = [];
	globalThis.onModal = async (m) => {
		if (/Plan a new story/i.test(m.title)) { const t = m.contentEl.find("textarea")[0]; t.value = spec.idea; await t.fire("input"); if (spec.title) set(m, "Title", spec.title); set(m, "Number of chapters", String(spec.chapters)); set(m, "Anything else", spec.notes ?? ""); }
		else console.log(`DIALOG: ${m.title} | ${m.contentEl.textContent.slice(0, 500)}`);
	};
	const busy = async (f) => { while (f()) await new Promise((r) => setTimeout(r, 300)); };
	if (!story()) {
		plugin.commands["new-story"].callback();
		await busy(() => !app.opened.length && !M(app));
	}
	if (args[1] === "plan" || !story()) return;
	app.open(app.vault.getAbstractFileByPath(`${story().path}/Story.md`));
	await plugin.writeRemaining(story());
	await new Promise((r) => setTimeout(r, 1000)); await busy(() => plugin.ai.active > 0);
	function M() { return globalThis.failed; }
	void errors;
};
