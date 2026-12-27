// An outside reader (the larger model, which wrote none of it) lists the mistakes of a finished book. The same question for every version, so the numbers can be compared.
export default async ({ app, plugin, story, args }) => {
	plugin.settings.model = args[0] ?? "deepseek-v4-pro";
	const chapters = await plugin.chapterTexts(story());
	const words = chapters.reduce((n, c) => n + c.text.split(/\s+/).length, 0);
	const r = await plugin.ai.json("You are an experienced, exacting book editor. Reply with JSON.", `${chapters.map((c) => `=== ${c.name} ===\n${c.text}`).join("\n\n")}

Read this short book as a careful reader who paid for it. List every real mistake of coherence: contradictions (between or within chapters), things that make no sense or can't happen, plot holes, people knowing what they can't know or "discovering" what they know, scenes or information repeated as if new, broken time or arithmetic, objects that move or change by themselves, answers that don't fit the question, dropped threads. Quote each briefly. Rate each: 3 = any reader notices and it damages the story, 2 = an attentive reader notices, 1 = a nitpick. Check each again before listing it; don't list matters of taste.
Then rate from 1 to 10, strictly, against published novels: "coherence", "prose", "dialogue", "characters", "plot", "ending". And "worst": the 3 things that most need to improve, one sentence each.
Reply with JSON: {"errors":[{"where":"...","quote":"...","problem":"...","severity":2}],"scores":{"coherence":0,"prose":0,"dialogue":0,"characters":0,"plot":0,"ending":0},"worst":["..."]}`, { maxTokens: 8000, think: "high", patient: true });
	const n = [1, 2, 3].map((s) => r.errors.filter((e) => Number(e.severity) === s).length);
	console.log(`${chapters.length} chapters, ${words} words | errors: ${n[2]} serious, ${n[1]} noticeable, ${n[0]} nitpicks | ${JSON.stringify(r.scores)}`);
	for (const e of r.errors.sort((a, b) => b.severity - a.severity)) console.log(`  [${e.severity}] ${e.where}: "${String(e.quote).slice(0, 160)}" -> ${e.problem}`);
	for (const w of r.worst) console.log("  WORST: " + w);
};
