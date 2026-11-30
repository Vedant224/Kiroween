// Summon screen: start with the demo project or paste one JS/TS file. Pasted code asks for consent first (decision D1).
import { useRef, useState } from "react";
import type { SourceFile } from "@seance/core";
import { ConsentPanel } from "../components/consent-panel.js";
import { Button } from "../components/ui/button.js";
import { Card } from "../components/ui/card.js";
import { Input } from "../components/ui/input.js";
import { Textarea } from "../components/ui/textarea.js";
import { localDate, percent } from "../lib/display.js";
import { checkPaste } from "../lib/paste.js";
import type { LastResult } from "../lib/stored-state.js";

interface SummonScreenProps {
  busy: boolean;
  /** The message of a failed request, if any. */
  error: string | undefined;
  lastResult: LastResult | undefined;
  /** True when the user chose "Don't ask again on this device". */
  consent: boolean;
  onDemo: () => void;
  onPaste: (file: SourceFile, dontAskAgain: boolean) => void;
  onForgetConsent: () => void;
}

export function SummonScreen({ busy, error, lastResult, consent, onDemo, onPaste, onForgetConsent }: SummonScreenProps) {
  const [name, setName] = useState("snippet.ts");
  const [code, setCode] = useState("");
  const [pasteError, setPasteError] = useState<string | undefined>(undefined);
  const [waiting, setWaiting] = useState<{ file: SourceFile; kb: number } | undefined>(undefined);
  const summonRef = useRef<HTMLButtonElement>(null);

  function summonPasted() {
    const check = checkPaste(name, code);
    if (!check.ok) {
      setPasteError(check.message);
      return;
    }
    setPasteError(undefined);
    if (consent) onPaste(check.file, false);
    else setWaiting({ file: check.file, kb: check.kb });
  }

  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">Summon the spirits of your code</h1>
      <p className="text-muted">Seance builds a real structure map of your code, then asks questions grounded in it, so you can explain what the AI just wrote.</p>
      {lastResult === undefined ? null : (
        <p>
          Last seance: {percent(lastResult.score)}% on {localDate(new Date(lastResult.at))}
        </p>
      )}
      {error === undefined ? null : (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}

      <Card>
        <h2 className="text-lg font-semibold">Try the demo</h2>
        <p className="mt-1 text-sm text-muted">The demo code is sent to the Seance API and an AI provider.</p>
        <Button className="mt-3" disabled={busy} onClick={onDemo}>
          Summon the demo project
        </Button>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Or paste your own file</h2>
        <form
          className="mt-3 grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            summonPasted();
          }}
        >
          <div>
            <label htmlFor="paste-name" className="block text-sm font-semibold">
              File name
            </label>
            <Input id="paste-name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
          </div>
          <div>
            <label htmlFor="paste-code" className="block text-sm font-semibold">
              Your code
            </label>
            <Textarea id="paste-code" rows={10} value={code} onChange={(event) => setCode(event.target.value)} />
          </div>
          {pasteError === undefined ? null : (
            <p role="alert" className="text-danger">
              {pasteError}
            </p>
          )}
          <div>
            <Button ref={summonRef} type="submit" disabled={busy || code.trim() === ""}>
              {busy ? "The spirits are reading..." : "Summon"}
            </Button>
          </div>
        </form>
      </Card>

      {waiting === undefined ? null : (
        <ConsentPanel
          kb={waiting.kb}
          onYes={(dontAskAgain) => {
            const file = waiting.file;
            setWaiting(undefined);
            onPaste(file, dontAskAgain);
          }}
          onCancel={() => {
            setWaiting(undefined);
            summonRef.current?.focus();
          }}
        />
      )}

      {consent ? (
        <p className="text-sm text-muted">
          You chose not to be asked before pasted code is sent.{" "}
          <Button variant="ghost" className="px-2 py-0.5" onClick={onForgetConsent}>
            Forget my choice
          </Button>
        </p>
      ) : null}
    </div>
  );
}
