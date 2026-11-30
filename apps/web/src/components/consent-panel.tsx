// Consent panel (decision D1): shown before pasted code is sent. Cancel sends nothing.
// A labelled dialog (not modal); its heading takes focus when it opens.
import { useEffect, useRef, useState } from "react";
import { FOCUS_RING } from "../lib/utils.js";
import { Button } from "./ui/button.js";
import { Card } from "./ui/card.js";

interface ConsentPanelProps {
  kb: number;
  onYes: (dontAskAgain: boolean) => void;
  onCancel: () => void;
}

export function ConsentPanel({ kb, onYes, onCancel }: ConsentPanelProps) {
  const [dontAsk, setDontAsk] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Focus the heading when the panel opens; the browser scrolls it into view and screen readers read the title.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <Card role="dialog" aria-labelledby="consent-title" className="border-accent">
      <h2 ref={headingRef} id="consent-title" tabIndex={-1} className="text-lg font-semibold outline-none">
        Send your code?
      </h2>
      <p className="mt-2">
        Your code ({kb} KB) will be sent to the Seance API, which builds the structure map and passes the code to an AI provider (Gemini, NVIDIA or OpenRouter) for questions. Your written answers are sent for grading too.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" className={`size-4 accent-accent ${FOCUS_RING}`} checked={dontAsk} onChange={(event) => setDontAsk(event.target.checked)} />
        Don't ask again on this device
      </label>
      <div className="mt-4 flex gap-2">
        <Button onClick={() => onYes(dontAsk)}>Yes, send</Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
