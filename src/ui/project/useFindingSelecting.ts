import { useMemo } from "react";
import { accountSelection } from "../../application/details/account-selection";
import { stepsAboutFix } from "../../application/run-analysis/findings/fix-steps";
import type { Project } from "../../domain/model/project";
import type { FindingSelecting } from "../run/finding-selecting";
import type { ProjectSelection } from "./useSelection";

/**
 * What the run's findings read of the screen's selection. Escape on a
 * finding closes it, as × does, so the overview shows and the focus goes
 * back to what selected the run, or to the overview's heading.
 */
export function useFindingSelecting(
  project: Project,
  selecting: ProjectSelection,
): FindingSelecting {
  const { selection, selectFinding, select, close: clear } = selecting;
  const selected = selection?.kind === "finding" ? selection.key : undefined;
  return useMemo(
    () => ({
      selected,
      onSelect: selectFinding,
      onClear: clear,
      isGone: ({ componentId }) =>
        !project.architecture.components.some((c) => c.id === componentId),
      accounts: {
        has: (id) => accountSelection(project, id) !== undefined,
        select: (id) => {
          const account = accountSelection(project, id);
          if (account !== undefined) select(account);
        },
      },
      ...linksIn(project, select),
    }),
    [project, selected, selectFinding, select, clear],
  );
}

/** What a finding's sentences link to besides accounts: components, and the steps a fix is about. */
function linksIn(
  project: Project,
  select: ProjectSelection["select"],
): Pick<FindingSelecting, "components" | "fixSteps"> {
  return {
    components: {
      has: (id) => project.architecture.components.some((c) => c.id === id),
      select: (componentId) => {
        select({ kind: "component", componentId });
      },
    },
    fixSteps: {
      of: (fix, findings) => stepsAboutFix({ project, fix, findings }),
      select: ({ workflowId, stepId }) => {
        select({ kind: "step", workflowId, stepId });
      },
    },
  };
}
