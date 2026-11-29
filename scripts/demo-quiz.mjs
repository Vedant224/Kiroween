// Demo: builds a quiz for the fixture project through the AI chain (every model of Gemini -> NVIDIA -> OpenRouter -> structural).
// Run with `npm run demo:quiz`. With no keys in .env it prints `servedBy: structural`. Never prints keys or prompts.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildStructureMap } from "../packages/core/dist/index.js";
import { generateQuiz, gradeExplanation, readChainConfig } from "../packages/ai/dist/index.js";

// Read the fixture project (the libraries never read files themselves).
const root = fileURLToPath(new URL("../packages/core/fixtures/project/src/", import.meta.url));
const files = readdirSync(root)
  .filter((name) => name.endsWith(".ts"))
  .map((name) => ({ path: `src/${name}`, content: readFileSync(root + name, "utf8") }));
const map = buildStructureMap(files);

// The only place that reads process.env. `node --env-file-if-exists=.env` has already loaded .env, if there is one.
const config = readChainConfig(process.env);
const quiz = await generateQuiz({ map, files }, { config });

console.log(`servedBy: ${quiz.servedBy}${quiz.model === undefined ? "" : ` (${quiz.model})`}`);
console.log(`unconfigured: ${quiz.unconfigured.length > 0 ? quiz.unconfigured.join(", ") : "(none)"}`);
console.log("attempts:");
if (quiz.attempts.length === 0) console.log("  (none)");
for (const a of quiz.attempts) {
  console.log(`  ${a.provider} (${a.model}): ${a.outcome} in ${a.ms} ms${a.status === undefined ? "" : ` (HTTP ${a.status})`}`);
}
if (quiz.attempts.some((a) => a.outcome === "timeout" || a.outcome === "empty")) {
  console.log("Hint: reasoning models can be slow or use all their tokens thinking. Put a fast non-reasoning model first in <NAME>_MODEL.");
}

console.log(`\nQUESTIONS (${quiz.questions.length})`);
for (const [i, q] of quiz.questions.entries()) {
  console.log(`\n${i + 1}. [${q.kind}, ${q.concept}, ${q.origin}] ${q.prompt}`);
  if (q.kind === "explain") {
    console.log(`   (written answer; key points: ${q.rubric?.keyPoints.join("; ") ?? "none"})`);
    continue;
  }
  for (const [j, choice] of q.choices.entries()) {
    const letter = String.fromCharCode(65 + j);
    console.log(`   ${letter}) ${choice}${j === q.answerIndex ? "   <- correct" : ""}`);
  }
}

// If the quiz has an explain question, grade a sample answer made from its first two key points.
const explain = quiz.questions.find((q) => q.kind === "explain" && q.rubric);
if (explain) {
  const sample = explain.rubric.keyPoints.slice(0, 2).join(". ");
  const grade = await gradeExplanation(explain, sample, { config });
  console.log(`\nGRADE of the sample answer "${sample}"`);
  console.log(`score: ${grade.score}, servedBy: ${grade.servedBy}${grade.model === undefined ? "" : ` (${grade.model})`}, rough: ${grade.rough}`);
  console.log(`feedback: ${grade.feedback}`);
}
