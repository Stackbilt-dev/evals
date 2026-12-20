import { describe, expect, it } from 'vitest';
import { createEvaluationReceipt, verifyEvaluationReceiptArtifact } from './receipt.js';
import type { EvaluationReceiptArtifact } from './receipt.js';
import { runEval } from './runner.js';
import { EvalCaseSchema, EvalRunReportSchema } from './types.js';

// Inputs accepted by the zod 3 releases (<= 0.2.2) that a mechanical zod 4
// upgrade would reject: z.string().uuid() became RFC 9562-strict, and a missing
// key no longer satisfies a bare z.unknown().
describe('compatibility with data produced by 0.2.2', () => {
  // UUID-shaped, but with a version and variant nibble RFC 9562 does not allow.
  const legacyId = 'aaaaaaaa-aaaa-0aaa-1aaa-aaaaaaaaaaaa';

  it('accepts UUID-shaped ids that are not RFC 9562 compliant', () => {
    expect(EvalCaseSchema.safeParse({ id: legacyId, input: 'hi', expected: 'x' }).success).toBe(true);
    expect(EvalCaseSchema.safeParse({ id: 'not-a-uuid', input: 'hi', expected: 'x' }).success).toBe(false);
  });

  it('re-parses and receipts a saved report whose target returned undefined', async () => {
    const report = await runEval<string | undefined, string>(
      [{ id: legacyId, input: 'hi', expected: 'x' }],
      async () => undefined,
      'synthetic',
    );
    const saved = JSON.parse(JSON.stringify(report));
    expect(saved.failures[0]).not.toHaveProperty('actual');

    expect(EvalRunReportSchema.safeParse(saved).success).toBe(true);

    const { expected: _expected, ...withoutExpected } = saved.failures[0];
    expect(EvalRunReportSchema.safeParse({ ...saved, failures: [withoutExpected] }).success).toBe(true);
    const artifact = await createEvaluationReceipt({ ...saved, run_id: legacyId }, {
      evaluation: { name: 'synthetic', datasetDigest: 'a'.repeat(64) },
      subject: { name: 'target', version: '1.0.0' },
      gate: { decision: 'block', policy: 'no-regressions', reasons: [] },
      receiptId: legacyId,
    });
    expect(await verifyEvaluationReceiptArtifact(artifact)).toBe(true);
  });

  it('verifies a receipt issued by 0.2.2', async () => {
    expect(await verifyEvaluationReceiptArtifact(RECEIPT_FROM_0_2_2)).toBe(true);
  });
});

/** Literal output of createEvaluationReceipt in the published 0.2.2 package. */
const RECEIPT_FROM_0_2_2 = {
  receipt: {
    schema_version: 'evaluation-receipt.v1',
    receipt_id: '22222222-2222-4222-8222-222222222222',
    issued_at: '2026-08-23T12:00:00.000Z',
    evaluation: {
      name: 'synthetic',
      version: '1.0.0',
      dataset_digest: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      rubric_digest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    },
    subject: {
      name: 'target',
      version: '1.42.0',
      artifact_digest: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    },
    report: {
      run_id: '11111111-1111-4111-8111-111111111111',
      digest: 'cb9ad31531b2c72b35dd0d47e41e08a6163b6f33cf7fa8b4a6d947cccd316bc2',
      started_at: '2026-08-23T12:00:00.000Z',
      finished_at: '2026-08-23T12:00:00.000Z',
      summary: {
        total: 2,
        passed: 1,
        failed: 1,
        accuracy: 0.5,
        pass_rate: 0.5,
        p50_latency_ms: 1,
        p90_latency_ms: 2,
        p95_latency_ms: 2,
        metrics: {
          coverage: {
            count: 2,
            sum: 1.5,
            avg: 0.75,
            min: 0.5,
            max: 1,
          },
        },
      },
    },
    runner: 'synthetic@1.0.0',
    gate: {
      decision: 'review',
      policy: 'no-regressions',
      reasons: [
        'one case failed',
      ],
    },
    evidence_refs: [
      {
        kind: 'ci-run',
        uri: 'https://example.com/run/1',
        digest: 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      },
    ],
  },
  digest: '400f757aee4d6678560f7ecc21ab7e1505611c269187087409c6fb1b0ae604fe',
} satisfies EvaluationReceiptArtifact;
