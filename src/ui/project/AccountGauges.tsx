import type { AccountRunLimit } from "../../application/run-analysis/account-in-run";
import styles from "./AccountGauges.module.css";

export interface AccountGaugesProps {
  readonly limits: readonly AccountRunLimit[];
}

/**
 * Each shared limit's use in the run: its name, the peak against the limit
 * and its percentage, a bar, and for a concurrency limit, the window it was
 * full and each member's part at the peak. The bar is a meter named by the
 * limit, in the danger color when all of it was used, so color never says it
 * alone: the readout does too.
 */
export function AccountGauges({ limits }: AccountGaugesProps) {
  return (
    <ul className={styles.gauges}>
      {limits.map((limit) => (
        <li key={limit.id} className={styles.gauge}>
          <Gauge limit={limit} />
        </li>
      ))}
    </ul>
  );
}

interface GaugeProps {
  readonly limit: AccountRunLimit;
}

function Gauge({ limit }: GaugeProps) {
  const share = limit.limit === 0 ? 0 : Math.min(1, limit.peak / limit.limit);
  return (
    <>
      <p className={styles.name}>{limit.label}</p>
      <p className={styles.readout}>{limit.readout}</p>
      <div
        role="meter"
        aria-label={limit.label}
        aria-valuemin={0}
        aria-valuenow={limit.peak}
        aria-valuemax={limit.limit}
        aria-valuetext={limit.readout}
        className={styles.meter}
        data-full={limit.full || undefined}
      >
        <div
          className={styles.fill}
          style={{ inlineSize: `${String(share * 100)}%` }}
        />
      </div>
      <GaugeNotes limit={limit} />
    </>
  );
}

function GaugeNotes({ limit }: GaugeProps) {
  const notes = [limit.fullWindow, limit.atThePeak].filter(
    (note) => note !== undefined,
  );
  if (notes.length === 0) return null;
  return <p className={styles.note}>{notes.join(" ")}</p>;
}
