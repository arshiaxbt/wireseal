// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const read = (file) => readFileSync(file, 'utf8');
const release = read('.github/workflows/release.yml');

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wireseal-ci-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('manual and push releases resolve lightweight and annotated tags, never branch HEAD', (t) => {
  const root = scratch(t);
  const cwd = join(root, 'fixture.git');
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=CI', '-c', 'user.email=ci@example.org', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim();
  execFileSync('git', ['init', '-q', cwd]);
  git('commit', '-qm', 'release', '--allow-empty');
  const sha = git('rev-parse', 'HEAD');
  git('tag', 'v1.0.0');
  git('tag', '-a', 'v1.0.1-rc.1', '-m', 'candidate');
  git('commit', '-qm', 'later', '--allow-empty');

  // Run the actual resolver against local refs without contacting GitHub.
  const script = release.match(/id: resolve[\s\S]*?run: \|\n((?: {10}.*\n)+)/)[1];
  function resolve(tag, ref = 'refs/heads/main', eventSha = git('rev-parse', 'HEAD')) {
    const outputs = join(root, 'outputs');
    const result = spawnSync('bash', ['-c', script], {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        INPUT_TAG: tag,
        GITHUB_REF: ref,
        GITHUB_SHA: eventSha,
        GITHUB_SERVER_URL: root,
        GITHUB_REPOSITORY: 'fixture',
        GITHUB_OUTPUT: outputs,
        GITHUB_STEP_SUMMARY: '/dev/null',
      },
    });
    if (result.status === 0) {
      assert.equal(read(outputs), `tag=${tag || ref.slice('refs/tags/'.length)}\nsha=${sha}\n`);
      rmSync(outputs);
    }
    return result;
  }
  for (const tag of ['v1.0.0', 'v1.0.1-rc.1']) {
    for (const result of [resolve(tag), resolve('', 'refs/tags/' + tag, sha)]) {
      assert.equal(result.status, 0, result.stderr);
    }
  }
  for (const result of [
    resolve(''),
    resolve('main'),
    resolve('v9.9.9'),
    resolve('', 'refs/tags/v1.0.0'),
  ]) {
    assert.equal(result.status, 1);
    assert.match(result.stdout, /::error::/);
  }
});

test('release jobs use the resolved commit, including the reusable Docker build', () => {
  for (const job of ['verify', 'publish-npm', 'publish-pypi', 'github-release']) {
    const body = release.split(`\n  ${job}:\n`)[1].split(/\n  [a-z-]+:\n/)[0];
    assert.ok(body.includes('ref: ${{ needs.resolve.outputs.sha }}'), job);
  }
  assert.ok(release.includes('uses: ./.github/workflows/docker.yml'));
  assert.ok(release.includes('release_sha: ${{ needs.resolve.outputs.sha }}'));
  assert.ok(release.includes('release_tag: ${{ needs.resolve.outputs.tag }}'));
  const docker = read('.github/workflows/docker.yml');
  assert.ok(docker.includes('workflow_call:'));
  assert.ok(docker.includes('ref: ${{ inputs.release_sha || github.sha }}'));
  assert.ok(docker.includes('value=${{ env.RELEASE_TAG }}'));
});

test('release verification and publishing install from the lockfile without a restored package cache', () => {
  for (const job of ['verify', 'publish-npm']) {
    const body = release.split('\n  ' + job + ':\n')[1].split(/\n  [a-z-]+:\n/)[0];
    const setup = body.split('uses: actions/setup-node@')[1].split('\n      - ')[0];
    assert.match(setup, /^\s+package-manager-cache: false$/m, job);
    assert.doesNotMatch(body, /uses: actions\/cache|^\s+cache: (?!false$)/m, job);
    assert.match(body, /pnpm install --frozen-lockfile/, job);
  }
});

test('community summary counts attempts, flags incomplete setup and warns on empty schedules', (t) => {
  const dir = scratch(t);
  function run(gateway, groq, extra = {}) {
    return spawnSync('bash', ['.github/scripts/report-community-probes.sh'], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: join(dir, 'counts'),
        GITHUB_STEP_SUMMARY: join(dir, 'summary'),
        GITHUB_EVENT_NAME: 'schedule',
        HAS_CANARY: 'false',
        HAS_GROQ: 'false',
        HAS_VERIFIER: 'false',
        GATEWAY_OUTCOME: gateway,
        GROQ_OUTCOME: groq,
        ...extra,
      },
    });
  }
  const empty = run('skipped', 'skipped');
  assert.equal(empty.status, 0);
  assert.match(empty.stdout, /::warning::/);
  assert.equal(read(join(dir, 'counts')), 'executed=0\nskipped=2\nfailed=0\n');
  assert.equal(run('skipped', 'skipped', { GITHUB_EVENT_NAME: 'workflow_dispatch' }).status, 1);
  assert.equal(run('success', 'skipped', { HAS_GROQ: 'true' }).status, 1);
  assert.equal(run('skipped', 'success').status, 0);
  assert.match(run('success', 'skipped').stdout, /executed=1 skipped=1 failed=0/);
  const failed = run('failure', 'success');
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /executed=2 skipped=0 failed=1/);
});

test('self-hosting defaults and contribution links stay usable', () => {
  const docker = read('docker/README.md');
  assert.ok(docker.includes('docker pull ghcr.io/arshiaxbt/wireseal:latest'));
  assert.doesNotMatch(docker, /docker\.io\/arshiaxbt\/wireseal:latest/);
  assert.match(read('render.yaml'), /healthCheckPath: \/ready\s/);
  assert.ok(
    read('.github/PULL_REQUEST_TEMPLATE.md').includes(
      '[CLA.md](https://github.com/arshiaxbt/wireseal/blob/main/CLA.md)',
    ),
  );
  const bugReport = read('.github/ISSUE_TEMPLATE/bug_report.yml');
  assert.ok(
    bugReport.includes('https://github.com/arshiaxbt/wireseal/blob/main/SECURITY.md'),
  );
  assert.ok(!bugReport.includes('../../SECURITY.md'));
  for (const pkg of [
    'packages/shared',
    'packages/sdk',
    'packages/ai-sdk-provider',
    'packages/cli',
    'packages/verify-cli',
    'packages/python-sdk',
  ]) {
    assert.ok(bugReport.includes(pkg), `bug_report.yml missing ${pkg}`);
    assert.ok(
      read('.github/ISSUE_TEMPLATE/feature_request.yml').includes(pkg),
      `feature_request.yml missing ${pkg}`,
    );
    assert.ok(
      read('.github/PULL_REQUEST_TEMPLATE.md').includes(pkg),
      `PULL_REQUEST_TEMPLATE.md missing ${pkg}`,
    );
    assert.ok(read('CONTRIBUTING.md').includes(pkg), `CONTRIBUTING.md missing ${pkg}`);
    assert.ok(read('SECURITY.md').includes(pkg), `SECURITY.md missing ${pkg}`);
  }
});

test('docker latest tagging, canary observatory checks, synthetic MCP Apps, and DeepSource test globs stay aligned', () => {
  const docker = read('.github/workflows/docker.yml');
  for (const p of ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'packages/verify-cli/package.json']) {
    assert.ok(docker.includes(`'${p}'`), `docker.yml missing path ${p}`);
  }
  assert.ok(docker.includes("type=raw,value=latest,enable=${{ steps.revision.outputs.tag_latest == 'true' }}"));

  const verifyCliPkg = JSON.parse(read('packages/verify-cli/package.json'));
  const canary = read('.github/workflows/live-canary.yml');
  assert.ok(
    canary.includes(`wireseal-verify@${verifyCliPkg.version}`),
    `live-canary.yml should pin wireseal-verify@${verifyCliPkg.version}`,
  );
  assert.ok(!canary.includes('wireseal-verify@4.4.0'));
  assert.ok(canary.includes('d.generated_at') && canary.includes('d.summary') && canary.includes('d.providers.length === 0'));

  const uptime = read('.github/workflows/synthetic-uptime.yml');
  for (const uri of [
    'ui://wireseal/model-picker',
    'ui://wireseal/receipt-verifier',
    'ui://wireseal/live-observatory',
  ]) {
    assert.ok(uptime.includes(uri), `synthetic-uptime.yml missing ${uri}`);
  }
  assert.ok(uptime.includes('wireseal-jwks.json') && uptime.includes('crypto.verify'));

  const deepsource = read('.deepsource.toml');
  const excludeBlock = deepsource.split('test_patterns')[0];
  assert.ok(!excludeBlock.includes('*.test.ts') && !excludeBlock.includes('*.spec.ts'));
});
