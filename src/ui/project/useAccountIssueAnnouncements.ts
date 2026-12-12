import { useEffect, useRef } from "react";
import {
  accountIssueChanges,
  type AccountIssueView,
} from "../../application/run-checks/account-issue-views";

/**
 * Announces, politely, when an edit starts an account issue ("prod's
 * functions now reserve too much: runs are stopped until it's fixed.") and
 * when one ends ("prod's reservations fit again."), since the band, the
 * field, and the reason beside Run change without moving the focus. What's
 * there when the screen opens isn't announced; nor is an issue that goes on.
 */
export function useAccountIssueAnnouncements(
  issues: readonly AccountIssueView[],
  announce: (message: string) => void,
): void {
  const before = useRef(issues);
  useEffect(() => {
    const changes = accountIssueChanges(before.current, issues);
    before.current = issues;
    if (changes.length > 0) announce(changes.join(" "));
  }, [issues, announce]);
}
