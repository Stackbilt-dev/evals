import { describe, expect, it } from 'vitest';
import {
  EvaluationReceiptArtifactSchema,
  canonicalStringify,
  createEvaluationReceipt,
  createEvaluationReceiptFromNativeReport,
  sha256Canonical,
  toEvaluationAuditEvent,
  verifyEvaluationReceiptArtifact,
} from './receipt.js';
import type { EvaluationReceiptArtifact } from './receipt.js';
import type { EvalRunReport } from './types.js';

const digest = (character: string) => character.repeat(64);

function report(): EvalRunReport {
  return {
    run_id: '11111111-1111-4111-8111-111111111111',
    dataset: 'intent-classify',
    runner: 'tarotscript@1.0.0',
    started_at: '2026-08-23T12:00:00.000Z',
    finished_at: '2026-08-23T12:00:01.000Z',
    summary: {
      total: 10,
      passed: 10,
      failed: 0,
      accuracy: 1,
      pass_rate: 1,
      p50_latency_ms: 4,
      p90_latency_ms: 7,
      p95_latency_ms: 8,
    },
    failures: [],
  };
}

const options = {
  evaluation: { name: 'intent-classify', version: '1.0.0', datasetDigest: digest('a') },
  subject: { name: 'tarotscript/classify-cast', version: '1.42.0', artifactDigest: digest('b') },
  gate: { decision: 'allow' as const, policy: 'no-regressions', reasons: ['all cases passed'] },
  receiptId: '22222222-2222-4222-8222-222222222222',
  issuedAt: '2026-08-23T12:00:02.000Z',
};

/** An artifact that populates every object level, including the optional ones. */
function fullArtifact(): Promise<EvaluationReceiptArtifact> {
  const base = report();
  return createEvaluationReceipt(
    {
      ...base,
      summary: { ...base.summary, metrics: { coverage: { count: 1, sum: 1, avg: 1, min: 1, max: 1 } } },
    },
    { ...options, evidenceRefs: [{ kind: 'ci-run', uri: 'https://example.com/run/1' }] },
  );
}

/** Add an own key (even `__proto__`) at a path, then round-trip through JSON as a received artifact would. */
function withKey(artifact: EvaluationReceiptArtifact, path: Array<string | number>, key: string, value: unknown) {
  const copy: unknown = structuredClone(artifact);
  const target = path.reduce<any>((current, step) => current[step], copy);
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
  return JSON.parse(JSON.stringify(copy)) as EvaluationReceiptArtifact;
}

/** How downstream consumers verify: parse with the exported schema, then verify the parsed data. */
async function parseThenVerify(raw: unknown): Promise<boolean> {
  const parsed = EvaluationReceiptArtifactSchema.safeParse(raw);
  return parsed.success && verifyEvaluationReceiptArtifact(parsed.data);
}

describe('evaluation receipts', () => {
  it('canonicalizes object keys while preserving array order', () => {
    expect(canonicalStringify({ z: 1, a: { y: 2, b: 3 }, list: ['b', 'a'] }))
      .toBe('{"a":{"b":3,"y":2},"list":["b","a"],"z":1}');
  });

  it('creates a deterministic public-safe artifact', async () => {
    const first = await createEvaluationReceipt(report(), options);
    const second = await createEvaluationReceipt(report(), options);

    expect(first).toEqual(second);
    expect(first.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(first.receipt.report.summary.total).toBe(10);
    expect(first.receipt).not.toHaveProperty('failures');
    expect(first.receipt.report).not.toHaveProperty('failures');
    expect(await verifyEvaluationReceiptArtifact(first)).toBe(true);
  });

  it('detects receipt tampering', async () => {
    const artifact = await createEvaluationReceipt(report(), options);
    const tampered = structuredClone(artifact);
    tampered.receipt.gate.decision = 'block';

    expect(await verifyEvaluationReceiptArtifact(tampered)).toBe(false);
  });

  it('binds a framework-native report without publishing its private fields', async () => {
    const nativeReport = {
      evalName: 'intent-classify',
      timestamp: '2026-08-23T12:00:00.000Z',
      scores: [{ caseId: 'private-case', transcript: 'do not publish' }],
    };
    const artifact = await createEvaluationReceiptFromNativeReport(nativeReport, {
      runId: report().run_id,
      runner: 'tarotscript@1.0.0',
      startedAt: report().started_at,
      finishedAt: report().finished_at,
      summary: report().summary,
    }, options);

    expect(artifact.receipt.report.digest).toBe(await sha256Canonical(nativeReport));
    expect(JSON.stringify(artifact)).not.toContain('private-case');
    expect(JSON.stringify(artifact)).not.toContain('do not publish');

    const changed = await createEvaluationReceiptFromNativeReport(
      { ...nativeReport, timestamp: '2026-08-23T12:00:03.000Z' },
      {
        runId: report().run_id,
        runner: 'tarotscript@1.0.0',
        startedAt: report().started_at,
        finishedAt: report().finished_at,
        summary: report().summary,
      },
      options,
    );
    expect(changed.receipt.report.digest).not.toBe(artifact.receipt.report.digest);
  });

  it('omits latency rather than fabricating unmeasured percentiles', async () => {
    const { p50_latency_ms, p90_latency_ms, p95_latency_ms, ...summaryWithoutLatency } = report().summary;
    const artifact = await createEvaluationReceiptFromNativeReport(
      { framework: 'native', result: 'pass' },
      {
        runId: report().run_id,
        runner: 'native-framework@1.0.0',
        startedAt: report().started_at,
        finishedAt: report().finished_at,
        summary: summaryWithoutLatency,
      },
      options,
    );

    expect(artifact.receipt.report.summary).not.toHaveProperty('p50_latency_ms');
    expect(p50_latency_ms + p90_latency_ms + p95_latency_ms).toBeGreaterThan(0);
  });

  it('keeps the deployment gate explicit rather than deriving it from pass rate', async () => {
    const blocked = await createEvaluationReceipt(report(), {
      ...options,
      gate: { decision: 'block', policy: 'human-approval-required', reasons: ['approval absent'] },
    });

    expect(blocked.receipt.report.summary.pass_rate).toBe(1);
    expect(blocked.receipt.gate.decision).toBe('block');
  });

  it('projects a shape-compatible audit-chain event without raw cases', async () => {
    const artifact = await createEvaluationReceipt(report(), options);
    const event = toEvaluationAuditEvent(artifact, {
      namespace: 'evaluation:intent-classify',
      actor: 'ci:tarotscript',
    });

    expect(event.event_type).toBe('evaluation.receipt.issued');
    expect(event.payload.receipt_digest).toBe(artifact.digest);
    expect(event.payload).not.toHaveProperty('failures');
    expect(await sha256Canonical(artifact.receipt)).toBe(artifact.digest);
  });
});

describe('unknown fields', () => {
  const levels: Array<[string, Array<string | number>]> = [
    ['artifact', []],
    ['receipt', ['receipt']],
    ['evaluation', ['receipt', 'evaluation']],
    ['subject', ['receipt', 'subject']],
    ['report', ['receipt', 'report']],
    ['report.summary', ['receipt', 'report', 'summary']],
    ['metrics entry', ['receipt', 'report', 'summary', 'metrics', 'coverage']],
    ['gate', ['receipt', 'gate']],
    ['evidence_refs item', ['receipt', 'evidence_refs', 0]],
  ];
  const cases = levels.flatMap(([level, path]) =>
    ['claim', '__proto__', 'constructor', 'prototype'].map((key) => ({ level, path, key })));

  it('verifies the untouched artifact both ways', async () => {
    const artifact = JSON.parse(JSON.stringify(await fullArtifact()));
    expect(await verifyEvaluationReceiptArtifact(artifact)).toBe(true);
    expect(await parseThenVerify(artifact)).toBe(true);
  });

  it('rejects an added claim whatever its value (issue #8)', async () => {
    const artifact = await createEvaluationReceipt(report(), options);
    for (const exit_code of [0, 1]) {
      const claimed = { ...artifact, claim: { exit_code } };
      expect(await verifyEvaluationReceiptArtifact(claimed)).toBe(false);
      expect(await parseThenVerify(claimed)).toBe(false);
    }
  });

  it.each(cases)('verify rejects $key on $level', async ({ path, key }) => {
    const raw = withKey(await fullArtifact(), path, key, { exit_code: 0 });
    expect(await verifyEvaluationReceiptArtifact(raw)).toBe(false);
  });

  it.each(cases)('the exported schema rejects $key on $level', async ({ path, key }) => {
    const raw = withKey(await fullArtifact(), path, key, { exit_code: 0 });
    expect(await parseThenVerify(raw)).toBe(false);
    expect(EvaluationReceiptArtifactSchema.safeParse(raw).error?.issues)
      .toMatchObject([{ code: 'unrecognized_keys', keys: [key], path }]);
  });

  // Metric names are free-form, so an added one is caught by the digest. zod
  // drops a `__proto__` name from records, which would hide it from the digest.
  it.each(['added', '__proto__', 'constructor', 'prototype'])('rejects an added metric named %s', async (name) => {
    const raw = withKey(
      await fullArtifact(),
      ['receipt', 'report', 'summary', 'metrics'],
      name,
      { count: 1, sum: 1, avg: 1, min: 1, max: 1 },
    );
    expect(await verifyEvaluationReceiptArtifact(raw)).toBe(false);
    expect(await parseThenVerify(raw)).toBe(false);
  });

  it('still reads a private report that carries extra fields, and keeps them out of the receipt', async () => {
    const coverage = { count: 1, sum: 1, avg: 1, min: 1, max: 1 };
    const base = report();
    const extended = {
      ...base,
      note: 'private',
      summary: { ...base.summary, note: 'private', metrics: { coverage: { ...coverage, note: 'private' } } },
    };
    const artifact = await createEvaluationReceipt(extended, options);

    expect(JSON.stringify(artifact)).not.toContain('private');
    expect(artifact.receipt.report.summary.metrics).toEqual({ coverage });
    expect(await verifyEvaluationReceiptArtifact(artifact)).toBe(true);
  });

  it('refuses to issue a receipt when a gate, evidence ref or native summary has an unknown field', async () => {
    const { summary, ...rest } = report();
    const issue = (overrides: { gate?: object; evidence?: object; summary?: object }) =>
      createEvaluationReceiptFromNativeReport({ framework: 'native' }, {
        runId: rest.run_id,
        runner: rest.runner,
        startedAt: rest.started_at,
        finishedAt: rest.finished_at,
        summary: { ...summary, ...overrides.summary },
      }, {
        ...options,
        gate: { ...options.gate, ...overrides.gate },
        evidenceRefs: [{ kind: 'ci-run', uri: 'https://example.com/run/1', ...overrides.evidence }],
      });

    await expect(issue({})).resolves.toBeDefined();
    await expect(issue({ gate: { approver: 'x' } })).rejects.toThrow('approver');
    await expect(issue({ evidence: { label: 'x' } })).rejects.toThrow('label');
    await expect(issue({ summary: { skipped: 1 } })).rejects.toThrow('skipped');
  });

  it('does not project an artifact with unknown fields into an audit event', async () => {
    const raw = withKey(await fullArtifact(), ['receipt', 'gate'], 'approver', 'x');
    expect(() => toEvaluationAuditEvent(raw, { namespace: 'n', actor: 'a' })).toThrow('approver');
  });

  it('covers an own __proto__ key when hashing a native report', async () => {
    const first = JSON.parse('{"b":1,"__proto__":{"passed":true}}');
    const second = JSON.parse('{"b":1,"__proto__":{"passed":false}}');

    expect(canonicalStringify(first)).toBe('{"__proto__":{"passed":true},"b":1}');
    expect(await sha256Canonical(first)).not.toBe(await sha256Canonical(second));
  });
});

describe('subject.commit', () => {
  const commit = '0123456789abcdef0123456789abcdef01234567';
  const withCommit = (value: unknown) => ({
    ...options,
    subject: { ...options.subject, commit: value as string },
  });

  /** An artifact whose digest matches its content, so only the schema can reject it. */
  async function selfConsistentArtifact(value: unknown) {
    const { receipt } = await createEvaluationReceipt(report(), options);
    const changed = { ...receipt, subject: { ...receipt.subject, commit: value as string } };
    return { receipt: changed, digest: await sha256Canonical(changed) };
  }

  const invalid: Array<[string, unknown]> = [
    ['an abbreviated SHA', commit.slice(0, 7)],
    ['39 characters', commit.slice(0, 39)],
    ['41 characters', `${commit}0`],
    ['a 64-character SHA-256', digest('a')],
    ['uppercase hex', commit.toUpperCase()],
    ['one uppercase character', commit.replace('a', 'A')],
    ['a non-hex character', commit.replace('a', 'g')],
    ['an empty string', ''],
    ['leading whitespace', ` ${commit}`],
    ['trailing whitespace', `${commit} `],
    ['a trailing newline', `${commit}\n`],
    ['a valid SHA on one of several lines', `x\n${commit}\ny`],
    ['null', null],
  ];

  it.each(invalid)('does not create a receipt with %s', async (_name, value) => {
    await expect(createEvaluationReceipt(report(), withCommit(value)))
      .rejects.toMatchObject({ issues: [{ path: ['subject', 'commit'] }] });
  });

  it.each(invalid)('does not parse or verify an artifact with %s', async (_name, value) => {
    const artifact = await selfConsistentArtifact(value);
    expect(EvaluationReceiptArtifactSchema.safeParse(artifact).error?.issues)
      .toMatchObject([{ path: ['receipt', 'subject', 'commit'] }]);
    expect(await verifyEvaluationReceiptArtifact(artifact)).toBe(false);
    expect(() => toEvaluationAuditEvent(artifact, { namespace: 'n', actor: 'a' })).toThrow();
  });

  it('carries a full SHA into the receipt and the audit event', async () => {
    const artifact = await createEvaluationReceipt(report(), withCommit(commit));
    const subject = {
      name: 'tarotscript/classify-cast',
      version: '1.42.0',
      commit,
      artifact_digest: digest('b'),
    };

    expect(artifact.receipt.subject).toEqual(subject);
    expect(await verifyEvaluationReceiptArtifact(JSON.parse(JSON.stringify(artifact)))).toBe(true);
    expect(toEvaluationAuditEvent(artifact, { namespace: 'n', actor: 'a' }).payload.subject)
      .toEqual(subject);
  });

  it('covers the commit with the receipt digest', async () => {
    const artifact = await createEvaluationReceipt(report(), withCommit(commit));

    const changed = structuredClone(artifact);
    changed.receipt.subject.commit = 'f'.repeat(40);
    expect(await verifyEvaluationReceiptArtifact(changed)).toBe(false);

    const removed = structuredClone(artifact);
    delete removed.receipt.subject.commit;
    expect(await verifyEvaluationReceiptArtifact(removed)).toBe(false);

    const added = await createEvaluationReceipt(report(), options);
    added.receipt.subject.commit = commit;
    expect(await verifyEvaluationReceiptArtifact(added)).toBe(false);
  });

  it.each([
    ['omitted', options],
    ['undefined', withCommit(undefined)],
  ])('leaves the receipt and digest unchanged when %s', async (_name, input) => {
    const artifact = await createEvaluationReceipt(report(), input);

    expect(Object.keys(artifact.receipt.subject)).not.toContain('commit');
    // Literal digest produced for these inputs by the published 0.2.2 package.
    expect(artifact.digest).toBe('91dc3295ada702f3cae1fabf9d4a2179a068ab27ed2f0243820f7d0fe9a4161f');
  });

  it('still accepts an abbreviated SHA in subject.version', async () => {
    const artifact = await createEvaluationReceipt(report(), {
      ...options,
      subject: { ...options.subject, version: 'abc1234' },
    });
    expect(await verifyEvaluationReceiptArtifact(artifact)).toBe(true);
  });
});
