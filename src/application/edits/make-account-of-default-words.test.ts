import { describe, expect, it } from "vitest";
import { madeAccountOfDefaultText } from "../details/account-group-text";
import { sampleRecord } from "../testing/sample-record";
import { makeAccountOfDefaultName } from "./account-group-step-names";

// The sample has three components, none in an account.

describe("making an account of the default account, in words", () => {
  // Fails if the undo step doesn't name the account the command will make,
  // or doesn't say it came from the default account.
  it("names the undo step for the account it makes", () => {
    expect(makeAccountOfDefaultName(sampleRecord)).toBe(
      "Make Account 1 from the default account",
    );
  });

  // Fails if the announcement miscounts the components moved, or says
  // "1 components".
  it("announces the account and how many components it took", () => {
    expect(madeAccountOfDefaultText(sampleRecord)).toBe(
      "Made Account 1 from the default account's 3 components.",
    );
  });
});
