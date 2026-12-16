import type {
  ArriveInput,
  ComponentBehavior,
  Effect,
} from "../component-behavior";

export interface DenierBehaviorDependencies {
  /** How long each request's work takes before it's denied. */
  readonly serviceMs: number;
}

/**
 * Starts every request at once and denies it (ADR-0029 decision 2.5), so a
 * test can watch the engine stop the calling component on a deny. Its work
 * still takes `serviceMs`, and completes. No limits.
 */
export class DenierBehavior<T> implements ComponentBehavior<T> {
  private readonly serviceMs: number;
  private started = 0;

  constructor({ serviceMs }: DenierBehaviorDependencies) {
    this.serviceMs = serviceMs;
  }

  get inProgress(): number {
    return this.started;
  }

  readonly queueDepth = 0;

  arrive({ request }: ArriveInput<T>): Effect<T>[] {
    this.started++;
    return [
      { kind: "started", request, serviceMs: this.serviceMs },
      { kind: "denied", request },
    ];
  }

  finish(): Effect<T>[] {
    this.started--;
    return [];
  }
}
