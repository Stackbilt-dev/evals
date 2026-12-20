# Contributing to @stackbilt/evals

Thanks for your interest. Bug reports, questions and pull requests are welcome.

## Getting started

Use a current release of Node 20, 22 or 24. The test tools need at least 20.19 or 22.12.

```bash
git clone https://github.com/Stackbilt-dev/evals.git
cd evals
npm ci
npm test
```

The package is in `packages/evals`. Run the commands below from the repo root.

## Checks

CI runs these on Node 20 and 22, and they must pass:

```bash
npm ci
npm test
npm run build
npm audit --audit-level=high
```

`npm run build` also type-checks `src`, but not the tests or the adapters.

## Pull requests

1. Open a branch from `main`, with one logical change per pull request.
2. For a bug fix, add a test that fails without the fix.
3. If behaviour changes, update `README.md` and add an entry to `CHANGELOG.md`.
4. Explain why the change is needed, and call out anything that breaks existing callers.

Take extra care with receipts. A change to a receipt schema or to `canonicalStringify` can stop
existing receipts from verifying. `compat.test.ts` checks a receipt issued by 0.2.2; don't edit
that receipt to make a test pass.

## Data

This is a public repo. Use only synthetic or sanitized data in issues, tests and datasets. See
[OSS/private boundary](README.md#ossprivate-boundary).

## Releasing (maintainers)

1. Merge a pull request that updates the version and `CHANGELOG.md`.
2. Check out the merge commit in a clean checkout, then run `npm ci`, `npm test` and
   `npm run build`.
3. In `packages/evals`, run `npm pack --dry-run` and check the file list. Expect `package.json` and a
   `.js` and `.d.ts` file in `dist/` for each source module. The README, changelog and license
   are not included yet ([#16](https://github.com/Stackbilt-dev/evals/issues/16)).
   Publishing does not build for you, so without step 2 it can ship an empty or old package
   ([#15](https://github.com/Stackbilt-dev/evals/issues/15)).
4. Run `npm publish` there, then tag the commit and create a GitHub release.

While the version is below 1.0, a breaking change needs a new minor version.

## License

By contributing, you agree that your contributions are licensed under the Apache License 2.0.
