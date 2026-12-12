import { describe, expect, it } from "vitest";
import { lambdaDefinition } from "../../domain/components/aws/lambda";
import type { Component } from "../../domain/model/project";
import {
  accountReservationsText,
  concurrencyLine,
  lambdaReservations,
  leavesNote,
  overReserves,
} from "./lambda-reservations";

/** A Lambda function reserving `reserved`, or sharing what's left if undefined. */
function fn(name: string, reserved?: number): Component {
  return {
    id: name,
    type: "lambda",
    name,
    config: reserved === undefined ? {} : { reservedConcurrency: reserved },
  };
}

/** The reservations of `members` in prod, with 1,000 concurrency. */
function inProd(...members: Component[]) {
  return lambdaReservations({
    members,
    concurrency: 1_000,
    accountName: "prod",
  });
}

const IN_DEFAULT = (...members: Component[]) =>
  lambdaReservations({
    members,
    concurrency: 1_000,
    accountName: "the default account",
  });

describe("lambdaReservations", () => {
  // Fails if the split drops a function, counts an unreserved one's missing
  // key as 0, or the total or what's left is off.
  it("splits the account's functions into reserving and sharing, and sums what they reserve", () => {
    const split = inProd(fn("a", 100), fn("b"), fn("c", 0));

    expect(split.reserving.map((m) => m.name)).toEqual(["a", "c"]);
    expect(split.sharing.map((m) => m.name)).toEqual(["b"]);
    expect(split.reservedTotal).toBe(100);
    expect(split.leaves).toBe(900);
  });

  // Fails if the line isn't "AWS keeps 100 unreserved": at 900 it fits, at
  // 901 it doesn't, and the quota is what the limit is taken from.
  it("is over-reserved past the account's concurrency less the 100 AWS keeps", () => {
    expect(overReserves(inProd(fn("a", 900)))).toBe(false);
    expect(overReserves(inProd(fn("a", 901)))).toBe(true);
    expect(overReserves(inProd(fn("a")))).toBe(false);
  });

  // Fails if the notes' idea of "over-reserved" drifts from the domain's
  // findOverReservation, which is what stops the run: a note beside a number
  // that is over the limit, or none beside a fitting one.
  it("agrees with the domain's findOverReservation on the same inputs", () => {
    const cases = [
      { concurrency: 1_000, reserved: [900] },
      { concurrency: 1_000, reserved: [400, 501] },
      { concurrency: 1_000, reserved: [] },
      { concurrency: 100, reserved: [1] },
      { concurrency: 50, reserved: [1] },
      { concurrency: 0, reserved: [0] },
      { concurrency: 500, reserved: [400] },
      { concurrency: 500, reserved: [401] },
    ];
    for (const { concurrency, reserved } of cases) {
      const members = reserved.map((r, i) => fn(`f${String(i)}`, r));
      const domain = lambdaDefinition.accountLimits?.findOverReservation?.({
        quotas: { concurrency },
        configs: members.map((m) =>
          lambdaDefinition.configSchema.parse({
            ...lambdaDefinition.defaultConfig,
            ...m.config,
          }),
        ),
      });
      const mine = overReserves(
        lambdaReservations({ members, concurrency, accountName: "prod" }),
      );
      expect(mine, JSON.stringify({ concurrency, reserved })).toBe(
        domain !== undefined,
      );
    }
  });
});

describe("leavesNote", () => {
  // Fails if the line gives a different count, account, or noun for one, no,
  // or several other functions, or the default account isn't "the default
  // account's".
  it("says what a reservation leaves, and for whom", () => {
    expect(leavesNote(inProd(fn("a", 100), fn("b")), "a")).toBe(
      "Leaves 900 of prod's 1,000 for its other function.",
    );
    expect(leavesNote(inProd(fn("a", 100), fn("b"), fn("c")), "a")).toBe(
      "Leaves 900 of prod's 1,000 for its other functions.",
    );
    expect(leavesNote(inProd(fn("a", 100), fn("b", 50)), "a")).toBe(
      "Leaves 850 of prod's 1,000 for the account's other functions.",
    );
    expect(leavesNote(IN_DEFAULT(fn("a", 100), fn("b")), "a")).toBe(
      "Leaves 900 of the default account's 1,000 for its other function.",
    );
  });

  // Fails if an unreserved function shows a line, or a function in an
  // over-reserved account does: the problem is shown instead.
  it("says nothing for an unreserved function or an over-reserved account", () => {
    expect(leavesNote(inProd(fn("a", 100), fn("b")), "b")).toBeUndefined();
    expect(leavesNote(inProd(fn("a", 950), fn("b")), "a")).toBeUndefined();
  });
});

describe("concurrencyLine", () => {
  // Fails if a reserving function's line doesn't give its own amount out of
  // the account's, or links the default account, which can't be selected by
  // name.
  it("says a reserving function's own amount, and links a named account", () => {
    const own = concurrencyLine(inProd(fn("a", 100), fn("b")), "a");
    expect(own).toEqual({
      lead: "Concurrency: its own 100, reserved out of ",
      linked: true,
      tail: "'s 1,000",
    });

    const inDefault = concurrencyLine(IN_DEFAULT(fn("a", 100), fn("b")), "a");
    expect(inDefault).toEqual({
      lead: "Concurrency: its own 100, reserved out of the default account's 1,000",
      linked: false,
      tail: "",
    });
  });

  // Fails if an unreserved function in an account that reserves doesn't say
  // what's left to share, or one in an account that reserves nothing isn't
  // left to the plain "Concurrency 1,000 · shared in prod".
  it("says what an unreserved function shares, and leaves a no-reservation account to the plain line", () => {
    expect(concurrencyLine(inProd(fn("a", 100), fn("b")), "b")).toEqual({
      lead: "Concurrency: shares what ",
      linked: true,
      tail: " leaves unreserved, 900 of 1,000",
    });
    expect(concurrencyLine(inProd(fn("a"), fn("b")), "b")).toBeUndefined();
  });
});

describe("accountReservationsText", () => {
  // Fails if the account's line misnames who reserves or who shares, or
  // leaves out what's left.
  it("lists what's reserved and what that leaves", () => {
    expect(
      accountReservationsText(
        inProd(fn("fn-authorizer", 100), fn("fn-orders")),
      ),
    ).toBe("Reserved: fn-authorizer 100. Leaves 900 for fn-orders.");
    expect(accountReservationsText(inProd(fn("a", 100), fn("b", 50)))).toBe(
      "Reserved: a 100 and b 50. Leaves 850 unreserved.",
    );
  });

  // Fails if no reservation isn't said as "None reserved", or the verb
  // doesn't agree with one or several functions.
  it("says when none is reserved", () => {
    expect(
      accountReservationsText(inProd(fn("fn-authorizer"), fn("fn-orders"))),
    ).toBe("None reserved: fn-authorizer and fn-orders share all 1,000.");
    expect(accountReservationsText(inProd(fn("only")))).toBe(
      "None reserved: only shares all 1,000.",
    );
  });

  // Fails if more than three functions are named in full, or the count
  // doesn't stand in for the names on both sides.
  it("counts the functions past three, in place of their names", () => {
    const many = inProd(
      fn("a", 10),
      fn("b", 20),
      fn("c", 30),
      fn("d", 40),
      fn("e"),
      fn("f"),
      fn("g"),
      fn("h"),
    );

    expect(accountReservationsText(many)).toBe(
      "Reserved: 4 functions, 100 in all. Leaves 900 for 4 functions.",
    );
    expect(
      accountReservationsText(inProd(fn("a"), fn("b"), fn("c"), fn("d"))),
    ).toBe("None reserved: 4 functions share all 1,000.");
  });

  // Fails if an over-reserved account still says it leaves something.
  it("doesn't say what's left when the account reserves too much", () => {
    expect(accountReservationsText(inProd(fn("a", 950), fn("b")))).toBe(
      "Reserved: a 950.",
    );
  });
});
