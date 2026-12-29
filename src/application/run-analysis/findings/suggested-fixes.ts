import type { RunFindings } from "./find-run";
import type { Finding, Fix } from "./finding";
import type { FindingNode } from "./order-findings";

/**
 * The fixes the run's findings suggest, each once, in the findings' order:
 * a finding's fixes, then its causes', depth first, then the next
 * finding's. A fix is the same when it's the same catalog entry, as
 * `orderFindings` judges it: two findings share a fix by sharing the
 * catalog's one `Fix` object (`catalog/`).
 */
export function suggestedFixes({
  findings,
}: Pick<RunFindings, "findings">): Fix[] {
  return [...new Set(findings.flatMap(fixesBeneath))];
}

/**
 * The findings that carry `fix`, each once, depth first: the findings a
 * run's Try merges when it lists the fix once.
 */
export function findingsWithFix(
  { findings }: Pick<RunFindings, "findings">,
  fix: Fix,
): Finding[] {
  return findings
    .flatMap(findingsBeneath)
    .filter((finding) => finding.fixes.includes(fix));
}

/** The node's finding, then its causes', depth first. */
function findingsBeneath(node: FindingNode): Finding[] {
  return [node.finding, ...node.causes.flatMap(findingsBeneath)];
}

/** The node's fixes, then its causes', depth first, repeats included. */
function fixesBeneath(node: FindingNode): Fix[] {
  return [...node.finding.fixes, ...node.causes.flatMap(fixesBeneath)];
}
