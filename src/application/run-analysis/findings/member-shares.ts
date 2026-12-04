import type { AccountMember } from "./account-members";
import { component, count, listOf, plural, say, type Message } from "./message";

/**
 * Each member's share: "fn-api started 8,100 requests and peaked at 90 in
 * progress, and fn-writer started ...".
 */
export function sharesOf(members: readonly AccountMember[]): Message {
  return listOf(
    members.map(
      (m) =>
        say`${component(m.componentId)} started ${count(m.started)} ${plural(m.started, ["request", "requests"])} and peaked at ${count(m.peakInProgress)} in progress`,
    ),
  );
}
