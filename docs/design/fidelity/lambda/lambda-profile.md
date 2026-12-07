# Profile: Lambda

What Lambda exposes and enforces, and what the type starts with ([a service's profile](../profile-spec.md)). This profile hasn't been researched yet: it holds only the type's defaults and its rejection reasons. Where the model differs from AWS is in its [fidelity entries](lambda-fidelity.md).

## Default values and their evidence

| Component | Setting | Default | Evidence |
|---|---|---|---|
| Lambda | `concurrency` | 1,000 | Documented account default ([concurrency](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html)); the account's, shared by its Lambda functions that reserve none, not per function; it holds the reservations too, and at least 100 stay unreserved |
| Lambda | `reservedConcurrency` | none | Documented ([reserved concurrency](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)): optional, per function, 0 or more. It sets part of the account's concurrency aside for the function and caps it there; 0 throttles every invocation. Reservations that leave fewer than 100 unreserved are a run issue on the account, where AWS refuses the setting |
| Lambda | `coldStart` | median 300 ms, p99 1 s | Assumption within the documented range (LMB-6) |
| Lambda | `idleTimeoutSec` | 600 | Observed (LMB-5) |
| Lambda | `computeTime` | median 20 ms, p99 80 ms | Assumption (workload-specific) |

`requestRate` isn't a setting: it's 10 × `concurrency` invocations a second, as AWS documents it ([concurrency vs. requests per second](https://docs.aws.amazon.com/lambda/latest/dg/lambda-concurrency.html#concurrency-vs-requests-per-second)), so raising `concurrency` raises it too. It is held at both levels: 10 × the unreserved concurrency for the account's unreserved functions, and 10 × `reservedConcurrency` for each reserved function. Its bucket's size and the order the two limits are checked in are assumptions (LMB-10).

## Rejection reasons

Each reason the type rejects with, and its [error kind](../../../glossary.md#error-kind), which decides whether an edge may retry it (ADR-0025).

| Reason | Error kind | Evidence |
|---|---|---|
| `throttled` | throttling | Documented: a 429 `TooManyRequestsException`, which the SDKs class as throttling ([AWS SDKs retry behavior](https://docs.aws.amazon.com/sdkref/latest/guide/feature-retry-behavior.html)) |
