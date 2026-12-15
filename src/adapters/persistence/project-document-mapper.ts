import type {
  AccountGroup,
  Architecture,
  Project,
  Step,
  Workflow,
  Workload,
} from "../../domain/model/project";
import type { ValidationIssue } from "../../domain/model/validation-issue";
import type {
  Group,
  Layout,
  ProjectRecord,
} from "../../application/ports/project-record";
import type {
  AccountGroupDocument,
  ArchitectureDocument,
  GroupDocument,
  LayoutDocument,
  ProjectDocumentV5,
  StepDocument,
  WorkflowDocument,
  WorkloadDocument,
} from "./project-document-v5";

// Maps between the stored document (version 5) and the application's
// `ProjectRecord` (ADR-0008). The two have the same structure, so validation
// paths into the domain point at the same places in the document, with one
// exception: the document gives workload times in seconds, which people find
// easier to write, and the domain keeps every time in milliseconds.
//
// Both directions copy rather than share arrays, so a record and the document
// made from it can't change each other.

const MS_PER_SEC = 1000;

/**
 * Domain fields with a different name in the document, because the document
 * gives them in seconds.
 */
const DOCUMENT_FIELD_NAMES: Readonly<Record<string, string>> = {
  atMs: "atSec",
  durationMs: "durationSec",
};

/** The issue with its path pointing into the document, not the domain. */
export function toDocumentIssue(issue: ValidationIssue): ValidationIssue {
  return {
    ...issue,
    path: issue.path.map((key) =>
      typeof key === "string" ? (DOCUMENT_FIELD_NAMES[key] ?? key) : key,
    ),
  };
}

/** A parsed document as a record: the domain `Project` plus document-only facts. */
export function toProjectRecord(document: ProjectDocumentV5): ProjectRecord {
  return {
    project: toProject(document),
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    ...(document.source === undefined
      ? {}
      : { source: { ...document.source } }),
    layout: toLayout(document.layout),
  };
}

/** A record as a version 5 document, ready to store or export. */
export function toProjectDocument(record: ProjectRecord): ProjectDocumentV5 {
  const { project } = record;
  return {
    schemaVersion: 5,
    id: project.id,
    name: project.name,
    ...(project.description === undefined
      ? {}
      : { description: project.description }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.source === undefined ? {} : { source: { ...record.source } }),
    architecture: toArchitectureDocument(project.architecture),
    workflows: project.workflows.map(toWorkflowDocument),
    workloads: project.workloads.map(toWorkloadDocument),
    layout: toLayoutDocument(record.layout),
  };
}

/** A layout as the document's: `groups` only when there's one, so a project without groups saves as it did before them. */
function toLayoutDocument({ nodes, groups }: Layout): LayoutDocument {
  return {
    nodes: { ...nodes },
    ...(groups.length === 0 ? {} : { groups: groups.map(copyGroup) }),
  };
}

/** The document's layout as the record's, with no groups if it has none. */
function toLayout({ nodes, groups = [] }: LayoutDocument): Layout {
  return { nodes: { ...nodes }, groups: groups.map(copyGroup) };
}

/** A copy, typed as the document's, which a record's group accepts too. */
function copyGroup(group: Group): GroupDocument {
  return { ...group, componentIds: [...group.componentIds] };
}

// Document to domain

function toProject(document: ProjectDocumentV5): Project {
  return {
    id: document.id,
    name: document.name,
    ...(document.description === undefined
      ? {}
      : { description: document.description }),
    architecture: toArchitecture(document.architecture),
    workflows: document.workflows.map(toWorkflow),
    workloads: document.workloads.map(toWorkload),
  };
}

function toArchitecture(architecture: ArchitectureDocument): Architecture {
  return {
    components: architecture.components.map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      config: c.config,
    })),
    edges: architecture.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      latencyMs: e.latencyMs,
      timeoutMs: e.timeoutMs,
      retry: { ...e.retry },
    })),
    accountGroups: (architecture.accountGroups ?? []).map(toAccountGroup),
  };
}

/** A group as the domain's: no `quotas` in the document is none set. */
function toAccountGroup(group: AccountGroupDocument): AccountGroup {
  return {
    id: group.id,
    name: group.name,
    componentIds: [...group.componentIds],
    quotas: copyQuotas(group.quotas ?? {}),
  };
}

/** A copy of a group's quotas, each type's copied too. */
function copyQuotas(
  quotas: AccountGroup["quotas"],
): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(quotas).map(([type, set]) => [type, { ...set }]),
  );
}

function toWorkflow(workflow: WorkflowDocument): Workflow {
  return { id: workflow.id, name: workflow.name, root: toStep(workflow.root) };
}

function toStep(step: StepDocument): Step {
  return {
    id: step.id,
    componentId: step.componentId,
    action: step.action,
    ...(step.settings === undefined ? {} : { settings: { ...step.settings } }),
    ...(step.cache === undefined ? {} : { cache: { ...step.cache } }),
    ...(step.role === undefined ? {} : { role: step.role }),
    ...(step.calls === undefined ? {} : { calls: step.calls.map(toStep) }),
    ...(step.async === undefined ? {} : { async: toStep(step.async) }),
  };
}

function toWorkload(workload: WorkloadDocument): Workload {
  return {
    id: workload.id,
    name: workload.name,
    durationMs: workload.durationSec * MS_PER_SEC,
    seed: workload.seed,
    mix: workload.mix.map((m) => ({ ...m })),
    profile: workload.profile.map((p) => ({
      atMs: p.atSec * MS_PER_SEC,
      requestsPerSec: p.requestsPerSec,
    })),
  };
}

// Domain to document

function toArchitectureDocument(
  architecture: Architecture,
): ArchitectureDocument {
  return {
    components: architecture.components.map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      config: { ...c.config },
    })),
    edges: architecture.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      latencyMs: e.latencyMs,
      timeoutMs: e.timeoutMs,
      retry: { ...e.retry },
    })),
    ...(architecture.accountGroups.length === 0
      ? {}
      : {
          accountGroups: architecture.accountGroups.map(toAccountGroupDocument),
        }),
  };
}

/** A group as the document's: `quotas` only when it sets one. */
function toAccountGroupDocument(group: AccountGroup): AccountGroupDocument {
  const { id, name, componentIds, quotas } = group;
  return {
    id,
    name,
    componentIds: [...componentIds],
    ...(Object.keys(quotas).length === 0 ? {} : { quotas: copyQuotas(quotas) }),
  };
}

function toWorkflowDocument(workflow: Workflow): WorkflowDocument {
  return {
    id: workflow.id,
    name: workflow.name,
    root: toStepDocument(workflow.root),
  };
}

function toStepDocument(step: Step): StepDocument {
  return {
    id: step.id,
    componentId: step.componentId,
    action: step.action,
    ...(step.settings === undefined ? {} : { settings: { ...step.settings } }),
    ...(step.cache === undefined ? {} : { cache: { ...step.cache } }),
    ...(step.role === undefined ? {} : { role: step.role }),
    ...(step.calls === undefined
      ? {}
      : { calls: step.calls.map(toStepDocument) }),
    ...(step.async === undefined ? {} : { async: toStepDocument(step.async) }),
  };
}

function toWorkloadDocument(workload: Workload): WorkloadDocument {
  return {
    id: workload.id,
    name: workload.name,
    durationSec: workload.durationMs / MS_PER_SEC,
    seed: workload.seed,
    mix: workload.mix.map((m) => ({ ...m })),
    profile: workload.profile.map((p) => ({
      atSec: p.atMs / MS_PER_SEC,
      requestsPerSec: p.requestsPerSec,
    })),
  };
}
