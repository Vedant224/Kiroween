// A zod schema with size caps for the StructureMap (Task 8). The hosted API checks the map it built with it,
// and the web app (Task 9) checks maps it reads back from responses or localStorage. Pure: no I/O.
import { z } from "zod";
import type { StructureMap } from "./structure-map.js";

/** The caps of a map that is checked with `StructureMapSchema`. */
export const MAP_SCHEMA_LIMITS = {
  maxFiles: 50,
  maxListEntries: 2_000,
  maxNameChars: 500,
  maxMessageChars: 1_000,
  maxLine: 10_000_000,
} as const;

const text = z.string().min(1).max(MAP_SCHEMA_LIMITS.maxNameChars);
const line = z.int().min(0).max(MAP_SCHEMA_LIMITS.maxLine);
const params = z.int().min(0).max(10_000);
const list = <T extends z.ZodType>(item: T) => z.array(item).max(MAP_SCHEMA_LIMITS.maxListEntries);

const languageSchema = z.enum(["javascript", "typescript", "python", "json", "markdown", "css", "html", "other"]);

const importSchema = z.object({
  source: text,
  kind: z.enum(["import", "require"]),
  defaultName: text.optional(),
  namespace: text.optional(),
  names: list(text),
  typeOnly: z.boolean(),
  line,
});

const exportSchema = z.object({
  name: text, // `export *` is recorded with the name "*"
  kind: z.enum(["named", "default", "reexport"]),
  from: text.optional(),
  line,
});

const callable = {
  name: text,
  params,
  plainParams: z.boolean(),
  async: z.boolean(),
  line,
  calls: list(text),
  calledNames: list(text),
  mentionedNames: list(text),
};

const functionSchema = z.object({ ...callable, exported: z.boolean() });
const methodSchema = z.object({ ...callable, static: z.boolean() });

const classSchema = z.object({
  name: text,
  exported: z.boolean(),
  line,
  superClass: text.optional(),
  accessors: list(text),
  methods: list(methodSchema),
});

const issueSchema = z.object({ message: z.string().max(MAP_SCHEMA_LIMITS.maxMessageChars), line });

const fileSchema = z.object({
  path: text,
  language: languageSchema,
  lines: line,
  parsed: z.boolean(),
  errors: list(issueSchema),
  imports: list(importSchema),
  exports: list(exportSchema),
  functions: list(functionSchema),
  classes: list(classSchema),
  commonjsExports: list(text),
  hasUnknownExports: z.boolean(),
});

export const StructureMapSchema = z.object({
  schemaVersion: z.literal(1),
  files: z.array(fileSchema).max(MAP_SCHEMA_LIMITS.maxFiles),
});

// Type test: a map that passes the schema is a StructureMap (this line fails to compile if the two drift apart).
const _typeTest: (map: z.infer<typeof StructureMapSchema>) => StructureMap = (map) => map;
void _typeTest;
