// Structure map screen: what the spirits see in the code, shown before any question.
import type { StructureMap } from "@seance/core";
import { FileCard } from "../components/file-card.js";
import { Button } from "../components/ui/button.js";
import { mapSummaryLine } from "../lib/display.js";

interface MapScreenProps {
  map: StructureMap;
  busy: boolean;
  error: string | undefined;
  onSummonQuestions: () => void;
}

export function MapScreen({ map, busy, error, onSummonQuestions }: MapScreenProps) {
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">Structure map</h1>
      <p>{mapSummaryLine(map)}</p>
      <div>
        <Button disabled={busy} onClick={onSummonQuestions}>
          Summon the questions
        </Button>
        <p aria-live="polite" className="mt-2 min-h-6 text-muted">
          {busy ? "The spirits are thinking..." : ""}
        </p>
        {error === undefined ? null : (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
      {map.files.map((file) => (
        <FileCard key={file.path} file={file} />
      ))}
    </div>
  );
}
