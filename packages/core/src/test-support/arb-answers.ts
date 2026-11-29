// fast-check generator for `InitAnswers`: each item is missing, undecided, or answered with a valid value.
// Also `arbSettings`. Test-only helper, shared by the checklist, template and plan tests.
import fc from "fast-check";
import {
  CHECKLIST,
  cleanAnswerText,
  type Answer,
  type AnswerSource,
  type ChecklistItem,
  type InitAnswers,
} from "../init-checklist.js";
import type { GateMode } from "../gate.js";
import type { InitSettings, Target } from "../seance-config.js";

const ANSWERED_SOURCES: AnswerSource[] = ["user", "suggested", "detected", "default"];

/** A valid, non-empty value for one item (text is generated up to twice the limit, then cleaned like the CLI does). */
function arbValue(item: ChecklistItem): fc.Arbitrary<string> {
  const arbText = fc.string({ maxLength: item.maxLength * 2 }).map((text) => cleanAnswerText(text, item.maxLength) || "x");
  if (item.kind === "text") return arbText;
  const arbChoice = fc.constantFrom(...(item.choices ?? ["x"]));
  return item.allowOther === true ? fc.oneof(arbChoice, arbText) : arbChoice;
}

function arbAnswer(item: ChecklistItem): fc.Arbitrary<Answer | undefined> {
  const answered = fc.record({ value: arbValue(item), source: fc.constantFrom(...ANSWERED_SOURCES) });
  const undecided = fc.constant<Answer>({ value: "", source: "undecided" });
  return fc.oneof(fc.constant(undefined), undecided, answered);
}

/** Random settings: a non-empty set of targets in a fixed order, any gate mode, a test version. */
export const arbSettings: fc.Arbitrary<InitSettings> = fc.record({
  targets: fc.constantFrom<Target[]>(["kiro", "agents-md"], ["kiro"], ["agents-md"]),
  gateMode: fc.constantFrom<GateMode>("off", "soft", "strict"),
  version: fc.constant("0.0.0-test"),
});

/** Random answers for any subset of the checklist. */
export const arbAnswers: fc.Arbitrary<InitAnswers> = fc
  .tuple(...CHECKLIST.map((item) => arbAnswer(item)))
  .map((list) => {
    const answers: InitAnswers = {};
    CHECKLIST.forEach((item, index) => {
      const answer = list[index];
      if (answer !== undefined) answers[item.id] = answer;
    });
    return answers;
  });
