import { describe, expect, it } from "vitest";
import {
  cachedProject,
  cachedRegistry,
} from "../../domain/components/testing/cached-project";
import { setCacheSetting } from "../edits/step-cache-edits";
import { sampleRecord } from "../testing/sample-record";
import { SetCacheSetting } from "./set-cache-setting";

const record = {
  ...sampleRecord,
  project: cachedProject({ cache: {} }),
};
const target = { workflowId: "main", stepId: "guarded" };

describe("SetCacheSetting", () => {
  // Fails if the use case doesn't run `setCacheSetting` over its registry,
  // so a value the owner's schema accepts isn't stored.
  it("runs the command over its registry", () => {
    const useCase = new SetCacheSetting({ registry: cachedRegistry });
    const change = { ...target, key: "hitRatio", value: 0.5 } as const;

    expect(useCase.execute(record, change)).toEqual(
      setCacheSetting(record, { ...change, registry: cachedRegistry }),
    );
    expect(useCase.execute(record, change)).not.toBe(record);
  });

  // Fails if the use case stores a value the owner's cache schema refuses.
  it("returns the record as it was for a value the schema refuses", () => {
    const useCase = new SetCacheSetting({ registry: cachedRegistry });

    expect(
      useCase.execute(record, { ...target, key: "ttlSeconds", value: 3601 }),
    ).toBe(record);
    expect(
      useCase.execute(record, { ...target, key: "hitRatio", value: 1 }),
    ).toBe(record);
  });
});
