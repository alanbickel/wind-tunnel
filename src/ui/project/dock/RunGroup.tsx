import { useId } from "react";
import type { Selection } from "../../../application/details/selection";
import type { AccountIssueView } from "../../../application/run-checks/account-issue-views";
import type { OwnReason } from "../../../application/run-checks/workload-run-checks";
import type { Project } from "../../../domain/model/project";
import { Button } from "../../shared/Button";
import { RunControls } from "../../run/RunControls";
import { RunProgress } from "../../run/RunProgress";
import { RunStatus } from "../../run/RunStatus";
import type { ProjectRun } from "../../run/useProjectRun";
import { VerdictButton } from "../VerdictButton";
import styles from "./RunGroup.module.css";

export interface RunGroupProps {
  readonly project: Project;
  readonly projectRun: ProjectRun;
  /** Called when Run starts a run, so the screen can select it. */
  readonly onRunStart: () => void;
  /** Called when the verdict is pressed, to select the run again. */
  readonly onSelectRun: () => void;
  /** Called when an account's or a step's name in the can't-run reason is pressed, to select it. */
  readonly onSelect: (selection: Selection) => void;
}

/**
 * The run group (UX design §2): the workload Run runs, Run and Stop, and
 * the verdict, as one unit wherever the layout puts it (§5 rule 6), at the
 * end of the dock's tab strip or, in a narrow window, in the top bar.
 * While a run goes, its progress is beside Stop; when the picked workload
 * can't run, the reason is beside Run. The run's status and "Out of date"
 * are announced from here, since the top bar says nothing about the run.
 * Picking a workload here changes only what Run runs, never the selection
 * (rule 5).
 */
export function RunGroup(props: RunGroupProps) {
  const { projectRun, onSelectRun, onSelect } = props;
  const { run, ran } = projectRun;
  const cantRunReasonId = useId();
  return (
    <div role="group" aria-label="Run" className={styles.group}>
      <WorkloadControls {...props} cantRunReasonId={cantRunReasonId} />
      {run.phase.status === "running" && ran !== undefined && (
        <RunProgress workload={ran} snapshots={run.snapshots} />
      )}
      <RunStatus
        status={projectRun.status}
        outOfDate={projectRun.outOfDate}
        phase={run.phase.status}
      />
      <CantRunReason
        id={cantRunReasonId}
        projectRun={projectRun}
        onSelect={onSelect}
      />
      <VerdictButton
        chip={projectRun.chip}
        outOfDate={projectRun.outOfDate}
        onSelectRun={onSelectRun}
      />
    </div>
  );
}

interface WorkloadControlsProps extends Omit<
  RunGroupProps,
  "onSelectRun" | "onSelect"
> {
  /** The ID of the line on why the picked workload can't run. */
  readonly cantRunReasonId: string;
}

/** The run controls, on the picked workload; a line instead if there are none. */
function WorkloadControls(props: WorkloadControlsProps) {
  const { project, projectRun, cantRunReasonId, onRunStart } = props;
  const { run, picked, pick } = projectRun;
  if (picked === undefined) {
    return <p>This project has no workloads to run.</p>;
  }
  return (
    <RunControls
      workloads={project.workloads}
      workload={picked}
      onPick={pick}
      checks={projectRun.checks}
      cantRunReasonId={cantRunReasonId}
      running={run.phase.status === "running"}
      onStart={() => {
        run.start(picked);
        onRunStart();
      }}
      onStop={run.stop}
    />
  );
}

interface CantRunReasonProps {
  readonly id: string;
  readonly projectRun: ProjectRun;
  readonly onSelect: RunGroupProps["onSelect"];
}

/**
 * Why the picked workload can't run, beside Run: its own problems as a
 * sentence, with a step issue's step named by a button that selects it, then
 * "▲ Can't run: prod's functions reserve too much" for each account issue,
 * with the account's name a button that selects it. Mounted
 * with the group, like the run's status, after it, so screen readers
 * announce it when a change to the project stops the workload; Run points
 * to it by `id`, so it's read on Run too.
 */
function CantRunReason({ id, projectRun, onSelect }: CantRunReasonProps) {
  const { picked, checks } = projectRun;
  const check = picked === undefined ? undefined : checks.get(picked.id);
  return (
    <p id={id} role="status" className={styles.cantRun}>
      {check?.cantRunLead}
      {check?.ownReasons.map((reason, index) => (
        <OwnReasonLine key={index} reason={reason} onSelect={onSelect} />
      ))}
      {check?.ownSummary && check.accountIssues.length > 0 ? " " : null}
      {check?.accountIssues.map((issue) => (
        <AccountReason
          key={`${issue.accountId}:${issue.componentType}`}
          issue={issue}
          onSelectAccount={onSelect}
        />
      ))}
    </p>
  );
}

interface OwnReasonLineProps {
  readonly reason: OwnReason;
  readonly onSelect: RunGroupProps["onSelect"];
}

/** One own reason, after a space; a step's name in it is a button that selects the step. */
function OwnReasonLine({ reason, onSelect }: OwnReasonLineProps) {
  const { lead, step, tail } = reason;
  return (
    <>
      {" "}
      {lead}
      {step && (
        <Button
          variant="link"
          onClick={() => {
            onSelect(step.selection);
          }}
        >
          {step.name}
        </Button>
      )}
      {tail}
    </>
  );
}

interface AccountReasonProps {
  readonly issue: AccountIssueView;
  readonly onSelectAccount: RunGroupProps["onSelect"];
}

/** "▲ Can't run: prod's functions reserve too much", with the name a button. */
function AccountReason({ issue, onSelectAccount }: AccountReasonProps) {
  const { lead, accountName, tail } = issue.reason;
  return (
    <span className={styles.accountReason}>
      <span aria-hidden="true">▲ </span>
      Can't run: {lead}
      <Button
        variant="link"
        onClick={() => {
          onSelectAccount(issue.selection);
        }}
      >
        {accountName}
      </Button>
      {tail}
    </span>
  );
}
