// The prompts behind "plan a story" and "write this chapter": plan, plan check, draft, line edit, two audits, repair, and the read of the whole book.
// Every request about a chapter starts with the same material (see writer.ts) and ends with one of these tasks, so DeepSeek serves the material from its cache.

export const STORY_SYSTEM = `You are the writing room of one novel: novelist, line editor and continuity editor. You first get the book's material (overview, chapter plans, the full text of the earlier chapters, the story bible) and then ONE task. Do exactly that task, in the format it asks for.
What counts as true, when sources differ: 1. the text of the earlier chapters (the reader has read it), 2. the story bible, 3. the plans. The plans say what is MEANT to happen; a detail in a plan gives way to what the chapters already show.
Write in the language of the book.`;

const PLAN_SHAPE = `{
 "title": "text", "logline": "one sentence", "genre": "text", "audience": "text", "tone": "text", "pov": "point of view and tense", "themes": ["text"],
 "premise": "1 or 2 paragraphs: the whole story in short, beginning to end, with the ending",
 "truth": ["the hidden story: what REALLY happened before and behind the scenes, in order, one fact per line, with dates or ages, who did it, why, and who knows it now"],
 "characters": [{"name": "text", "role": "text", "age": "only the age at the start of the book, as text, e.g. \\"34\\"", "appearance": "text", "personality": "text", "wants": "text", "fears": "text", "arc": "text", "relationships": ["text"], "voice": "how they speak"}],
 "places": [{"name": "text", "description": "layout and fixed details: what is where, how you get in, how far it is from the other places"}],
 "world": ["a rule or fact that must stay true"],
 "timeline": [{"when": "text", "event": "text"}],
 "chapters": [{"number": 1, "title": "text", "when": "day and time of day, counted from the start of the book (Day 1, morning)", "where": "text", "pov": "text", "summary": "2 to 4 sentences", "events": ["key beat, in order, with its cause"], "learns": ["who finds out what in this chapter, and how"], "ends": "where everyone is and what has changed when the chapter ends", "purpose": "text"}],
 "questions": ["text"], "ideas": ["text"]
}`;

/** How much fits a chapter of this length. */
const beats = (words: number) => words < 2000 ? "3 or 4" : words < 3000 ? "4 or 5" : words < 4500 ? "5 to 7" : "6 to 9";

export function planStoryPrompt(lang: string, words: number): string {
	return `You are a story development editor. The author tells you their story in their own words. Turn it into a working story bible and a chapter plan that is ready to be written from: a stranger must be able to write any chapter from it without inventing a fact another chapter depends on.
- Everything the author said is canon: keep all of it, change none of it.
- Fill the gaps the story needs, simply and in the spirit of the idea. Keep the cast small: only people the story uses.
- Simple beats intricate. A reader must be able to follow the story easily and retell it in five sentences. Prefer few people, few places and one strong line of events to many clever details: every extra name, date and object is a chance to get something wrong.
- FIRST work out the hidden story ("truth", at most 10 short lines): what really happened, in order, with ages and dates that add up, why each person did what they did, and who knows. Every mystery needs a complete, simple answer that explains every clue. Motives must be strong enough for what people do: if someone keeps a secret for years, it is clear why they couldn't simply tell, and why it comes out NOW.
- Then plan the chapters. Each has a clear purpose, moves the story forward with something new, and follows from the one before by cause and effect ("because of that", not "and then"). The main character's own choices drive it; no lucky coincidence solves a problem.
- Spread the discoveries: each is made once, in one chapter, by a believable way ("learns"). Nobody acts on something they haven't learned yet. Every object or clue that matters later is planted earlier, and everything planted pays off.
- The clock must work: "when" runs on without holes or overlaps, travel and healing take real time, ages and "years ago" match everywhere, and the season fits.
- Give each chapter a different shape: not every chapter a quiet talk at a table. Include friction: people want different things, someone refuses, something goes wrong. The climax comes near the end; the last chapter closes the story and is not a summary.
- Every chapter has a DIFFERENT title. The plan says what happens; it contains no prose.
- Use the requested number of chapters; otherwise what the story needs (12 to 30 for a novel, fewer for a novella). Each chapter will be about ${words} words long, and its events must be played out as real scenes with talk and action, not told in passing: so ${beats(words)} "events" per chapter, one short sentence each, in the order they happen, usually in one to three scenes. If the story has more in it than fits, simplify the story.
- Keep every entry short: "summary" 2 to 4 sentences, "learns" at most 3 short lines, "ends" one or two sentences.
- "questions": 3 to 6 things the author may want to change (phrased as questions). The plan must already work without the answers: decide everything the chapters need. "ideas": 3 to 5 optional ideas, clearly suggestions.
- Write bible and plan in the language the author used; "questions" and "ideas" in ${lang}.

Reply with ONE valid JSON object in exactly this shape. Every value is a text in double quotes or a list, except "number":
${PLAN_SHAPE}`;
}

export function checkPlanPrompt(words: number): string {
	return `You are the toughest story editor in the house. Below is an author's idea and a plan made from it. The book will be written chapter by chapter from this plan, so every hole in it becomes a mistake in the book. Find the holes and close them.
Go through these one by one, thinking each through to the end:
1. The author's idea: is anything in it missing, changed or contradicted? (The idea always wins.)
2. Arithmetic: every age, date, "years ago" and day count, checked against all others. Work each one out: how old was each person at each event of "truth" and "timeline"?
3. Logic: does the hidden story explain every clue? Could the clue exist at all (who made it, when, how did it get there)? Is there an obvious simpler thing a sensible person would have done? Then give a reason why not, or change it.
4. Knowledge: for every chapter, who knows what at that point? Does anybody use, hide or mention something they can't know yet? Is a discovery made twice?
5. Cause and effect: why does each chapter happen, and why now? Does a chapter depend on luck?
6. Objects, places and people: where is each important object at every moment? Do descriptions of the same place agree? Does anybody vanish from the story or appear from nowhere?
7. Setups without payoff, payoffs without setup, threads left hanging at the end (unless on purpose).
8. "when", "where" and "ends" of each chapter against the start of the next.
9. Two chapters that do the same job. A chapter with more than ${beats(words)} events (it will be about ${words} words, played out in scenes): move, merge or drop some. Too many names, places or dates to follow: simplify. Close a hole by taking something away rather than by adding an explanation, wherever you can.
Then return the corrected plan: the WHOLE plan again, every field, with all fixes worked in everywhere they matter (a changed date is changed in the premise, truth, timeline, characters and chapters). Keep the number of chapters, the title and what is already good. Don't explain fixes inside the plan.

Reply with ONE valid JSON object: {"problems": ["each hole you closed, one short sentence"], "plan": ${PLAN_SHAPE}}`;
}

export function draftPrompt(chapter: string, words: number): string {
	return `TASK: write the chapter "${chapter}" of this book, complete, as finished prose of about ${words} words (between ${Math.round(words * 0.85)} and ${Math.round(words * 1.25)}).

Before you write, think it through: what has the reader just read, and in which place, hour, weather and mood did the last chapter stop? Who is in each scene, what do they want from each other, what do they know at this moment and what NOT yet? Which objects are where, and in what state? At what hour does each scene start, and how long has everything lasted by then? Which beats does the plan ask for, and what makes each one happen? How does this chapter differ in shape and mood from the last one?

THE STORY
- Every beat of this chapter's plan happens, in order, on the page, as part of scenes. Nothing from a later chapter's plan happens, is revealed or is given away.
- Continue from where the last chapter stopped. If time has passed, say so in the first lines. If the last chapter already told a moment, don't tell it again.
- Everything agrees with the earlier chapters down to small things: what a room looks like, which door is locked, who has the key, what someone wore, what was said and promised, how people address each other. Before you mention anything a second time, recall how it was the first time.
- A character knows only what they have seen or been told. When they talk about something for the first time, they react like it; when they already discussed it, they don't discover it again.
- Every time and number is worked out before it is written: hours from clock to clock, days, ages, years, how many things are in the room, what was loaded and unloaded. When the sum isn't certain or doesn't matter, let people speak loosely ("half the night", "since the morning", "too long"): people rarely count.
- People can only report what they could see, hear or be told from where they were. Somebody shut in a box doesn't know who stood outside.
- Cause before effect: people act for reasons the reader can see, answer what was actually said, and can physically do what they do (hands, positions, distances, light). New people and places get the few words a reader needs to picture them.
- Don't add big facts the plan doesn't have (a new relative, a crime, an illness, a date). Small inventions are welcome when they contradict nothing.

THE PROSE
- Scenes, not summary: action, talk and concrete detail that only this place and these people would have. Let the reader draw the conclusion; don't explain a feeling after showing it.
- People speak like themselves, differently from each other, and not always to the point. They interrupt, dodge, get it wrong. No speeches that explain the plot.
- Keep the voice, tense, point of view, spelling (British or American) and the way talk is marked ("…", '…', «…» or a dash) of the earlier chapters. Chapters by the author set the voice.
- Plain, exact words. At most one comparison ("like", "as if") per page, only when it shows something. No stock phrases, no strings of three, no "not X but Y", no one-line paragraphs for effect more than once or twice.
- Don't reuse images, gestures, jokes or closing lines from earlier chapters, and don't give everybody the same small gestures (nodding, pausing, looking at their hands, letting out a breath).
- Vary how paragraphs and sentences begin. End on something that happens or is said, not on a reflection or a summary of the mood.

THE FORM
- A new paragraph every time somebody else speaks or acts; a blank line between paragraphs. In talk without "said", each new paragraph is the other person: when the same one goes on, keep it in the same paragraph or name them. A line with only * * * between scenes, and only when time or place jumps.
- Only the prose of the chapter: no title, no heading, no notes, no comments.`;
}

/** The line editor: removes what makes prose read as machine-made, without touching a fact. */
export function linePrompt(findings: string): string {
	return `TASK: you are the line editor. Read the NEW CHAPTER below as a demanding reader who has just read the earlier chapters, and mark what must be better before it is printed. Look for:
- a phrase, image, gesture or closing move that the earlier chapters (or this one) already used
- a feeling or point explained after the scene has shown it; an ending that sums up
- comparisons that show nothing, or too many close together
- stock phrases, padding, a sentence that says nothing, strings of three, runs of sentences that begin the same way
- dialogue that explains the plot, that nobody would say aloud, or that doesn't answer what was said; talk in which it's unclear who speaks
- wrong words, wrong tense, grammar mistakes, sentences one has to read twice
${findings ? `\nSOFTWARE COUNTED THESE (fix those that are real):\n${findings}\n` : ""}
Fix each with the smallest edit that solves it. Don't flatten good, plain or odd-on-purpose writing. Never change what happens, who says or knows what, or any fact, name, time or place. At most 25 edits, the most needed first; an empty list if the chapter is clean.
Each edit: "quote" copied EXACTLY from the new chapter (long enough to be unique, a sentence or two at most), "replacement" the complete new text for exactly that quote ("" to cut it; the text around it must still read well). Quotes don't overlap.

Reply with JSON: {"edits":[{"quote":"...","replacement":"..."}]}`;
}

const ISSUE_SHAPE = (lang: string) => `For each problem:
- "quote": copied EXACTLY from the chapter you are checking: the shortest sentence or phrase that shows it. For a missing event: the sentence after which it belongs.
- "problem": in ${lang}, one or two sentences: what is wrong, and with what it clashes.
- "proof": copied EXACTLY from the material (or from this chapter): the sentence that shows what is established. "" only when the passage is wrong by itself.
- "source": where the proof stands ("Chapter 2", "Bible: Mara", "Plan of chapter 5").
- "fix": the replacement for exactly the quoted text, in the book's language and voice; "" if it should be cut.
Check every problem again before you report it: read the passage and the proof once more and ask if both can be true (time passed, somebody lies or is mistaken, a figure of speech, a different person). Leave it out if they can. New details that contradict nothing are fine. An empty list is a good answer: never fill it up.`;

/** First audit: facts against everything established. */
export function factsPrompt(lang: string, dismissed: string): string {
	return `TASK: you are the continuity editor. Check the CHAPTER TO CHECK against everything established, before a reader finds the mistakes. For every statement about a person, place, object, date or earlier event, look up what the earlier chapters and the bible say about the same thing. In particular:
- names, ages, looks, relationships, jobs, who knows whom, how people address each other
- places: the layout, doors, locks, keys, colours, what works and what is broken, distances
- objects: who has it, where it was put, whether it was lost, broken or given away, what exactly it is or says
- time: day, hour, season, weather, "years ago", how long ago the last scene was; do the sums
- knowledge: who knows what at this moment; somebody "discovers" what they already knew, or knows what nobody told them
- what was said, promised or decided earlier; "for the first time" when it isn't
- quotations: a letter, diary or sentence quoted before must have the same words
- this chapter's plan: a beat that is missing or turned around ("missing"), or something that belongs to a later chapter ("leak")
${dismissed}
${ISSUE_SHAPE(lang)}
- "type": "fact", "place", "object", "time", "knowledge", "missing" or "leak".

First write "suspects": one short line for each thing that looks wrong ("passage | what it clashes with | real or not"). At most 15 lines, each a different thing, never the same one twice, and nothing that is simply fine. Only the real ones go in "issues", at most 10, the worst first.
Reply with JSON: {"suspects":["..."],"issues":[{"type":"...","quote":"...","problem":"...","proof":"...","source":"...","fix":"..."}]}`;
}

/** Second audit: does the chapter hold together by itself? */
export function sensePrompt(lang: string, dismissed: string): string {
	return `TASK: you are a very attentive first reader. Read the CHAPTER TO CHECK slowly and report every place where it doesn't make sense, where you'd stop and think "wait, what?". Picture each scene as if you had to film it. In particular:
- the chapter contradicts itself: a detail, position, time of day, number or statement that was different some paragraphs before
- the physical: somebody uses something they put down, stands up twice, sees what can't be seen from there, is suddenly somewhere else; an object appears from nowhere
- talk: a reply to something that wasn't said, a question asked again after it was answered, the wrong person speaking, somebody named by a person who never heard the name
- people: a reaction that fits nothing that happened, a decision without a reason, a sensible question nobody asks although everybody would
- the start doesn't fit where the last chapter stopped; a scene the reader has already read is told again; a jump without a word about it
- a word or sentence that means nothing, is a wrong word, or breaks off; a leftover note
Only problems a normal reader would notice and mind. Not taste, not style, and not a mystery the story leaves open on purpose (see the plans).
${dismissed}
${ISSUE_SHAPE(lang)}
- "type": "self", "physical", "talk", "motive", "handoff" or "language".

First write "suspects": one short line for each thing that looks wrong ("passage | what it clashes with | real or not"). At most 15 lines, each a different thing, never the same one twice, and nothing that is simply fine. Only the real ones go in "issues", at most 10, the worst first.
Reply with JSON: {"suspects":["..."],"issues":[{"type":"...","quote":"...","problem":"...","proof":"...","source":"...","fix":"..."}]}`;
}

/** Third audit, one job only: who has been told what. The other two have too long a list to follow every line of talk. */
export function talkPrompt(lang: string, dismissed: string): string {
	return `TASK: you follow one thing only in the CHAPTER TO CHECK: what each person has been TOLD or has seen so far. Go through the talk line by line. Pick out every line in which somebody takes something for granted: "you said...", "he says...", a question that already contains a name, a date, an event or an object, an answer to something nobody asked, a repeat of what another person did or told, a report of something that happened while they were somewhere else.
For each one look up where, before that line, this person was told it or saw it: earlier in this chapter, in an earlier chapter, or in the bible as something they have long known. Compare the details too: if they were told the pack was carried up and the coat down, they can't ask about the coat being carried up. And picture where the speaker was: somebody locked in, asleep, away or in the dark can't say what happened outside, who stood where or what someone looked like.
It is a mistake only when the page gives them no way to know it, or when it differs from what they were told and nobody notices. It is fine when they can work it out, when it is common knowledge where they live, when the text says that it was told in between, or when they are guessing, lying or mistaken on purpose.
${dismissed}
${ISSUE_SHAPE(lang)}
- "type": always "talk".
- "fix" for a line that takes too much for granted: let the person ask openly, or let the missing piece be said just before. Keep it short, in their voice, and make sure the answer that follows still fits.

First write "suspects": one short line for each such line of talk ("who: the line | what it takes for granted | where they learned it, in the exact words, or NOWHERE"), at most 25. Only the ones that are NOWHERE or different go in "issues", at most 6.
Reply with JSON: {"suspects":["..."],"issues":[{"type":"talk","quote":"...","problem":"...","proof":"...","source":"...","fix":"..."}]}`;
}

/** Fourth audit, one job only: the state of every object. The reader only collects; whether two states fit is a second, small question it gets wrong when it has to do both. */
export function objectsPrompt(): string {
	return `TASK: you are the props master. List the objects of the CHAPTER TO CHECK that were already handled or talked about in EARLIER chapters (letters, pages, photographs, keys, tools, clothes, vehicles, furniture, anything somebody handles), at most 10, the ones that matter most to the story first. Don't judge, only collect, exactly:
- "before": everything that was done to it before this chapter and the state it was left in: in one piece or in how many, broken or working, open or sealed, lit or out, burned, lost, given away, its material and colour, who has it, where it lies. Count what the narrator shows, and just as much what people SAY was done to it, also long ago ("he tore it in two", "I burned the letter"). Name the chapter of each act.
- "proof": the one sentence of an earlier chapter that says most about its state, copied EXACTLY.
- "here": the sentences of this chapter that show its state, copied EXACTLY, the first one first, at most 3.
- "between": what this chapter shows or says to explain a change ("she had glued it", "he fetched it from the car"), or "".

Reply with JSON: {"objects":[{"object":"...","before":"...","proof":"...","here":["..."],"between":"..."}]}`;
}

export function judgeObjectsPrompt(lang: string, list: string): string {
	return `Below is a props list for one chapter of a novel: for each object, its state BEFORE the chapter and the sentences that show it HERE. For each one, picture the object as it was and as it is here: can it be the same thing without anybody having changed it on the page? Words that sound alike can hide a mistake: a page torn into four pieces is not a page folded in four; a coat that was burned can't hang on a peg; a broken watch can't tick.
A mistake: it was in pieces, burned, lost, used up, sealed, broken, somewhere out of reach, or of another colour or material, and here it isn't, and nothing under BETWEEN explains it. (Or the other way round.)
Not a mistake: somebody could easily have moved it, opened or closed it, washed it, lit it or put it out between scenes; the list just doesn't say; a detail is new; something isn't mentioned here; you wonder how it got from one place to another. Leave those out without going into them. Decide quickly: most lists have no mistake at all.

${list}

Reply with JSON, only the mistakes, an empty list if there are none: {"mistakes":[{"n":1,"quote":"the sentence under HERE that can't be right, copied EXACTLY","problem":"in ${lang}, one or two sentences","fix":"a replacement for exactly that sentence, in its language and voice, that respects the state before"}]}`;
}

/** Collected first, judged after, like the objects: what people here remember or say about scenes the reader has read. */
export function recallPrompt(): string {
	return `TASK: you are the script supervisor. In the CHAPTER TO CHECK, people and the narrator look back at things that happened in EARLIER chapters or earlier in this same chapter ("she rang me last night", "you said so in the kitchen", "that's the third time", "I was nine when he left", "the man she had met on the stairs"). List them, at most 12, the most exact ones first (who did it, to whom, where, on which day, how often, how old somebody was). Don't judge, only collect, exactly:
- "object": the thing remembered, in a few words.
- "before": how that scene really went where it was told: WHO did it (who rang whom, who asked, who found it, who gave it to whom), WHERE they stood, WHEN, what was said. Look it up, don't guess. For something from before the story: what the bible, the ages and the timeline say.
- "proof": the one sentence that shows it, copied EXACTLY from there.
- "here": the sentence of this chapter that looks back at it, copied EXACTLY.
- "between": why the two may differ (somebody lies, wasn't there, there were two such scenes), or "".
Leave out what is only alluded to without any detail, what somebody plans, offers, warns or guesses, the wording of what was said, and amounts and measures.

Reply with JSON: {"objects":[{"object":"...","before":"...","proof":"...","here":["..."],"between":"..."}]}`;
}

export function judgeRecallPrompt(lang: string, list: string): string {
	return `Below is a list from one chapter of a novel: for each thing somebody looks back at, how the scene really went (BEFORE) and the sentence that remembers it (HERE), with the lines AROUND it. First make sure from AROUND what HERE is really about: which moment "then" or "that" means (the event, or a photograph or letter they are looking at?), who speaks, whom "he" and "you" mean. Then compare only: who did it, to whom, where, on which day, how often, how old somebody was.
A mistake: HERE turns it around or moves it: she rang him, but he says he rang her; it was said on the stairs, but here it was said in the garden; he was nine at that event, but here he was fifteen at the same event; it happened twice, but here it's the first time.
Not a mistake: HERE is about another moment than BEFORE; HERE is vaguer, shorter or tells only a part; people round numbers or speak loosely; somebody lies, teases, sums up in their own words or can't know better; there may have been another talk or scene that BEFORE doesn't mention; a word is different but means the same; BETWEEN explains it. Leave those out without going into them. Decide quickly: most lists have no mistake at all.

${list}

Only what a reader who remembers the scene would certainly call wrong. Reply with JSON, only the mistakes, an empty list if there are none: {"mistakes":[{"n":1,"quote":"the sentence under HERE that can't be right, copied EXACTLY","problem":"in ${lang}, one or two sentences","fix":"a replacement for exactly that sentence, in its language and voice, that agrees with how it went"}]}`;
}

export function repairPrompt(lang: string): string {
	return `TASK: two readers reported PROBLEMS in the chapter below. For each one, first judge it yourself against the material: is it real? Then
- if it is real, fix it with the smallest edits that solve it completely: also every other place in the chapter that depends on it. When a fact changes (who carried what, a day, a number, a name), look for every other line that mentions it, above all questions and answers in the talk, and change those too. In talk, keep the turns: after your edit every line must still belong to the person who says it. The new sentences must sound like the ones around them and must not create a new contradiction: check each against the earlier chapters and the bible.
- if it is not a real problem, or the cure would be worse, leave the text alone and put its number in "dismissed".
- a missing plan event: write it in where it belongs, as part of the scene (a few sentences to a few paragraphs), and adjust what follows.
Every problem gets an edit or a dismissal. Each edit: "n" the number of the problem, "quote" copied EXACTLY from the chapter (unique, as short as possible), "replacement" the complete new text for exactly that quote ("" to cut). To insert, quote the sentence before and repeat it with the addition. Quotes don't overlap.

Reply with JSON: {"edits":[{"n":1,"quote":"...","replacement":"..."}],"dismissed":[{"n":2,"why":"in ${lang}, one short sentence"}]}`;
}

export function recordPrompt(lang: string): string {
	return `TASK: the chapter below is final. Record what it says, for the bible and the next chapter. Only what it actually says.
- "summary": 3 to 6 sentences: events, who was there, what changed, what people learned or decided, with concrete details.
- "endState": 2 to 4 sentences: where every important person is at the end, day, time and weather, who knows what, injuries, who holds which important object.
- "threads": what is open after this chapter (unanswered questions, promises, secrets, planted objects), at most 12 short lines: take the OPEN SETUPS given, drop the ones that are settled, add the new ones.
- "facts": up to 8 NEW lasting facts that the bible doesn't have and later chapters must respect (an injury, a layout, a date, where an object is now, a secret learned). Each: "subject" (the exact name in the bible if it is there), "kind" ("character", "place", "world" or "timeline"), "fact" (one short sentence). No moods, no passing gestures, nothing that is only true for a moment.
- "conflicts": what contradicts the bible, one sentence each in ${lang}. Never repeat such a thing under "facts".
Everything in the book's language except "conflicts".

Reply with JSON: {"summary":"...","endState":"...","threads":["..."],"facts":[{"subject":"...","kind":"character","fact":"..."}],"conflicts":["..."]}`;
}

/** The read of the whole book, after the last chapter (and in the book review). */
/** The whole book is read once with each of these in mind: three quick readers find more than one slow one. */
export const BOOK_LENSES = [
	"OBJECTS. List every object that matters to the story (letters, pages, keys, tools, gifts, clothes, vehicles). In \"suspects\" write one line per object with its state in every chapter where it appears: \"object | ch. 1: whole, in the drawer | ch. 3: torn into pieces, in his pocket | ch. 4: whole again | real\". Whole or in pieces, open or sealed, working or broken, who has it, where it lies: a change nobody made is a mistake.",
	"PLACES AND PEOPLE. Take each place: rooms, doors, what stands where, distances. Then each person: looks, age, job, family, how they are addressed, what they know and who told them, where they are.",
	"TIME AND NUMBERS. Write down for each scene its day, date, hour and weather, and everything counted (days, years, ages, money, amounts, how many people). Do the sums and compare them across the chapters.",
	"THE STORY. What is promised, asked, threatened, planned or hidden, and what becomes of it; what is told or discovered twice; decisions without a reason; how each chapter picks up the end of the one before; the same image, joke, gesture or closing line used again.",
];

/** Reported problems are checked against the whole book before anything is changed. */
export function confirmBookPrompt(list: string): string {
	return `TASK: quick readers of this book reported the PROBLEMS below, each with the changes they would make. They are often wrong. For each one, find the passages in the book, read them, do the sums, and decide.
- "real" is true only if a careful reader would notice the mistake, and the book itself nowhere explains it. Excuses you have to make up don't count, but explanations the book gives do. When your check shows that the passage is right as it stands, "real" is false.
- "fits" is true only if the changes settle the problem without breaking anything else in the book: after them every other passage about the same thing still agrees, and the sentence reads well. If the problem is real but the changes are wrong, "fits" is false.

PROBLEMS:
${list}

Reply with JSON, one entry per problem: {"verdicts":[{"n":1,"check":"one short sentence: what the book says, and whether the passage is wrong","real":true,"fits":true}]}`;
}

export function wholeBookPrompt(lang: string, handled: string, lens: string): string {
	return `TASK: you have the whole book in front of you. Read it from the first line to the last as its final proofreader, and find the mistakes that only show when one reads it in one go:
- two chapters that contradict each other: a fact, a place, an object, a date or number, what somebody knew or said, how something happened
- something discovered, told or explained twice as if it were new; the same scene, joke, image or closing line in two chapters
- a question the book raises and forgets, or an answer that doesn't fit the clues
- somebody or something that disappears without a word, or turns up without explanation
- the end of one chapter and the start of the next don't fit
- a sentence that makes no sense, a wrong name, a wrong word
Another reader looks after the rest; you look above all at ${lens}
Only real mistakes that a careful reader would notice, no taste. Check each one again before you report it. An empty list is a good answer.
${handled}
For each problem:
- "problem": in ${lang}: what clashes, naming both chapters.
- "proof": copied EXACTLY from the book: the passage that shows how it should be.
- "edits": the smallest set of changes that settles it, in the chapter where it's easiest, in the book's voice: each {"chapter": the chapter's name exactly as given, "quote": copied EXACTLY from that chapter (unique, short), "replacement": the complete new text for exactly that quote, "" to cut}. Quotes don't overlap. Leave "edits" empty only if the author must decide.

First write "suspects": one short line for each thing that looks wrong ("passage | what it clashes with | real or not"). At most 25 lines, each a different thing, and nothing that is simply fine. Only the real ones go in "issues", the worst first.
Reply with JSON: {"suspects":["..."],"issues":[{"problem":"...","proof":"...","edits":[{"chapter":"...","quote":"...","replacement":"..."}]}]}`;
}
