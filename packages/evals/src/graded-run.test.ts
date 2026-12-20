import { GradedRunMetricSummarySchema, GradedRunReportSchema } from '@stackbilt/contracts';
import { describe, expect, it } from 'vitest';
import { toGradedRunReport } from './graded-run.js';
import { runEval } from './runner.js';
import { EvalRunReportSchema, MetricSummarySchema } from './types.js';
import type { EvalCase, EvalRunReport } from './types.js';

const cases: EvalCase<string>[] = [
  { id: '11111111-1111-4111-8111-111111111111', input: 'private input one', expected: 'sales' },
  { id: '22222222-2222-4222-8222-222222222222', input: 'private input two', expected: 'support' },
  { id: '33333333-3333-4333-8333-333333333333', input: 'private input three', expected: 'sales' },
  { id: '44444444-4444-4444-8444-444444444444', input: 'private input four', expected: 'sales' },
];

/** Three of four cases pass; coverage is 1 for a pass and 0.5 for the failure. */
const runWithFailureAndMetrics = () =>
  runEval<string, string>(cases, async () => 'sales', 'synthetic-classify', {
    runner: 'synthetic@1.0.0',
    scorer: (c, actual) => ({
      passed: c.expected === actual,
      metrics: { coverage: c.expected === actual ? 1 : 0.5 },
      reason: 'private reason',
    }),
  });

/** Asserts the output is valid and that validating it changes nothing. */
function expectCanonical(output: unknown) {
  expect(GradedRunReportSchema.parse(output)).toStrictEqual(output);
}

describe('toGradedRunReport', () => {
  it('maps a run with failures and metrics', async () => {
    const report = await runWithFailureAndMetrics();
    const graded = toGradedRunReport(report, { runName: 'nightly' });

    expectCanonical(graded);
    // Strict equality: also proves latency and cases are absent, not undefined.
    expect(graded).toStrictEqual({
      schemaVersion: 'graded-run-report.v1',
      run: {
        runId: report.run_id,
        runName: 'nightly',
        runner: 'synthetic@1.0.0',
        dataset: 'synthetic-classify',
        startedAt: report.started_at,
        finishedAt: report.finished_at,
        generatedAt: report.finished_at,
      },
      counts: { total: 4, passed: 3, failed: 1, errored: 0, skipped: 0 },
      accuracy: 0.75,
      passRate: 0.75,
      metrics: { coverage: { count: 4, sum: 3.5, avg: 0.875, min: 0.5, max: 1 } },
    });
  });

  it('keeps fields that runEval happens to set to the same value apart', async () => {
    const report = await runWithFailureAndMetrics();
    const graded = toGradedRunReport({
      ...report,
      started_at: '2026-01-01T00:00:00.000Z',
      finished_at: '2026-01-01T00:05:00.000Z',
      summary: { ...report.summary, accuracy: 0.6, pass_rate: 0.75 },
    }, { runName: 'nightly' });

    expect(graded).toMatchObject({
      run: {
        startedAt: '2026-01-01T00:00:00.000Z',
        finishedAt: '2026-01-01T00:05:00.000Z',
        generatedAt: '2026-01-01T00:05:00.000Z',
      },
      accuracy: 0.6,
      passRate: 0.75,
    });
  });

  it('carries no case content', async () => {
    const report = await runWithFailureAndMetrics();
    expect(JSON.stringify(report)).toContain('private');
    expect(JSON.stringify(toGradedRunReport(report, { runName: 'nightly' }))).not.toContain('private');
  });

  it('omits rates and metrics for an empty dataset', async () => {
    const report = await runEval([], async () => 'x', 'empty');
    // runEval records 0 here, but no rate was measured.
    expect(report.summary.accuracy).toBe(0);

    const graded = toGradedRunReport(report, { runName: 'nightly' });
    expectCanonical(graded);
    expect(graded.counts).toEqual({ total: 0, passed: 0, failed: 0, errored: 0, skipped: 0 });
    for (const key of ['accuracy', 'passRate', 'metrics', 'latency', 'cases']) {
      expect(graded).not.toHaveProperty(key);
    }
  });

  it('keeps a measured rate of zero when the target returned undefined', async () => {
    const report = await runEval<string | undefined, string>(
      cases.slice(0, 1), async () => undefined, 'synthetic',
    );
    const graded = toGradedRunReport(report, { runName: 'nightly' });

    expectCanonical(graded);
    expect(graded.counts).toEqual({ total: 1, passed: 0, failed: 1, errored: 0, skipped: 0 });
    expect(graded.accuracy).toBe(0);
    expect(graded.passRate).toBe(0);

    // The undefined output is dropped from saved JSON; the mapping is the same.
    const saved = JSON.parse(JSON.stringify(report)) as EvalRunReport;
    expect(toGradedRunReport(saved, { runName: 'nightly' })).toStrictEqual(graded);
  });

  it('accepts names at the canonical limits and throws beyond them', async () => {
    const report = await runWithFailureAndMetrics();
    const map = (dataset: string, runner: string, runName: string) =>
      toGradedRunReport({ ...report, dataset, runner }, { runName });

    expect(map('d'.repeat(240), 'r'.repeat(120), 'n'.repeat(120)).run).toMatchObject({
      dataset: 'd'.repeat(240), runner: 'r'.repeat(120), runName: 'n'.repeat(120),
    });
    expect(() => map('d'.repeat(241), 'r', 'n')).toThrow(/dataset/);
    expect(() => map('d', 'r'.repeat(121), 'n')).toThrow(/runner/);
    expect(() => map('d', 'r', 'n'.repeat(121))).toThrow(/runName/);
    expect(() => map('', 'r', 'n')).toThrow(/dataset/);
  });

  it('throws a ZodError for a source that is not an EvalRunReport', async () => {
    const { summary: _summary, ...withoutSummary } = await runWithFailureAndMetrics();
    expect(() => toGradedRunReport(withoutSummary as EvalRunReport, { runName: 'nightly' }))
      .toThrow(expect.objectContaining({ issues: [expect.objectContaining({ path: ['summary'] })] }));
  });

  it('throws when counts do not add up instead of calling the rest skipped', async () => {
    const report = await runWithFailureAndMetrics();
    const summary = { ...report.summary, total: 5 };
    expect(EvalRunReportSchema.safeParse({ ...report, summary }).success).toBe(true);
    expect(() => toGradedRunReport({ ...report, summary }, { runName: 'nightly' })).toThrow(/total must equal/);
  });

  it('throws for a legacy run id the contract does not accept', async () => {
    const report = await runWithFailureAndMetrics();
    const run_id = 'aaaaaaaa-aaaa-0aaa-1aaa-aaaaaaaaaaaa';
    expect(EvalRunReportSchema.safeParse({ ...report, run_id }).success).toBe(true);
    expect(() => toGradedRunReport({ ...report, run_id }, { runName: 'nightly' })).toThrow(/runId/);
  });
});

// An optional field added to either schema would still validate, so the adapter
// could silently ignore it. If one of these fails, decide how toGradedRunReport
// should treat the new field, then update the list.
describe('schema drift', () => {
  const keys = (schema: { shape: object }) => Object.keys(schema.shape).sort();

  it('knows every EvalRunReport field', () => {
    expect(keys(EvalRunReportSchema)).toEqual(
      ['dataset', 'failures', 'finished_at', 'run_id', 'runner', 'started_at', 'summary'],
    );
    expect(keys(EvalRunReportSchema.shape.summary)).toEqual([
      'accuracy', 'failed', 'metrics', 'p50_latency_ms', 'p90_latency_ms', 'p95_latency_ms',
      'pass_rate', 'passed', 'total',
    ]);
  });

  it('knows every GradedRunReport field', () => {
    const { run, counts, latency } = GradedRunReportSchema.shape;
    expect(keys(GradedRunReportSchema)).toEqual(
      ['accuracy', 'cases', 'counts', 'latency', 'metrics', 'passRate', 'run', 'schemaVersion'],
    );
    expect(keys(run)).toEqual([
      'dataset', 'environment', 'finishedAt', 'generatedAt', 'runId', 'runName', 'runVersion',
      'runner', 'startedAt',
    ]);
    expect(keys(counts)).toEqual(['errored', 'failed', 'passed', 'skipped', 'total']);
    expect(keys(latency.unwrap())).toEqual(['max', 'mean', 'min', 'p50', 'p90', 'p95', 'p99', 'unit']);
  });

  it('still cannot fill the canonical latency block from recorded percentiles', () => {
    const latency = { unit: 'ms', p50: 1, p90: 2, p95: 3 };
    const result = GradedRunReportSchema.shape.latency.safeParse(latency);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(['min', 'max', 'mean']);
  });

  it('uses the same metric summary fields on both sides', () => {
    expect(keys(MetricSummarySchema)).toEqual(keys(GradedRunMetricSummarySchema));
  });
});
