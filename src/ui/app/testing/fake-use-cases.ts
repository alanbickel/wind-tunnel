import { awsCheckWorkflows } from "../../../application/testing/aws-check-workflows";
import { awsCheckWorkloads } from "../../../application/testing/aws-check-workloads";
import {
  awsChangeStep,
  awsListComponentTypes,
  awsSetAccountQuota,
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

/**
 * `UseCases` whose every call rejects (or throws, for the synchronous
 * `describeSelection`, `newComponent`, `newCall`, `newEdge`,
 * `newWorkflow`, `newWorkload`, `newGroup`, and `newAccountGroup`), for UI tests. Override the ones a test expects:
 * `fakeUseCases({ listProjects: { execute: () => ... } })`.
 * `nameComponents`, `checkWorkloads`, `checkWorkflows`,
 * `listComponentTypes`, `changeStep`, and `setStepSetting` are the real
 * ones over the AWS types: they're pure, and every test that shows a
 * project uses them.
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
    describeSelection: { execute: throwsUnexpected("describeSelection") },
    nameComponents: awsNameComponents(),
    checkWorkloads: awsCheckWorkloads(),
    checkWorkflows: awsCheckWorkflows(),
    listComponentTypes: awsListComponentTypes(),
    newComponent: { execute: throwsUnexpected("newComponent") },
    newCall: { execute: throwsUnexpected("newCall") },
    changeStep: awsChangeStep(),
    setStepSetting: awsSetStepSetting(),
    newEdge: { execute: throwsUnexpected("newEdge") },
    newWorkflow: { execute: throwsUnexpected("newWorkflow") },
    newWorkload: { execute: throwsUnexpected("newWorkload") },
    ...unexpectedGroupUseCases(),
    setAccountQuota: awsSetAccountQuota(),
    storagePersistence: { request: unexpected("storagePersistence") },
    ...overrides,
  };
}
