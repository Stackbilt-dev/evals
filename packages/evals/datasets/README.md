# Datasets

Eval datasets live here as `.jsonl` files — one JSON object per line.

Each line must conform to the `EvalCase` schema:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "input": "the raw prompt or user message",
  "expected": "ground-truth label or structured JSON output",
  "metadata": {}
}
```

`expected` can be any JSON value. Classification evals usually use a string
label. Structured-output evals should use sanitized or synthetic objects and a
custom scorer in the consuming repo.

## Private and public datasets

`.jsonl` files are gitignored, because a dataset exported from a production system may contain
real user messages. Export yours to this folder to use it locally.

The exception is `packages/evals/datasets/public/`, where files are tracked by git. Put only
synthetic or sanitized datasets there, directly in that folder and not in subfolders.

Other file types are not ignored. Don't commit eval reports: they include the raw input of
failed cases.

Do not commit product prompts, recipe corpora, private golden cases, benchmark
evidence, competitive outputs, or product-specific scoring weights to this OSS
repo.
