import { awsCheckWorkflows } from "../../../application/testing/aws-check-workflows";
import { awsCheckAccounts } from "../../../application/testing/aws-check-accounts";
import { awsCheckWorkloads } from "../../../application/testing/aws-check-workloads";
import {
  awsAuthorizerEdits,
  awsChangeStep,
  awsListComponentTypes,
  awsSetAccountQuota,
  awsSetCacheSetting,
  awsSetStepSetting,
} from "../../../application/testing/aws-component-types";
import { awsNameComponents } from "../../../application/testing/aws-name-components";
import type { UseCases } from "../use-cases";

const unexpected = (name: string) => () =>
  Promise.reject(new Error(`${name} wasn't expected in this test.`));

/** A synchronous use case's `execute` that throws, as `unexpected` rejects. */
const throwsUnexpected = (name: string) => (): never => {
  throw new Error(`${name} wasn't expected in this test.`);
};

/** The use cases that start a group or an account, each throwing as `throwsUnexpected` does. */
function unexpectedGroupUseCases(): Pick<
  UseCases,
  "newGroup" | "newAccountGroup" | "newAccountOfDefault"
> {
  return {
    newGroup: { execute: throwsUnexpected("newGroup") },
    newAccountGroup: { execute: throwsUnexpected("newAccountGroup") },
    newAccountOfDefault: { execute: throwsUnexpected("newAccountOfDefault") },
  };
}

/** The real checks of a project's workloads, accounts, and workflows, over the AWS types. */
function awsCheckUseCases(): Pick<
  UseCases,
  "checkWorkloads" | "checkAccounts" | "checkWorkflows"
> {
  return {
    checkWorkloads: awsCheckWorkloads(),
    checkAccounts: awsCheckAccounts(),
    checkWorkflows: awsCheckWorkflows(),
  };
}

/** The real step commands that read the types, over the AWS types. */
function awsStepCommands(): Pick<
  UseCases,
  "setStepSetting" | "setCacheSetting" | "authorizerEdits"
> {
  return {
    setStepSetting: awsSetStepSetting(),
    setCacheSetting: awsSetCacheSetting(),
    authorizerEdits: awsAuthorizerEdits(),
  };
}

/** Describing throws; the call numbers, which every canvas asks for, are none. */
function unexpectedDescribeSelection(): UseCases["describeSelection"] {
  return {
    execute: throwsUnexpected("describeSelection"),
    callNumbers: () => [],
    boxProblems: () => [],
  };
}

/**
 * `UseCases` whose every call rejects (or throws, for the synchronous
 * `describeSelection`, `newComponent`, `newCall`, `newEdge`,
 * `newWorkflow`, `newWorkload`, `newGroup`, and `newAccountGroup`), for UI tests. Override the ones a test expects:
 * `fakeUseCases({ listProjects: { execute: () => ... } })`.
 * `nameComponents`, `checkWorkloads`, `checkWorkflows`,
 * `listComponentTypes`, `changeStep`, `setStepSetting`, `setCacheSetting`,
 * and `authorizerEdits` are the real
 * ones over the AWS types: they're pure, and every test that shows a
 * project uses them. (`describeSelection` also gives no call numbers.)
 */

export function fakeUseCases(overrides: Partial<UseCases> = {}): UseCases {
  return {
    listProjects: { execute: unexpected("listProjects") },
    listTemplates: { execute: unexpected("listTemplates") },
    createProjectFromTemplate: {
      execute: unexpected("createProjectFromTemplate"),
    },
    createBlankProject: { execute: unexpected("createBlankProject") },
    openProject: { execute: unexpected("openProject") },
    saveProject: { execute: unexpected("saveProject") },
    deleteProject: { execute: unexpected("deleteProject") },
    runSimulation: { execute: unexpected("runSimulation") },
    describeSelection: unexpectedDescribeSelection(),
    nameComponents: awsNameComponents(),
    ...awsCheckUseCases(),
    listComponentTypes: awsListComponentTypes(),
    newComponent: { execute: throwsUnexpected("newComponent") },
    newCall: { execute: throwsUnexpected("newCall") },
    changeStep: awsChangeStep(),
    ...awsStepCommands(),
    newEdge: { execute: throwsUnexpected("newEdge") },
    newWorkflow: { execute: throwsUnexpected("newWorkflow") },
    newWorkload: { execute: throwsUnexpected("newWorkload") },
    ...unexpectedGroupUseCases(),
    setAccountQuota: awsSetAccountQuota(),
    storagePersistence: { request: unexpected("storagePersistence") },
    ...overrides,
  };
}
