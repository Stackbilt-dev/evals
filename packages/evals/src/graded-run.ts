import { GradedRunReportSchema } from '@stackbilt/contracts';
import type { GradedRunReport } from '@stackbilt/contracts';
import { EvalRunReportSchema } from './types.js';
import type { EvalRunReport } from './types.js';

export interface ToGradedRunReportOptions {
  /** Required by the contract (1 to 120 characters). An EvalRunReport has no equivalent. */
  runName: string;
}

/**
 * Map an eval report to the canonical GradedRunReport from @stackbilt/contracts.
 * The mapping is one-way. Keep the source report if you need what is left out:
 *
 * - Latency. The contract requires min, max and mean, which an EvalRunReport
 *   does not record, so p50, p90 and p95 are dropped with the whole block.
 * - Failures. The contract's `cases` means every evaluated case, and an
 *   EvalRunReport keeps only the failed ones.
 * - Accuracy and pass rate of an empty run. The 0 in the source report is a
 *   placeholder, not a measurement.
 *
 * `errored` and `skipped` are always 0. An EvalRunReport has neither outcome:
 * runEval rejects if a target or scorer throws, and it never skips a case.
 * A case that your target or scorer turned from an error into a failure stays
 * counted as failed.
 *
 * `generatedAt` is the source report's `finished_at`, which is when runEval
 * built the report. It is not the time of this call.
 *
 * Throws a ZodError if the contract cannot hold a value. Examples are a dataset
 * name that is empty or over 240 characters, a runner that is empty or over 120,
 * a run id that is not an RFC 9562 UUID, or counts that do not add up to the
 * total. Nothing is truncated or adjusted to fit.
 *
 * Fields an EvalRunReport does not define are ignored, so an extra error count in
 * `summary` still maps to `errored: 0`. Rates are copied without checking them
 * against the counts.
 *
 * The output has no inputs, outputs or failure details, but it is not sanitized.
 * The run name, dataset name or path, runner and metric names are copied as they
 * are. Check them before you publish the result.
 */
export function toGradedRunReport(
  rawReport: EvalRunReport,
  options: ToGradedRunReportOptions,
): GradedRunReport {
  const report = EvalRunReportSchema.parse(rawReport);
  const { total, passed, failed, accuracy, pass_rate, metrics } = report.summary;

  return GradedRunReportSchema.parse({
    schemaVersion: 'graded-run-report.v1',
    run: {
      runId: report.run_id,
      runName: options.runName,
      runner: report.runner,
      dataset: report.dataset,
      startedAt: report.started_at,
      finishedAt: report.finished_at,
      generatedAt: report.finished_at,
    },
    counts: { total, passed, failed, errored: 0, skipped: 0 },
    ...(total > 0 && { accuracy, passRate: pass_rate }),
    ...(metrics && { metrics }),
  });
}
