import { createContext } from "react";

/**
 * How a sentence's linked component names select their boxes. A component
 * the project no longer has isn't selectable: the sentence is worded from
 * the run's copy of the project (ADR-0018).
 */
export interface ComponentLinks {
  /** Whether the project still has the component. */
  readonly has: (componentId: string) => boolean;
  /** Selects the component. */
  readonly select: (componentId: string) => void;
}

/**
 * The links in force for the sentences below. Undefined where a component's
 * name can't be a button, such as inside one: it reads as plain text.
 */
export const ComponentLinksContext = createContext<ComponentLinks | undefined>(
  undefined,
);
