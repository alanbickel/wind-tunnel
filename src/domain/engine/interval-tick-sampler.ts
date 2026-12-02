import type { LimitGauge } from "../components/component-behavior";
import { handleKind, type KindHandlers } from "../shared/kind-handlers";
import type { RuntimeAccount, RuntimeComponent } from "./runtime-records";
import type {
  AccountSample,
  ComponentSample,
  LimitSample,
  MetricsTickEvent,
} from "./simulation-events";
import type { TickSampler } from "./tick-sampler";
import type { Topology } from "./topology";

export interface IntervalTickSamplerDependencies {
  readonly topology: Topology;
  readonly observe: (event: MetricsTickEvent) => void;
  /** Report a tick every `tickMs`; must be positive. */
  readonly tickMs: number;
  readonly untilMs: number;
}

/** A `TickSampler` that reports every `tickMs`, plus once at the end. */
export class IntervalTickSampler implements TickSampler {
  private readonly topology: Topology;
  private readonly observe: (event: MetricsTickEvent) => void;
  private readonly tickMs: number;
  private readonly untilMs: number;
  private nextTickMs: number;

  constructor(dependencies: IntervalTickSamplerDependencies) {
    this.topology = dependencies.topology;
    this.observe = dependencies.observe;
    this.tickMs = checkTickMs(dependencies.tickMs);
    this.untilMs = dependencies.untilMs;
    this.nextTickMs = this.tickMs;
  }

  ticksBefore(timeMs: number): void {
    while (this.nextTickMs <= timeMs && this.nextTickMs < this.untilMs) {
      this.tick(this.nextTickMs);
      this.nextTickMs += this.tickMs;
    }
  }

  finalTick(): void {
    this.ticksBefore(this.untilMs);
    if (this.untilMs <= 0) return;
    this.tick(this.untilMs);
  }

  trackPeaks(component: RuntimeComponent, nowMs: number): void {
    const { behavior } = component;
    component.peakInProgress = Math.max(
      component.peakInProgress,
      behavior.inProgress,
    );
    component.peakQueueDepth = Math.max(
      component.peakQueueDepth,
      behavior.queueDepth,
    );
    trackLimitPeaks({ owner: componentLimits(component), nowMs });
    if (component.account === undefined) return;
    trackLimitPeaks({ owner: component.account, nowMs });
  }

  private tick(timeMs: number): void {
    const components = [...this.topology.allComponents()].map((component) =>
      sampleAndResetPeaks({ component, nowMs: timeMs }),
    );
    const accounts = [...this.topology.allAccounts()].map((account) =>
      sampleAccount({ owner: account, nowMs: timeMs }),
    );
    this.observe({ kind: "metrics-tick", timeMs, components, accounts });
  }
}

function checkTickMs(tickMs: number): number {
  if (!(tickMs > 0)) {
    throw new Error(`tickMs must be positive, got ${String(tickMs)}`);
  }
  return tickMs;
}

/** The component's state for a tick; its peaks start again from now. */
function sampleAndResetPeaks({
  component,
  nowMs,
}: ComponentReadInput): ComponentSample {
  const { behavior } = component;
  const owner = componentLimits(component);
  const sample: ComponentSample = {
    componentId: component.id,
    inProgress: behavior.inProgress,
    queueDepth: behavior.queueDepth,
    peakInProgress: component.peakInProgress,
    peakQueueDepth: component.peakQueueDepth,
    gauges: { ...behavior.gauges },
    counters: { ...behavior.counters },
    limits: sampleLimits({ owner, nowMs }),
  };
  component.peakInProgress = behavior.inProgress;
  component.peakQueueDepth = behavior.queueDepth;
  resetLimitPeaks({ owner, nowMs });
  return sample;
}

/** An account's limits for a tick; their peaks start again from now. */
function sampleAccount(input: LimitReadInput<RuntimeAccount>): AccountSample {
  const { accountId, type } = input.owner;
  const sample = { accountId, type, limits: sampleLimits(input) };
  resetLimitPeaks(input);
  return sample;
}

/** A component whose state is read at `nowMs`. */
interface ComponentReadInput {
  readonly component: RuntimeComponent;
  readonly nowMs: number;
}

/** What has limits to read, and the peaks kept for them by index. */
interface LimitOwner {
  readonly limits: readonly LimitGauge[];
  readonly limitPeaks: number[];
}

/** A limit owner whose limits are read at `nowMs`. */
interface LimitReadInput<Owner extends LimitOwner = LimitOwner> {
  readonly owner: Owner;
  readonly nowMs: number;
}

/** A component's own limits, with its peaks. */
function componentLimits(component: RuntimeComponent): LimitOwner {
  return {
    limits: component.behavior.limits ?? [],
    limitPeaks: component.limitPeaks,
  };
}

/** Raises each limit's peak to its use now. */
function trackLimitPeaks({ owner, nowMs }: LimitReadInput): void {
  const { limits, limitPeaks } = owner;
  for (const [index, gauge] of limits.entries()) {
    const use = handleKind(USE_AT, gauge)(nowMs);
    limitPeaks[index] = Math.max(limitPeaks[index] ?? 0, use);
  }
}

/** Each limit's peak starts again from its use now. */
function resetLimitPeaks({ owner, nowMs }: LimitReadInput): void {
  const { limits, limitPeaks } = owner;
  for (const [index, gauge] of limits.entries()) {
    limitPeaks[index] = handleKind(USE_AT, gauge)(nowMs);
  }
}

/**
 * How much of a limit is used at a time: slots held, or tokens drawn out of
 * a full bucket. A full bucket is 0; an empty one is its burst.
 */
const USE_AT: KindHandlers<LimitGauge, (nowMs: number) => number> = {
  concurrency: (gauge) => () => gauge.inUse,
  rate: (gauge) => (nowMs) => gauge.burst - gauge.tokensLeft(nowMs),
};

/** A copy of each limit's values now, with its peak since the last tick. */
function sampleLimits({ owner, nowMs }: LimitReadInput): LimitSample[] {
  const { limits, limitPeaks } = owner;
  return limits.map((gauge, index) => {
    const use = handleKind(USE_AT, gauge)(nowMs);
    const peak = Math.max(limitPeaks[index] ?? 0, use);
    return handleKind(LIMIT_SAMPLES, gauge)({ use, peak });
  });
}

/** A limit's use at a tick, and its highest since the previous tick. */
interface LimitUseNow {
  readonly use: number;
  readonly peak: number;
}

/** Copies a live limit view into a sample. */
const LIMIT_SAMPLES: KindHandlers<
  LimitGauge,
  (now: LimitUseNow) => LimitSample
> = {
  concurrency:
    ({ name, whenFull, limit, refused }) =>
    ({ use, peak }) => ({
      kind: "concurrency",
      name,
      whenFull,
      limit,
      refused,
      inUse: use,
      peakInUse: peak,
    }),
  rate:
    ({ name, whenFull, ratePerSec, burst, taken, refused }) =>
    ({ use, peak }) => ({
      kind: "rate",
      name,
      whenFull,
      ratePerSec,
      burst,
      taken,
      refused,
      drawnDown: use,
      peakDrawnDown: peak,
    }),
};
