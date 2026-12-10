import type { ValidationIssue } from "../../domain/model/validation-issue";

// Brings a stored or imported document up to the schema version this build
// parses (ADR-0004). Each migration is a pure function that upgrades a
// document by exactly one version, so a document from any older version
// reaches the current one by running them in order: v2 → v3 → v4 → v5.
//
// Migrations run before any schema check, because this build keeps only the
// current schema. A migration should reshape what it knows about and leave
// everything else alone; the current schema then reports anything wrong.

/** A document as parsed JSON, before any schema has checked it. */
export type UncheckedDocument = Readonly<Record<string, unknown>>;

/**
 * Upgrades a document from one version to the next. It needn't set
 * `schemaVersion`; `migrateDocument` does that.
 */
export type DocumentMigration = (
  document: UncheckedDocument,
) => UncheckedDocument;

export interface DocumentMigrations {
  /** The version the migrations end at: the one `loadProject` parses. */
  readonly currentVersion: number;
  /** Each migration, keyed by the version it upgrades from. */
  readonly fromVersion: ReadonlyMap<number, DocumentMigration>;
}

export type MigrationResult = Migrated | MigrationRefused;

export interface Migrated {
  readonly ok: true;
  readonly document: UncheckedDocument;
}

export interface MigrationRefused {
  readonly ok: false;
  readonly issue: ValidationIssue;
}

/** The schema version this build writes, and the one migrations end at. */
export const CURRENT_SCHEMA_VERSION = 5;

/** Config fields a migration drops from every component of one type. */
interface DroppedConfigKeys {
  readonly type: string;
  readonly keys: readonly string[];
}

/** A migration that drops `keys` from the config of every component of `type`. */
function dropConfigKeys(dropped: DroppedConfigKeys): DocumentMigration {
  return (document) => {
    const { architecture } = document;
    if (!isDocument(architecture)) return document;
    const { components } = architecture;
    if (!Array.isArray(components)) return document;
    return {
      ...document,
      architecture: {
        ...architecture,
        components: components.map((c) => withoutConfigKeys(c, dropped)),
      },
    };
  };
}

/** A component of the dropped type without those config keys; anything else as it is. */
function withoutConfigKeys(
  component: unknown,
  { type, keys }: DroppedConfigKeys,
): unknown {
  if (!isDocument(component) || component["type"] !== type) return component;
  const { config } = component;
  if (!isDocument(config)) return component;
  const kept = Object.entries(config).filter(([key]) => !keys.includes(key));
  return { ...component, config: Object.fromEntries(kept) };
}

/**
 * Version 3 moved Lambda's `concurrency` into its account's quotas
 * (ADR-0027 decision 7). A function's own value has no exact equivalent, so
 * it's dropped: the function takes its account's quota.
 */
const dropLambdaConcurrency = dropConfigKeys({
  type: "lambda",
  keys: ["concurrency"],
});

/**
 * Version 4 moved API Gateway's `ratePerSec` and `burst` into its
 * account's quotas (ADR-0027 decision 7), as version 3 did Lambda's
 * concurrency: an API's own values are dropped, and it takes its account's.
 */
const dropApiGatewayRate = dropConfigKeys({
  type: "api-gateway",
  keys: ["ratePerSec", "burst"],
});

/**
 * Version 5 moved Cognito's `userAuthenticationPerSec` into its account's
 * quotas (ADR-0027 decision 7), as version 4 did API Gateway's rate: a
 * pool's own value is dropped, and it takes its account's.
 */
const dropCognitoRate = dropConfigKeys({
  type: "cognito",
  keys: ["userAuthenticationPerSec"],
});

/**
 * This build's migrations. To change the document format, add the next
 * version's schema, add a migration here from the previous version, and
 * raise `CURRENT_SCHEMA_VERSION`.
 *
 * Version 1 was dropped without a migration, since no stored v1 project was
 * worth keeping (ADR-0020). A v1 document is refused as unsupported.
 */
export const DOCUMENT_MIGRATIONS: DocumentMigrations = {
  currentVersion: CURRENT_SCHEMA_VERSION,
  fromVersion: new Map([
    [2, dropLambdaConcurrency],
    [3, dropApiGatewayRate],
    [4, dropCognitoRate],
  ]),
};

/**
 * The document upgraded to `migrations.currentVersion`, or an issue if it
 * has no `schemaVersion` or one these migrations can't upgrade from.
 */
export function migrateDocument(
  input: unknown,
  migrations: DocumentMigrations,
): MigrationResult {
  if (!isDocument(input)) return refuse(NOT_A_PROJECT);
  const version = input["schemaVersion"];
  if (version === undefined) return refuse(NOT_A_PROJECT);
  if (!isReadable(version, migrations)) {
    return refuse(unsupportedVersionMessage(version, migrations));
  }
  const start = { document: input, version };
  return { ok: true, document: applyMigrations(start, migrations) };
}

const NOT_A_PROJECT =
  "This isn't a Wind Tunnel project: it has no schemaVersion.";

function isDocument(input: unknown): input is UncheckedDocument {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

function refuse(message: string): MigrationRefused {
  return { ok: false, issue: { path: ["schemaVersion"], message } };
}

function isReadable(
  version: unknown,
  migrations: DocumentMigrations,
): version is number {
  return (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version >= oldestReadableVersion(migrations) &&
    version <= migrations.currentVersion
  );
}

/** The oldest version with an unbroken chain of migrations to the current one. */
function oldestReadableVersion(migrations: DocumentMigrations): number {
  let version = migrations.currentVersion;
  while (migrations.fromVersion.has(version - 1)) version -= 1;
  return version;
}

function unsupportedVersionMessage(
  version: unknown,
  migrations: DocumentMigrations,
): string {
  return `Unsupported schema version ${JSON.stringify(version)}; this version of Wind Tunnel reads ${readableVersions(migrations)}.`;
}

/** "version 3", or "versions 1 to 3". */
function readableVersions(migrations: DocumentMigrations): string {
  const oldest = oldestReadableVersion(migrations);
  const current = migrations.currentVersion;
  if (oldest === current) return `version ${String(current)}`;
  return `versions ${String(oldest)} to ${String(current)}`;
}

/** A document and the version it's at. */
interface VersionedDocument {
  readonly document: UncheckedDocument;
  readonly version: number;
}

function applyMigrations(
  start: VersionedDocument,
  migrations: DocumentMigrations,
): UncheckedDocument {
  let current = start;
  while (current.version < migrations.currentVersion) {
    current = migrateOnce(current, migrations);
  }
  return current.document;
}

/** One version up. `isReadable` has checked that the migration exists. */
function migrateOnce(
  { document, version }: VersionedDocument,
  migrations: DocumentMigrations,
): VersionedDocument {
  const migrate = migrations.fromVersion.get(version);
  if (migrate === undefined) {
    throw new Error(`No migration from schema version ${String(version)}`);
  }
  const next = version + 1;
  return {
    document: { ...migrate(document), schemaVersion: next },
    version: next,
  };
}
