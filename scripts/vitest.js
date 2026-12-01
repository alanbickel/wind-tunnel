// Runs Vitest from a working directory whose drive letter is upper-case.
// On Windows, a lowercase one (`c:\...`, which VS Code often starts in) makes
// Vitest load its modules twice under two spellings of the path, and every
// test file fails. See docs/contributing/testing.md.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const upperCaseDrive = (path) =>
  path.replace(/^[a-z]:/, (drive) => drive.toUpperCase());

const vitestBin = upperCaseDrive(
  join(
    dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
    "vitest.mjs",
  ),
);
const result = spawnSync(
  process.execPath,
  [vitestBin, ...process.argv.slice(2)],
  {
    cwd: upperCaseDrive(process.cwd()),
    stdio: "inherit",
  },
);
process.exit(result.status ?? 1);
