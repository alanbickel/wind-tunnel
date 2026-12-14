// @ts-check
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

// ---------------------------------------------------------------------------
// Layer rules (ADR-0002, ADR-0005)
//
// Imports point inward only: ui/adapters -> application -> domain.
// Each layer gets a `no-restricted-imports` config built from these helpers.
// Matching is done on the import specifier, so `../adapters/foo` and
// `../../ui` are caught no matter how deep the importing file is.
// ---------------------------------------------------------------------------

/** Matches an import that goes through a folder named after one of the layers. */
const layerPattern = (/** @type {string[]} */ layers) =>
  `(^|/)(${layers.join("|")})(/|$)`;

/** Matches the composition root, which nothing may import. */
const MAIN = {
  regex: "(^|/)main(\\.tsx?)?$",
  message: "Only the browser loads src/main.tsx.",
};

/**
 * Matches any package import except those listed. `domain` and `application`
 * may only use pure libraries approved by an ADR (ADR-0005).
 */
const packagesExcept = (
  /** @type {string[]} */ allowed,
  /** @type {string} */ message,
) => ({
  regex: `^(?!${["\\.", ...allowed.flatMap((name) => [`${name}$`, `${name}/`])].join("|")})`,
  message,
});

/** Pure libraries approved for `domain` (ADR-0005 lists the rule for adding more). */
const DOMAIN_PACKAGES = ["zod"];
/** Pure libraries approved for `application`. None yet. */
const APPLICATION_PACKAGES = /** @type {string[]} */ ([]);
/** Extra packages core test files may import. */
const TEST_PACKAGES = ["vitest"];

const domainImports = (/** @type {string[]} */ extraPackages) => ({
  patterns: [
    {
      regex: layerPattern(["application", "adapters", "ui"]),
      message: "domain/ must not import from outer layers (ADR-0002).",
    },
    MAIN,
    packagesExcept(
      [...DOMAIN_PACKAGES, ...extraPackages],
      "domain/ may only import approved pure libraries (ADR-0005).",
    ),
  ],
});

const applicationImports = (/** @type {string[]} */ extraPackages) => ({
  patterns: [
    {
      regex: layerPattern(["adapters", "ui"]),
      message: "application/ may only import from domain/ (ADR-0002).",
    },
    MAIN,
    packagesExcept(
      [...APPLICATION_PACKAGES, ...extraPackages],
      "application/ may only import approved pure libraries (ADR-0005).",
    ),
  ],
});

/**
 * Third-party UI libraries that only their wrapper folder may import, so
 * replacing one means rewriting that folder alone (ADR-0010, ADR-0011).
 */
const WRAPPED_LIBRARIES = [
  { name: "@xyflow/react", folder: "src/ui/diagram", adr: "ADR-0010" },
  { name: "recharts", folder: "src/ui/charts", adr: "ADR-0011" },
];

/** Matches imports of every wrapped library, except the one `folder` wraps (if any). */
const wrappedLibrariesOutside = (/** @type {string} */ folder = "") =>
  WRAPPED_LIBRARIES.filter((library) => library.folder !== folder).map(
    (library) => ({
      regex: `^${library.name}(/|$)`,
      message: `Only ${library.folder}/ may import ${library.name}; use its components (${library.adr}).`,
    }),
  );

const adaptersImports = {
  patterns: [
    {
      regex: layerPattern(["ui"]),
      message: "adapters/ must not import from ui/ (ADR-0002).",
    },
    MAIN,
    ...wrappedLibrariesOutside(),
  ],
};

const uiImports = (/** @type {string} */ folder = "") => ({
  patterns: [
    {
      regex: layerPattern(["adapters"]),
      message:
        "ui/ gets adapters through dependency injection, not imports (ADR-0002).",
    },
    {
      regex: layerPattern(["domain"]),
      allowTypeImports: true,
      message:
        "ui/ may import only types from domain/; use `import type` (ADR-0002).",
    },
    MAIN,
    ...wrappedLibrariesOutside(folder),
  ],
});

// `domain` and `application` must be deterministic (ADR-0002). Time and
// randomness come in through ports / RandomSource. DOM, Worker, and Node APIs
// are already rejected by tsconfig.core.json.
const DETERMINISM_SELECTORS = [
  {
    selector: "NewExpression[callee.name='Date']",
    message: "Use the Clock port instead.",
  },
  {
    selector: "CallExpression[callee.name='Date']",
    message: "Use the Clock port instead.",
  },
];

const nondeterminismBans = {
  "no-restricted-properties": [
    "error",
    {
      object: "Math",
      property: "random",
      message: "Use the RandomSource passed in instead.",
    },
    { object: "Date", property: "now", message: "Use the Clock port instead." },
  ],
};

// ---------------------------------------------------------------------------
// Collaborators come from factories (ADR-0009, coding standards rule 10)
//
// A class may create state in place, but not the objects it delegates to.
// Factory functions, `ComponentDefinition.build`, and composition roots sit
// outside class bodies, so the selector leaves them alone.
// ---------------------------------------------------------------------------

/**
 * Built-ins: platform containers, values, promises, errors, typed arrays.
 * `domain/` and `application/` still ban `new Date` (see the Clock port).
 */
const BUILT_INS = [
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Date",
  "Promise",
  "\\w*Error",
  "\\w+Array",
];
/** Our pure accumulators: they store data and delegate to nothing. */
const STATE_CLASSES = [
  "Queue",
  "LatencyHistogram",
  "Tally",
  "ComponentTally",
  "AccountTally",
  "CacheTally",
  "LimitTally",
  "WorkflowTally",
  "CauseCounts",
];
/** Classes whose job is to build other objects. */
const FACTORY_SUFFIXES = ["\\w+Factory", "\\w+Builder"];

const ALLOWED_IN_CLASSES = [
  ...BUILT_INS,
  ...STATE_CLASSES,
  ...FACTORY_SUFFIXES,
];

const FACTORY_SELECTORS = [
  {
    selector: `ClassBody NewExpression:not([callee.name=/^(${ALLOWED_IN_CLASSES.join("|")})$/])`,
    message:
      "Take this collaborator through the constructor; build it in a factory (ADR-0009). State classes go in STATE_CLASSES in eslint.config.js.",
  },
];

const TEST_FILES = "**/*.test.{ts,tsx}";
// A suite is a module of `describe` blocks that several test files call.
const SUITE_FILES = "**/*.suite.ts";

// Coding standards (docs/contributing/coding-standards.md). Errors: an
// exception needs a disable comment with the reason after `--`.
const codingStandards = {
  "max-lines-per-function": [
    "error",
    { max: 30, skipBlankLines: true, skipComments: true, IIFEs: true },
  ],
  "max-depth": ["error", 2],
  "no-nested-ternary": "error",
  "no-else-return": ["error", { allowElseIf: false }],
  "no-lonely-if": "error",
  complexity: ["error", 8],
  "max-params": ["error", 2],
  // A warning, not an error: a long file is a prompt to consider splitting it.
  "max-lines": ["warn", { max: 400, skipBlankLines: true, skipComments: true }],
  // Rule 11; tests/architecture/class-files.test.ts checks the file names.
  "max-classes-per-file": ["error", 1],
};

export default defineConfig([
  globalIgnores(["dist", "coverage"]),

  {
    files: ["**/*.{js,ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },

  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [
      reactHooks.configs.flat["recommended-latest"],
      reactRefresh.configs.vite,
    ],
    languageOptions: { globals: globals.browser },
  },

  // Layer boundaries. Later blocks replace earlier options for the same rule,
  // so test files get their own block with vitest added to the allowlist.
  {
    files: ["src/domain/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", domainImports([])],
    },
  },
  {
    files: [`src/domain/${TEST_FILES}`],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        domainImports(TEST_PACKAGES),
      ],
    },
  },
  {
    files: ["src/application/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        applicationImports([]),
      ],
    },
  },
  {
    files: [`src/application/${TEST_FILES}`],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        applicationImports(TEST_PACKAGES),
      ],
    },
  },
  {
    files: ["src/adapters/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", adaptersImports],
    },
  },
  {
    files: ["src/ui/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", uiImports()],
    },
  },
  ...WRAPPED_LIBRARIES.map((library) => ({
    files: [`${library.folder}/**`],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        uiImports(library.folder),
      ],
    },
  })),
  {
    files: ["src/domain/**", "src/application/**"],
    rules: nondeterminismBans,
  },

  // `no-restricted-syntax` carries two sets of selectors. A later block
  // replaces a rule's options rather than merging them, so each block lists
  // every selector that applies to its files. Tests are composition roots:
  // they may build collaborators directly.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [TEST_FILES],
    rules: { "no-restricted-syntax": ["error", ...FACTORY_SELECTORS] },
  },
  {
    files: ["src/domain/**", "src/application/**"],
    ignores: [TEST_FILES],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...DETERMINISM_SELECTORS,
        ...FACTORY_SELECTORS,
      ],
    },
  },
  {
    files: [`src/domain/${TEST_FILES}`, `src/application/${TEST_FILES}`],
    rules: { "no-restricted-syntax": ["error", ...DETERMINISM_SELECTORS] },
  },

  { files: ["src/**/*.{ts,tsx}", "tests/**/*.ts"], rules: codingStandards },
  // A `describe` block groups many tests, so length and parameter counts
  // don't apply to test files or suites; keep each test itself within 30
  // lines. A test may keep its own small test doubles beside it, so one class
  // per file doesn't apply either.
  {
    files: [TEST_FILES, SUITE_FILES],
    rules: {
      "max-lines-per-function": "off",
      "max-params": "off",
      "max-classes-per-file": "off",
    },
  },

  // Must be last: turns off rules that conflict with Prettier's formatting.
  prettier,
]);
