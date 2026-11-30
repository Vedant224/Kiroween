// "Grounded in" box: shows which file, and where possible which function, class or method, a question is about.
// Everything shown comes from the quiz item or the map, so it all goes through displayText.
import type { QuizItem, StructureMap } from "@seance/core";
import { displayText } from "../lib/display.js";
import { questionTarget, targetDetails } from "../lib/question-target.js";

interface GroundedInProps {
  item: QuizItem;
  /** The structure map of the run. The review screen has none, so it shows the source path only. */
  map?: StructureMap | undefined;
}

export function GroundedIn({ item, map }: GroundedInProps) {
  const target = map === undefined ? undefined : questionTarget(item, map);
  const details = target === undefined || map === undefined ? [] : targetDetails(target, map);
  const path = target?.path ?? item.source?.path;
  return (
    <div className="rounded-md border border-border bg-background p-3 text-sm">
      <p className="font-semibold text-muted">Grounded in</p>
      <p className="font-mono">{path === undefined ? "no source file" : displayText(path, 200)}</p>
      {details.map((line) => (
        <p key={line} className="font-mono text-muted">
          {displayText(line, 300)}
        </p>
      ))}
    </div>
  );
}
