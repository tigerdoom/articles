import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";

/**
 * Atomic-write helper shared by every file-based store in this codebase
 * (store.ts, llm/usageTracker.ts). A plain fs.writeFileSync leaves a
 * window where a crash, a killed process, or a second writer touching the
 * same file mid-save can leave a half-written file behind -- exactly the
 * shape of corruption JSON.parse() can't recover from downstream. This
 * codebase has more than one process capable of writing the same file at
 * once (the CLI, the `blg ui` dashboard, potentially multiple browser
 * tabs), so this isn't theoretical.
 *
 * Writing to a temp file in the same directory and renaming it into place
 * sidesteps the problem: rename is atomic on a given filesystem, so a
 * reader only ever sees the complete old file or the complete new file,
 * never a partial one.
 */
export function writeFileAtomic(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  fs.writeFileSync(tmpPath, content, "utf-8");
  fs.renameSync(tmpPath, filePath);
}
