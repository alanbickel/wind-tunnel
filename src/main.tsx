// Composition root: the only module allowed to import from every layer.
// It creates the adapters, wires them to the application's ports, and starts
// the UI inside the provider tree (every React context provider lives here).
// See docs/architecture/application-layer.md.
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserStoragePersistence } from "./adapters/persistence/browser-storage-persistence";
import { IndexedDbProjectRepository } from "./adapters/persistence/indexed-db-project-repository";
import {
  openProjectDatabase,
  type ProjectDatabase,
} from "./adapters/persistence/project-database";
import { WebWorkerSimulationRunner } from "./adapters/simulation/web-worker-simulation-runner";
import { RandomUuidIds } from "./adapters/system/random-uuid-ids";
import { SystemClock } from "./adapters/system/system-clock";
import { createBundledTemplateCatalog } from "./adapters/templates/bundled-template-catalog";
import { createFieldCatalog } from "./application/details/create-field-catalog";
import { CreateBlankProject } from "./application/use-cases/create-blank-project";
import { CreateProjectFromTemplate } from "./application/use-cases/create-project-from-template";
import { CheckWorkflows } from "./application/use-cases/check-workflows";
import { CheckAccounts } from "./application/use-cases/check-accounts";
import { CheckWorkloads } from "./application/use-cases/check-workloads";
import { NameComponents } from "./application/use-cases/name-components";
import { NewComponent } from "./application/use-cases/new-component";
import { NewEdge } from "./application/use-cases/new-edge";
import { NewAccountGroup } from "./application/use-cases/new-account-group";
import { NewAccountOfDefault } from "./application/use-cases/new-account-of-default";
import { SetAccountQuota } from "./application/use-cases/set-account-quota";
import { NewGroup } from "./application/use-cases/new-group";
import type { IdGenerator } from "./application/ports/id-generator";
import { ChangeStep } from "./application/use-cases/change-step";
import { SetCacheSetting } from "./application/use-cases/set-cache-setting";
import { SetStepSetting } from "./application/use-cases/set-step-setting";
import { AuthorizerEdits } from "./application/use-cases/authorizer-edits";
import { NewCall } from "./application/use-cases/new-call";
import { NewWorkflow } from "./application/use-cases/new-workflow";
import { NewWorkload } from "./application/use-cases/new-workload";
import { DescribeSelection } from "./application/use-cases/describe-selection";
import { DeleteProject } from "./application/use-cases/delete-project";
import { ListComponentTypes } from "./application/use-cases/list-component-types";
import { ListProjects } from "./application/use-cases/list-projects";
import { ListTemplates } from "./application/use-cases/list-templates";
import { OpenProject } from "./application/use-cases/open-project";
import { RunSimulation } from "./application/use-cases/run-simulation";
import { SaveProject } from "./application/use-cases/save-project";
import { createAwsComponentRegistry } from "./domain/components/aws";
import type { ComponentRegistry } from "./domain/components/component-registry";
import { App } from "./ui/App";
import type { UseCases } from "./ui/app/use-cases";
import { UseCasesProvider } from "./ui/app/UseCasesProvider";
import { StartupFailure } from "./ui/StartupFailure";
import { applyThemeChoice, savedThemeChoice } from "./ui/theme/theme-choice";
import "./ui/theme/tokens.css";
import "./ui/theme/base.css";

// Before the first render, so the page starts in the user's theme.
applyThemeChoice(savedThemeChoice());

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root element in index.html");
}
const root = createRoot(rootElement);

function render(element: ReactNode): void {
  root.render(<StrictMode>{element}</StrictMode>);
}

/** Runs each simulation in a fresh Web Worker, which Vite bundles separately. */
function createWorkerRunner(): WebWorkerSimulationRunner {
  return new WebWorkerSimulationRunner({
    createWorker: () =>
      new Worker(
        new URL(
          "./adapters/simulation/simulation-worker-entry.ts",
          import.meta.url,
        ),
        { type: "module" },
      ),
  });
}

/** Builds every adapter and the use cases over them. */
function createUseCases(database: ProjectDatabase): UseCases {
  const registry = createAwsComponentRegistry();
  const projects = new IndexedDbProjectRepository({ database, registry });
  const templates = createBundledTemplateCatalog(registry);
  const clock = new SystemClock();
  const ids = new RandomUuidIds();
  const runner = createWorkerRunner();
  return {
    listProjects: new ListProjects({ projects }),
    listTemplates: new ListTemplates({ templates }),
    createProjectFromTemplate: new CreateProjectFromTemplate({
      templates,
      projects,
      clock,
      ids,
    }),
    createBlankProject: new CreateBlankProject({ projects, clock, ids }),
    openProject: new OpenProject({ projects }),
    saveProject: new SaveProject({ projects, clock, registry }),
    deleteProject: new DeleteProject({ projects }),
    runSimulation: new RunSimulation({ runner, registry }),
    ...createStepCommands(registry),
    setAccountQuota: new SetAccountQuota({ registry }),
    ...createStarters({ registry, ids }),
    ...createProjectReaders(registry),
    storagePersistence: new BrowserStoragePersistence({
      storage: navigator.storage,
    }),
  };
}

/** The step commands that read the component types, which the UI can't reach. */
function createStepCommands(
  registry: ComponentRegistry,
): Pick<UseCases, "setStepSetting" | "setCacheSetting" | "authorizerEdits"> {
  return {
    setStepSetting: new SetStepSetting({ registry }),
    setCacheSetting: new SetCacheSetting({ registry }),
    authorizerEdits: new AuthorizerEdits({ registry }),
  };
}

/** What the use cases that start a new component, call, edge, workflow, or group draw on. */
interface StartersDependencies {
  readonly registry: ComponentRegistry;
  readonly ids: IdGenerator;
}

/** The use cases that give a new component, call, edge, workflow, or group its ids and defaults. */
function createStarters({
  registry,
  ids,
}: StartersDependencies): Pick<
  UseCases,
  | "newComponent"
  | "newCall"
  | "changeStep"
  | "newEdge"
  | "newWorkflow"
  | "newWorkload"
  | "newGroup"
  | "newAccountGroup"
  | "newAccountOfDefault"
> {
  return {
    newComponent: new NewComponent({ registry, ids }),
    newCall: new NewCall({ registry, ids }),
    changeStep: new ChangeStep({ registry }),
    newEdge: new NewEdge({ registry, ids }),
    newWorkflow: new NewWorkflow({ registry, ids }),
    newWorkload: new NewWorkload({ ids }),
    newGroup: new NewGroup({ ids }),
    newAccountGroup: new NewAccountGroup({ ids }),
    newAccountOfDefault: new NewAccountOfDefault({ ids }),
  };
}

/** The use cases that read a project for the screen, over the component types. */
function createProjectReaders(
  registry: ComponentRegistry,
): Pick<
  UseCases,
  | "describeSelection"
  | "nameComponents"
  | "checkWorkloads"
  | "checkAccounts"
  | "checkWorkflows"
  | "listComponentTypes"
> {
  const fields = createFieldCatalog();
  return {
    describeSelection: new DescribeSelection({ registry, fields }),
    nameComponents: new NameComponents({ registry }),
    checkWorkloads: new CheckWorkloads({ registry }),
    checkAccounts: new CheckAccounts({ registry }),
    checkWorkflows: new CheckWorkflows({ registry }),
    listComponentTypes: new ListComponentTypes({ registry, fields }),
  };
}

openProjectDatabase().then(
  (database) => {
    render(
      <UseCasesProvider useCases={createUseCases(database)}>
        <App />
      </UseCasesProvider>,
    );
  },
  (error: unknown) => {
    console.error(error);
    render(<StartupFailure error={error} />);
  },
);
