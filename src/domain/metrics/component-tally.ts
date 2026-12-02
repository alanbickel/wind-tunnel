import type {
  ComponentAsyncFinishedEvent,
  ComponentSample,
  ComponentFinishedEvent,
} from "../engine/simulation-events";
import { CauseCounts } from "./cause-counts";
import { LatencyHistogram } from "./latency-histogram";
import { LimitTally } from "./limit-tally";
import type { ComponentMetrics } from "./metrics-snapshot";

/** A tick's sample for this component, and what's needed to read it. */
export interface ComponentTallySampleInput {
  readonly sample: ComponentSample;
  /** The run's totals before this window, for the running totals' increase. */
  readonly soFar: ComponentTally;
  /** The window's length. */
  readonly windowMs: number;
}

export class ComponentTally {
  arrivals = 0;
  completed = 0;
  failed = 0;
  rejected = 0;
  timeouts = 0;
  readonly latency = new LatencyHistogram();
  inProgress = 0;
  queueDepth = 0;
  peakInProgress = 0;
  peakQueueDepth = 0;
  asyncSucceeded = 0;
  asyncFailed = 0;
  readonly asyncFailures = new CauseCounts();
  readonly asyncLatency = new LatencyHistogram();
  gauges: Readonly<Record<string, number>> = {};
  /** Increase per counter in this window. */
  counters: Record<string, number> = {};
  /** Each counter's running total at the latest tick. */
  countersSoFar: Readonly<Record<string, number>> = {};
  /** The use of its own limits. */
  readonly limitTally = new LimitTally();

  /** Records work that finished here, successfully or not. */
  finish({ latencyMs, failure }: ComponentFinishedEvent): void {
    if (failure !== undefined) {
      this.failed++;
      return;
    }
    this.completed++;
    this.latency.record(latencyMs);
  }

  /** Records a delivery of async work that ended. */
  finishAsync({ latencyMs, failure }: ComponentAsyncFinishedEvent): void {
    if (failure !== undefined) {
      this.asyncFailed++;
      this.asyncFailures.record(failure);
      return;
    }
    this.asyncSucceeded++;
    this.asyncLatency.record(latencyMs);
  }

  /** Records a tick's sample at the end of this window. */
  sample({ sample, soFar, windowMs }: ComponentTallySampleInput): void {
    const before = soFar.countersSoFar;
    this.inProgress = sample.inProgress;
    this.queueDepth = sample.queueDepth;
    this.peakInProgress = sample.peakInProgress;
    this.peakQueueDepth = sample.peakQueueDepth;
    this.gauges = sample.gauges;
    this.countersSoFar = sample.counters;
    this.counters = {};
    for (const [name, value] of Object.entries(sample.counters)) {
      this.counters[name] = value - (before[name] ?? 0);
    }
    this.limitTally.sample({
      samples: sample.limits,
      soFar: soFar.limitTally,
      windowMs,
    });
  }

  /** Adds a finished window into these run totals. */
  add(window: ComponentTally): void {
    this.arrivals += window.arrivals;
    this.completed += window.completed;
    this.failed += window.failed;
    this.rejected += window.rejected;
    this.timeouts += window.timeouts;
    this.latency.merge(window.latency);
    this.inProgress = window.inProgress;
    this.queueDepth = window.queueDepth;
    this.peakInProgress = Math.max(this.peakInProgress, window.peakInProgress);
    this.peakQueueDepth = Math.max(this.peakQueueDepth, window.peakQueueDepth);
    this.asyncSucceeded += window.asyncSucceeded;
    this.asyncFailed += window.asyncFailed;
    this.asyncFailures.add(window.asyncFailures);
    this.asyncLatency.merge(window.asyncLatency);
    this.gauges = window.gauges;
    // Over the whole run, the increase is the running total.
    this.countersSoFar = window.countersSoFar;
    this.counters = { ...window.countersSoFar };
    this.limitTally.add(window.limitTally);
  }

  reset(): void {
    this.arrivals = 0;
    this.completed = 0;
    this.failed = 0;
    this.rejected = 0;
    this.timeouts = 0;
    this.latency.reset();
    this.asyncSucceeded = 0;
    this.asyncFailed = 0;
    this.asyncFailures.clear();
    this.asyncLatency.reset();
  }

  metrics(): ComponentMetrics {
    return {
      arrivals: this.arrivals,
      completed: this.completed,
      failed: this.failed,
      rejected: this.rejected,
      timeouts: this.timeouts,
      latency: this.latency.summary(),
      inProgress: this.inProgress,
      queueDepth: this.queueDepth,
      peakInProgress: this.peakInProgress,
      peakQueueDepth: this.peakQueueDepth,
      asyncSucceeded: this.asyncSucceeded,
      asyncFailed: this.asyncFailed,
      asyncFailures: this.asyncFailures.toRecord(),
      asyncLatency: this.asyncLatency.summary(),
      gauges: this.gauges,
      counters: { ...this.counters },
      limits: this.limitTally.limits,
    };
  }
}
