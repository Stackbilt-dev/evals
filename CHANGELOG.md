# Changelog

Changes to `@stackbilt/evals`.

## Unreleased

### Breaking

`loadDataset(path)` now throws if the file stream yields no cases, including empty and
whitespace-only files. Pass `[]` directly to load an intentionally empty dataset.

## 0.3.0 - 2026-12-20

### Upgrade order

If you plan to set `subject.commit`, first upgrade everything that verifies receipts or
writes audit events. In 0.2.2 and earlier, `verifyEvaluationReceiptArtifact` returns `false`
for a valid receipt that has a commit, and `toEvaluationAuditEvent` drops the commit without
an error.

Receipts without a commit verify in both directions between 0.2.2 and 0.3.0, except as noted
under Breaking. 0.2.1 and earlier also reject receipts that omit latency percentiles.

### Breaking

- The exported schemas are now Zod 4 schemas, and the package depends on `zod` ^4.6.7. This
  clears GHSA-mrhx-c7xc-m3w5, which has no Zod 3 fix. (#10)
  - Now rejected: integers beyond the safe range, `Infinity` in latency percentiles or metric
    summaries, timestamps without seconds, and class instances as `metadata` or scorer
    `metrics`.
  - `runEval` throws at the end of a run if finite scorer metrics overflow when summed.
  - Validation errors follow Zod 4: use `error.issues` instead of `error.errors`. Issue codes
    and messages differ.
- Receipt schemas reject unknown fields at every level. `EvaluationReceiptArtifactSchema`,
  `verifyEvaluationReceiptArtifact` and `toEvaluationAuditEvent` used to ignore them. (#11)
- Creating a receipt throws if the gate, an evidence reference, or a native report's
  `summary` has an unknown field. These fields used to be dropped silently. (#11)

### Added

- `subject.commit` on receipts: optional, and exactly 40 lowercase hex characters when set.
  (#12)
- `toGradedRunReport`, which maps an eval report to the `GradedRunReport` contract. It adds
  `@stackbilt/contracts` as a runtime dependency. (#13)

### Fixed

- A receipt with an added or changed unknown field no longer verifies. This includes a metric
  named `__proto__`. (#11)
- `canonicalStringify` and `sha256Canonical` now cover an own `__proto__` key. Digests of
  other data are unchanged. (#11)

Receipts issued by 0.2.2 still verify, unless they contain a timestamp without seconds or an
integer beyond the safe range.

## 0.2.2 - 2026-08-23

- Latency percentiles are optional in receipts, so unmeasured latency can be left out. (#7)

## 0.2.1 - 2026-08-23

- Added `createEvaluationReceiptFromNativeReport`, which issues a receipt for a report from
  another framework without exposing its private fields. (#6)

## 0.2.0 - 2026-08-23

- First release on npm: datasets, the runner, custom scorers and evaluation receipts.
