import { SCHEMA_VERSION, type ArchitectureProject } from '../models/types';
import { asProject, projectSchema } from './projectSchema';
import { checkInvariants, type InvariantIssue } from '../graph/invariants';

/**
 * Versioned migration pipeline.
 *
 * Each entry upgrades raw JSON from version N to N+1. Migrations operate on plain JSON
 * (never on typed objects) because old files do not match current types. To introduce
 * schema version 2: bump SCHEMA_VERSION, add `1: (raw) => {...}` here, add a test.
 */
type RawProject = Record<string, unknown>;
const MIGRATIONS: Record<number, (raw: RawProject) => RawProject> = {
  // 1: (raw) => ({ ...raw, schemaVersion: 2, newCollection: {} }),
};

const KNOWN_TOP_LEVEL_KEYS = new Set(Object.keys(projectSchema.shape));

export class ProjectLoadError extends Error {
  constructor(
    message: string,
    public readonly details: string[] = [],
  ) {
    super(message);
    this.name = 'ProjectLoadError';
  }
}

export interface LoadResult {
  project: ArchitectureProject;
  migratedFrom: number | null;
  /** Non-fatal reference problems found after loading (surfaced in validation). */
  invariantIssues: InvariantIssue[];
}

/** Parse, migrate, and validate unknown input (e.g. an imported JSON file). Throws ProjectLoadError. */
export function loadProject(input: unknown): LoadResult {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch (e) {
      throw new ProjectLoadError('The file is not valid JSON.', [(e as Error).message]);
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProjectLoadError('The file does not contain an architecture project object.');
  }
  let raw = { ...(input as RawProject) };
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new ProjectLoadError('Missing or invalid "schemaVersion". This does not look like an architecture project file.');
  }
  if (version > SCHEMA_VERSION) {
    throw new ProjectLoadError(
      `This project was created with a newer schema (v${version}). This editor supports up to v${SCHEMA_VERSION}. Please update the application.`,
    );
  }
  const migratedFrom = version < SCHEMA_VERSION ? version : null;
  for (let v = version; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) throw new ProjectLoadError(`No migration path from schema v${v}.`);
    raw = step(raw);
  }

  // Preserve unknown top-level keys under `extensions` instead of dropping them.
  const extensions: Record<string, unknown> = { ...((raw.extensions as Record<string, unknown>) ?? {}) };
  for (const key of Object.keys(raw)) {
    if (!KNOWN_TOP_LEVEL_KEYS.has(key)) {
      extensions[key] = raw[key];
      delete raw[key];
    }
  }
  raw.extensions = extensions;

  const parsed = projectSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new ProjectLoadError('The project file failed schema validation.', details);
  }
  const project = asProject(parsed.data);
  const invariantIssues = checkInvariants(project);
  const fatal = invariantIssues.filter((i) => i.fatal);
  if (fatal.length) {
    throw new ProjectLoadError(
      'The project structure is inconsistent and cannot be opened safely.',
      fatal.map((i) => i.message),
    );
  }
  return { project, migratedFrom, invariantIssues };
}
