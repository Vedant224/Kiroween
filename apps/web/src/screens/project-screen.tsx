// Project screen: the demo PROJECT.md as plain text, and a note on how a real project gets one.
import { Card } from "../components/ui/card.js";
import { DEMO_PROJECT_MD } from "../demo/demo-files.js";
import { displayText } from "../lib/display.js";

export function ProjectScreen() {
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">Project</h1>
      <p className="text-muted">In a real project, `seance init` writes this file and `seance sync` updates it after every change, so any AI agent can read the state of the project first.</p>
      <Card>
        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-sm">{displayText(DEMO_PROJECT_MD)}</pre>
      </Card>
    </div>
  );
}
