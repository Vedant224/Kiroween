// One file of the structure map: its imports, exports, functions and classes as plain text.
// Every file and entry row gets a DOM id from entryAnchorId (a hash), never from the raw name.
import type { ReactNode } from "react";
import type { FileEntry } from "@seance/core";
import { displayText, plural } from "../lib/display.js";
import { entryAnchorId } from "../lib/question-target.js";
import { Badge } from "./ui/badge.js";
import { Card, CardTitle } from "./ui/card.js";

const text = (value: string): string => displayText(value, 200);

function Section({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  if (empty) return null;
  return (
    <div className="mt-3">
      <h4 className="text-sm font-semibold text-muted">{title}</h4>
      <ul className="mt-1 grid gap-1 font-mono text-sm">{children}</ul>
    </div>
  );
}

export function FileCard({ file }: { file: FileEntry }) {
  const exportNames = [...file.exports.map((entry) => entry.name), ...file.commonjsExports];
  return (
    <Card id={entryAnchorId(file.path)}>
      <CardTitle className="font-mono">{text(file.path)}</CardTitle>
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
        <Badge>{file.language}</Badge>
        {plural(file.lines, "line", "lines")}
        {file.errors.length > 0 ? `, ${plural(file.errors.length, "parse error", "parse errors")}` : ""}
      </p>
      {file.parsed ? null : (
        <p role="alert" className="mt-2 text-danger">
          Could not parse this file ({plural(file.errors.length, "error", "errors")}){file.errors[0] === undefined ? "" : `: line ${file.errors[0].line}, ${text(file.errors[0].message)}`}
        </p>
      )}
      <Section title="Imports" empty={file.imports.length === 0}>
        {file.imports.map((entry, index) => (
          <li key={index}>
            {text(entry.source)}
            {entry.names.length > 0 ? `: ${entry.names.map(text).join(", ")}` : ""}
          </li>
        ))}
      </Section>
      <Section title="Exports" empty={exportNames.length === 0}>
        {exportNames.map((name, index) => (
          <li key={index}>{text(name)}</li>
        ))}
      </Section>
      <Section title="Functions" empty={file.functions.length === 0}>
        {file.functions.map((fn, index) => (
          <li key={index} id={entryAnchorId(file.path, `function:${fn.name}`)}>
            {text(fn.name)} ({plural(fn.params, "parameter", "parameters")}
            {fn.async ? ", async" : ""}
            {fn.exported ? ", exported" : ""}, line {fn.line}){fn.calls.length > 0 ? ` calls ${fn.calls.slice(0, 8).map(text).join(", ")}` : ""}
          </li>
        ))}
      </Section>
      <Section title="Classes" empty={file.classes.length === 0}>
        {file.classes.map((cls, index) => (
          <li key={index} id={entryAnchorId(file.path, `class:${cls.name}`)}>
            {text(cls.name)} (line {cls.line})
            <ul className="ml-4 grid gap-1">
              {cls.methods.map((method, methodIndex) => (
                <li key={methodIndex} id={entryAnchorId(file.path, `method:${cls.name}.${method.name}`)}>
                  {text(method.name)} ({plural(method.params, "parameter", "parameters")}
                  {method.async ? ", async" : ""}, line {method.line})
                </li>
              ))}
            </ul>
          </li>
        ))}
      </Section>
    </Card>
  );
}
