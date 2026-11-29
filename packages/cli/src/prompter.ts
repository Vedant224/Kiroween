// The only place that talks to @inquirer/prompts. `runInit` asks its questions through the `Prompter` interface,
// so tests pass a scripted prompter and never need a terminal.
import { input, select } from "@inquirer/prompts";

export interface Choice<T extends string> {
  value: T;
  name: string;
  description?: string;
}

export interface Prompter {
  text(q: { id: string; message: string; default?: string; maxLength: number }): Promise<string>;
  select<T extends string>(q: { id: string; message: string; choices: Choice<T>[]; default?: T }): Promise<T>;
}

/** Thrown by a prompter when the user cancels (Ctrl+C). `runInit` turns it into exit code 130. */
export class PromptCancelled extends Error {
  constructor() {
    super("prompt cancelled");
    this.name = "PromptCancelled";
  }
}

/**
 * Inquirer rejects with an error named `ExitPromptError` on Ctrl+C. Its classes are not exported by
 * `@inquirer/prompts`, so we match the name (requirements open question 23). Anything else is passed on.
 */
export function mapPromptError(error: unknown): unknown {
  return error instanceof Error && error.name === "ExitPromptError" ? new PromptCancelled() : error;
}

export function createInquirerPrompter(): Prompter {
  return {
    async text(q) {
      try {
        return await input({
          message: q.message,
          default: q.default,
          validate: (value) => Array.from(value).length <= q.maxLength || `Please use at most ${q.maxLength} characters.`,
        });
      } catch (error) {
        throw mapPromptError(error);
      }
    },
    async select(q) {
      try {
        return await select({ message: q.message, choices: q.choices, default: q.default });
      } catch (error) {
        throw mapPromptError(error);
      }
    },
  };
}
