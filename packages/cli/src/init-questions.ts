// The questions of `seance init`: which answer each checklist item gets with `--yes`, and how a person is asked.
// Everything goes through a Prompter, so tests script the answers and nothing here needs a terminal.
import { CHECKLIST, cleanAnswerText, evaluateChecklist } from "@seance/core";
import type { Answer, ChecklistId, ChecklistItem, Detected, GateMode, InitAnswers } from "@seance/core";
import type { Choice, Prompter } from "./prompter.js";

/** Everything that can answer a question before the user does. */
export interface KnownAnswers {
  flags: InitAnswers; // from command line flags
  stored: InitAnswers; // from .seance/config.json
  detected: Detected; // from package.json and the root file names
  prompter: Prompter;
}

const GATE_CHOICES: Choice<GateMode>[] = [
  { value: "strict", name: "strict", description: "block the next task until the last quiz is passed (recommended)" },
  { value: "soft", name: "soft", description: "show a warning when the quiz is failed, but let you continue" },
  { value: "off", name: "off", description: "no gate" },
];

// Values of menu entries that are not answers.
const ASK_SUGGESTIONS = "__suggest__";
const ASK_OTHER = "__other__";
const DECIDE_LATER = "__later__";

const undecided = (): Answer => ({ value: "", source: "undecided" });

/** Stores an answer; an item that was left empty (undefined) is not stored. */
function setAnswer(answers: InitAnswers, id: ChecklistId, answer: Answer | undefined): void {
  if (answer !== undefined) answers[id] = answer;
}

/** A stored answer counts only when it is not `undecided`. */
function answeredOnly(answer: Answer | undefined): Answer | undefined {
  return answer === undefined || answer.source === "undecided" ? undefined : answer;
}

/** The value `detectProject` found for a checklist item, if any. */
function detectedValue(detected: Detected, id: ChecklistId): string | undefined {
  switch (id) {
    case "projectName":
      return detected.projectName;
    case "description":
      return detected.description;
    case "language":
      return detected.language;
    case "framework":
      return detected.framework;
    case "packageManager":
      return detected.packageManager;
    case "testRunner":
      return detected.testRunner;
    default:
      return undefined;
  }
}

/** The value offered as the default: stored answer, else detected (if allowed), else the item's fixed default. */
function defaultAnswer(item: ChecklistItem, known: KnownAnswers, useDetected = true): Answer | undefined {
  const stored = answeredOnly(known.stored[item.id]);
  if (stored !== undefined) return stored;
  const found = useDetected ? detectedValue(known.detected, item.id) : undefined;
  if (found !== undefined && found !== "") return { value: found, source: "detected" };
  if (item.default !== undefined) return { value: item.default, source: "default" };
  return undefined;
}

/**
 * `--yes`: per item the flag, else the stored answer, else the detected value, else the default, else nothing (1.3).
 * The detected description is never used (open question 46): it stays undecided unless `--description` is given.
 */
export function answersWithoutQuestions(known: KnownAnswers): InitAnswers {
  const answers: InitAnswers = {};
  for (const item of CHECKLIST) {
    setAnswer(answers, item.id, known.flags[item.id] ?? defaultAnswer(item, known, item.id !== "description"));
  }
  return answers;
}

/** Items nobody answered: a required one is recorded as undecided (so the generated files list it), an optional one is left out. */
export function withUndecided(answers: InitAnswers): InitAnswers {
  const complete: InitAnswers = {};
  for (const item of CHECKLIST) setAnswer(complete, item.id, answers[item.id] ?? (item.required ? undecided() : undefined));
  return complete;
}

/** Asks every item (a flag answers its own item), then the gate mode, then the missing required items once more (2.5). */
export async function askEverything(
  known: KnownAnswers,
  gateFlag: GateMode | undefined,
  gateDefault: GateMode,
  out: (line: string) => void,
): Promise<{ answers: InitAnswers; gateMode: GateMode }> {
  const answers: InitAnswers = {};
  for (const item of CHECKLIST) setAnswer(answers, item.id, known.flags[item.id] ?? (await askItem(item, known)));
  const gateMode = gateFlag ?? (await known.prompter.select({ id: "gate", message: "Learning gate mode?", choices: GATE_CHOICES, default: gateDefault }));
  const first = evaluateChecklist(answers);
  if (!first.complete) {
    out(`Checklist ${first.percent}%: missing ${first.missingRequired.join(", ")}`);
    for (const id of first.missingRequired) {
      const item = CHECKLIST.find((candidate) => candidate.id === id);
      if (item !== undefined) setAnswer(answers, id, await askItem(item, known));
    }
  }
  return { answers, gateMode };
}

/** Keeps the source of the default when the user accepts it unchanged, so a re-run does not change the config. */
function answerFor(fallback: Answer | undefined, value: string): Answer {
  return { value, source: fallback !== undefined && fallback.value === value ? fallback.source : "user" };
}

/** Asks one checklist item. Returns undefined for an optional item the user left empty. */
function askItem(item: ChecklistItem, known: KnownAnswers): Promise<Answer | undefined> {
  return item.kind === "text" ? askText(item, known) : askChoice(item, known);
}

/** The hint after a text question: how to ask for suggestions or decide later. */
function textHint(item: ChecklistItem): string {
  if (item.suggestions !== undefined) return " (type ? if you don't know)";
  return item.decideLater ? " (type ? to decide later)" : "";
}

/** A text question. `?` opens the suggestions or means "decide later", when the item offers it. */
async function askText(item: ChecklistItem, known: KnownAnswers): Promise<Answer | undefined> {
  const fallback = defaultAnswer(item, known);
  const raw = await known.prompter.text({ id: item.id, message: item.question + textHint(item), default: fallback?.value, maxLength: item.maxLength });
  if ((item.suggestions !== undefined || item.decideLater) && raw.trim() === "?") {
    return item.suggestions !== undefined ? askSuggestions(item, known) : undecided();
  }
  const value = cleanAnswerText(raw, item.maxLength);
  if (value === "") return item.required ? undecided() : undefined;
  return answerFor(fallback, value);
}

/** The menu of a choice question: its values, then "Other" and "I don't know" when the item offers them. */
function choiceMenu(item: ChecklistItem): Choice<string>[] {
  const choices: Choice<string>[] = (item.choices ?? []).map((value) => ({ value, name: value }));
  if (item.allowOther === true) choices.push({ value: ASK_OTHER, name: "Other (type your own)" });
  if (item.suggestions !== undefined) choices.push({ value: ASK_SUGGESTIONS, name: "I don't know, suggest options" });
  return choices;
}

/** A choice question (a menu). "Other" opens a second text prompt; "I don't know" opens the suggestions. */
async function askChoice(item: ChecklistItem, known: KnownAnswers): Promise<Answer> {
  const fallback = defaultAnswer(item, known);
  const inMenu = fallback !== undefined && (item.choices ?? []).includes(fallback.value);
  // Which menu entry is pre-selected: the default itself, "Other" when the default is a free-text value, else none.
  let menuDefault: string | undefined;
  if (inMenu) menuDefault = fallback.value;
  else if (item.allowOther === true && fallback !== undefined) menuDefault = ASK_OTHER;
  const picked = await known.prompter.select({ id: item.id, message: item.question, choices: choiceMenu(item), default: menuDefault });
  if (picked === ASK_SUGGESTIONS) return askSuggestions(item, known);
  if (picked !== ASK_OTHER) return answerFor(fallback, picked);
  const raw = await known.prompter.text({
    id: `${item.id}-other`,
    message: `${item.question} (your own)`,
    default: fallback !== undefined && !inMenu ? fallback.value : undefined,
    maxLength: item.maxLength,
  });
  const value = cleanAnswerText(raw, item.maxLength);
  return value === "" ? undecided() : answerFor(fallback, value);
}

/** The "I don't know" screen: the item's suggestions with their reasons, then "Decide later". */
async function askSuggestions(item: ChecklistItem, known: KnownAnswers): Promise<Answer> {
  const suggestions = item.suggestions ?? [];
  const choices: Choice<string>[] = suggestions.map((suggestion, index) => ({
    value: String(index),
    name: index === 0 ? `${suggestion.label} (recommended)` : suggestion.label,
    description: suggestion.reason,
  }));
  choices.push({ value: DECIDE_LATER, name: "Decide later" });
  const picked = await known.prompter.select({ id: `${item.id}-suggestions`, message: `${item.question} Suggestions:`, choices });
  const chosen = picked === DECIDE_LATER ? undefined : suggestions[Number(picked)];
  return chosen === undefined ? undecided() : { value: chosen.value, source: "suggested" };
}
