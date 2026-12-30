# @stackbilt/evals

Edge-native evaluation framework for AI agents and classifiers.

Built to solve the gap between production agent telemetry and verifiable accuracy numbers — specifically for systems running on Cloudflare Workers with service bindings, streaming dispatch, and multi-executor pipelines.

## Why

Existing eval frameworks (OpenAI Evals, lm-evaluation-harness, Promptfoo) assume Python runtimes or synchronous REST APIs. They don't model:

- Service binding invocation (zero-HTTP classification)
- Multi-executor dispatch pipelines
- Sub-50ms CPU budgets on Workers

This repo provides the dataset format, the runner, and evaluation receipts. It includes one example adapter, [`classify-cast`](packages/evals/adapters/classify-cast), which is not part of the npm package. Write your own adapter as a function that takes an input and returns a promise of the output.

## Packages

| Package | Description |
|---|---|
| [`@stackbilt/evals`](https://www.npmjs.com/package/@stackbilt/evals) | Core schemas (Zod), async runner, evaluation receipts, graded-run mapping |

See the [changelog](CHANGELOG.md) for breaking changes and upgrade notes.

## Dataset format

`.jsonl` — one `EvalCase` per line:

```json
{"id":"11111111-1111-4111-8111-111111111111","input":"user message","expected":"intent_class"}
```

`id` must be a UUID. `expected` may be any JSON value. Classification datasets usually store a
string label; structured-output datasets can store objects or arrays.

## Quick start

```bash
npm install @stackbilt/evals
```

The exported schemas are Zod 4 schemas (Zod 3 in 0.2.2 and earlier).

The package imports Node's `crypto`, `fs` and `readline`. On Cloudflare Workers, turn on the
`nodejs_compat` flag and use a compatibility date of 2024-09-23 or later. There, pass
`loadDataset` an array of JSON lines instead of a file path. Some Workers runtimes can end a
file stream without yielding any lines.

On any runtime, `loadDataset(path)` skips blank lines and throws if no cases were read.
This includes empty and whitespace-only files on Node. If you intend to load zero cases,
pass `[]` instead.

```typescript
import { loadDataset, runEval, exactMatch } from '@stackbilt/evals';

const dataset = await loadDataset('./datasets/classify-cast.jsonl');

const report = await runEval(
  dataset,
  async (input) => myClassifier(input),  // your target
  'classify-cast',
  { runner: 'classify-cast@1.37.0', scorer: exactMatch }
);

console.log(`Accuracy: ${(report.summary.accuracy * 100).toFixed(1)}%`);
console.log(`p50: ${report.summary.p50_latency_ms}ms`);
```

## Structured outputs

Targets can return typed objects, and scorers can return metric details in
addition to pass/fail.

```typescript
import { runEval, type EvalCase, type ScorerResult } from '@stackbilt/evals';

type Plan = {
  meals: string[];
  shoppingList: string[];
};

const dataset: EvalCase<Plan>[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    input: 'make a simple plan',
    expected: { meals: ['oats'], shoppingList: ['oats'] },
  },
];

const report = await runEval(dataset, async (): Promise<Plan> => {
  return { meals: ['oats'], shoppingList: ['oats', 'berries'] };
}, 'synthetic-plan', {
  scorer: (c, actual): ScorerResult => {
    const shoppingCoverage =
      c.expected.shoppingList.filter((item) => actual.shoppingList.includes(item)).length /
      c.expected.shoppingList.length;

    return {
      passed: shoppingCoverage >= 1,
      metrics: { shopping_coverage: shoppingCoverage },
    };
  },
});

console.log(report.summary.pass_rate);
console.log(report.summary.metrics?.shopping_coverage?.avg);
```

## Evaluation receipts

An eval result and permission to deploy are different decisions. `EvaluationReceipt v1`
binds a private run report to a public-safe aggregate, the evaluated subject, the dataset
and rubric digests, and an explicit policy gate.

```typescript
import {
  createEvaluationReceipt,
  sha256Canonical,
  toEvaluationAuditEvent,
} from '@stackbilt/evals';

const artifact = await createEvaluationReceipt(report, {
  evaluation: {
    name: 'classify-cast',
    version: '1.0.0',
    datasetDigest: await sha256Canonical(privateCases),
    rubricDigest: await sha256Canonical(privateRubric),
  },
  subject: {
    name: 'tarotscript/classify-cast',
    version: '1.42.0',
    commit: '0123456789abcdef0123456789abcdef01234567',
  },
  gate: {
    decision: 'allow',
    policy: 'no-regressions',
    reasons: ['all required cases passed'],
  },
});

// Shape-compatible with @stackbilt/audit-chain writeRecord().
const event = toEvaluationAuditEvent(artifact, {
  namespace: 'evaluation:classify-cast',
  actor: 'ci:tarotscript',
});
```

`subject.version` is any non-empty string. `subject.commit` is optional. When set, it must
be a full commit SHA: exactly 40 lowercase hex characters. Abbreviated SHAs are rejected.

The receipt digest covers `subject.commit`. Versions 0.2.2 and earlier do not know this
field, so `verifyEvaluationReceiptArtifact` returns `false` there for a valid receipt that
has it, and `toEvaluationAuditEvent` drops the commit without an error. Upgrade verifiers and
audit-event writers before you issue receipts with a commit. The [changelog](CHANGELOG.md) lists
the other compatibility limits.

Frameworks with their own report contract can bind that native report without translating
or exposing its private fields:

```typescript
import { createEvaluationReceiptFromNativeReport } from '@stackbilt/evals';

const artifact = await createEvaluationReceiptFromNativeReport(
  nativeReport,
  {
    runId,
    runner: 'my-agent-framework@2.0.0',
    startedAt,
    finishedAt,
    summary: publicAggregate,
  },
  receiptOptions,
);
```

Latency percentiles are optional in a receipt projection. Omit measurements the native
framework did not collect; do not use zero as a stand-in for unknown evidence.

The artifact contains aggregate metrics and content digests, not raw prompts, expected
outputs, or failure transcripts. Its SHA-256 digest can also be placed in a signed Trust
Bundle as `eval:<name>`, allowing the same eval evidence to be independently verified and
bound to a buyer-facing receipt.

Check a received artifact with `verifyEvaluationReceiptArtifact(artifact)`. It returns
`false` if the digest does not match the receipt, or if the artifact has an unknown field
at any level. `EvaluationReceiptArtifactSchema` rejects unknown fields too. Creating a
receipt throws if the gate, an evidence reference, or a native report's `summary` has an
unknown field.

The gate is mandatory and is never inferred from accuracy. A run can pass every case and
still be blocked because human approval, provenance, cost, or another policy condition is
missing.

## Graded run reports

`toGradedRunReport` maps a report to the shared `GradedRunReport` contract from
[`@stackbilt/contracts`](https://www.npmjs.com/package/@stackbilt/contracts). The eval
report format itself does not change.

```typescript
import { toGradedRunReport } from '@stackbilt/evals';

const graded = toGradedRunReport(report, { runName: 'classify-cast-nightly' });
```

The mapping leaves some things out, so keep the original report:

- Latency is omitted. The contract needs min, max and mean, and eval reports do not record them.
- Failures are omitted. The contract's `cases` list means every case, and eval reports keep only the failed ones.
- Accuracy and pass rate are omitted for an empty run.

`errored` and `skipped` are always 0, because eval reports have no such outcomes. The
function throws if a value does not fit the contract, such as a dataset name over 240
characters.

The output has no raw inputs or outputs, but it is not sanitized. Names and dataset paths
are copied as they are, so check them before you publish it.

## OSS/private boundary

This repository carries generic eval primitives, runner behavior, public schemas,
and synthetic examples only.

Product-specific prompts, private corpora, golden cases, benchmark evidence,
competitive outputs, and scoring weights belong in private product repos. Keep
those datasets out of this package and publish only sanitized or synthetic
fixtures here.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and the release steps.

## License

Apache-2.0
