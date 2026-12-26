import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repoRoot = resolve('.');

function runQa(args) {
  // Never replace an article's editorial review with test output.
  const temp = mkdtempSync(join(tmpdir(), 'financial-qa-'));
  const out = join(temp, 'result.json');
  const slug = args[0].replace(/^--slug=/, '');
  const review = join(repoRoot, 'public/blog', slug, 'qa.json');
  try {
    const savedReview = readFileSync(review);
    const result = spawnSync(process.execPath, ['public/blog/scripts/qa-local.mjs', ...args, '--out=' + out], {
      cwd: repoRoot, encoding: 'utf8',
    });
    assert.ifError(result.error);
    const report = JSON.parse(readFileSync(out, 'utf8'));
    assert.deepEqual(readFileSync(review), savedReview, 'QA must leave the saved review intact');
    assert.equal(report.slug, slug);
    assert.equal(report.pass, result.status === 0);
    return result;
  } finally {
    rmSync(temp, {recursive: true, force: true});
  }
}

test('qa-local blocks unsupported IRS silver purchase reporting claims', () => {
  const result = runQa(['--slug=do-you-have-to-report-silver-coin-purchases-to-irs']);
  assert.notEqual(result.status, 0, `expected qa-local to fail, stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stderr, /financial accuracy:/);
});

test('qa-local still passes the corrected silver capital gains article', () => {
  const result = runQa(['--slug=silver-capital-gains-tax-how-it-works-in-the-us']);
  assert.equal(result.status, 0, `expected qa-local to pass, stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.match(result.stdout, /\[qa-local\] pass silver-capital-gains-tax-how-it-works-in-the-us/);
});

test('qa-local accepts positional slug arguments after the argv fix', () => {
  const result = runQa(['silver-capital-gains-tax-how-it-works-in-the-us']);
  assert.equal(result.status, 0, `expected positional slug invocation to pass, stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  assert.doesNotMatch(result.stderr, /ENOENT|usr\/local\/bin\/node/);
});
