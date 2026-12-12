import { describe, expect, it } from "vitest";
import { createAwsComponentRegistry } from "../../domain/components/aws";
import { createFieldCatalog } from "./create-field-catalog";

const registry = createAwsComponentRegistry();
const catalog = createFieldCatalog();

const limited = registry.list().filter((t) => t.declaresAccountLimits);

describe("quota descriptors", () => {
  // Fails if a type with accountLimits gains a quota key without a
  // descriptor, or a descriptor names a key its schema lacks, so the account's
  // Quotas section would miss a quota or show one that isn't there.
  it.each(limited.map((t) => [t.type, t] as const))(
    "%s has a descriptor for each quota key, and only those",
    (name, type) => {
      const schemaKeys = Object.keys(type.parseQuotas({})).sort();
      const fields = catalog.get(name)?.quotaFields?.fields ?? [];
      expect(fields.map((f) => f.key).sort()).toEqual(schemaKeys);
    },
  );

  // Fails if a type without accountLimits gets quotaFields: its account
  // would list quotas that nothing reads.
  it("is left out by a type that declares no account limits", () => {
    const others = [...catalog.values()].filter(
      (f) => registry.get(f.type)?.declaresAccountLimits !== true,
    );
    expect(others.length).toBeGreaterThan(0);
    for (const fields of others) expect(fields.quotaFields).toBeUndefined();
  });

  // Fails if a quota's range disagrees with its schema: e.g. Lambda's
  // concurrency allowed below 0, or API Gateway's rate allowed at 0.
  it.each(
    limited.flatMap((type) =>
      (catalog.get(type.type)?.quotaFields?.fields ?? []).map(
        (field) => [`${type.type} ${field.key}`, type, field] as const,
      ),
    ),
  )("%s's range agrees with its schema", (_name, type, field) => {
    const issuesAt = (value: number) =>
      type
        .checkQuotas({ [field.key]: value })
        .filter((issue) => issue.path[0] === field.key);
    const whole = field.kind === "whole-number";
    const step = whole ? 1 : 0.001;
    const lowest = field.range.minExclusive
      ? field.range.min + step
      : field.range.min;
    const below = field.range.minExclusive
      ? field.range.min
      : field.range.min - step;
    expect(issuesAt(lowest)).toEqual([]);
    expect(issuesAt(1e9)).toEqual([]);
    expect(issuesAt(below)).not.toEqual([]);
    if (whole) expect(issuesAt(lowest + 0.5)).not.toEqual([]);
  });
});
