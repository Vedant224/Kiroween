// The demo project: the four fixture files of the core tests and a hand-written PROJECT.md, bundled as text.
// Line endings are made LF so the demo (and the request size) is the same on every operating system.
import projectMd from "./PROJECT.md?raw";
import indexSource from "../../../../packages/core/fixtures/project/src/index.ts?raw";
import loggerSource from "../../../../packages/core/fixtures/project/src/logger.ts?raw";
import mathSource from "../../../../packages/core/fixtures/project/src/math.ts?raw";
import userServiceSource from "../../../../packages/core/fixtures/project/src/user-service.ts?raw";
import type { SourceFile } from "@seance/core";

const lf = (text: string): string => text.replace(/\r\n/g, "\n");

export const DEMO_FILES: SourceFile[] = [
  { path: "src/index.ts", content: lf(indexSource) },
  { path: "src/logger.ts", content: lf(loggerSource) },
  { path: "src/math.ts", content: lf(mathSource) },
  { path: "src/user-service.ts", content: lf(userServiceSource) },
];

export const DEMO_PROJECT_MD: string = lf(projectMd);
