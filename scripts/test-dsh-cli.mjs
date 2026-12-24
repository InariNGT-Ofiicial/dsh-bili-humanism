// Real official CLI/profile installation and agent loop. Synthetic adapter, no external requests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const root = process.cwd();
const hostRoot = path.resolve(process.env.DSH_HOST_MODULE_ROOT || 'work/dsh-host');
const pluginVersion = JSON.parse(fs.readFileSync('package.json')).version;
const pkg = path.resolve(process.env.DSH_TEST_PACKAGE_TGZ || `outputs/compat-candidate/dsh-bili-humanism-${pluginVersion}.tgz`);
const expected = path.resolve(process.env.DSH_TEST_PLUGIN_ROOT || '.');
const cliPackage = path.join(hostRoot, 'node_modules/@deepseek-ai/dsh/package.json');
const host = JSON.parse(fs.readFileSync(cliPackage)).version;
assert.ok(['0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5'].includes(host));
if (process.env.DSH_TEST_VERSION) assert.equal(host, process.env.DSH_TEST_VERSION);
const cli = path.join(path.dirname(cliPackage), 'lib/bin.js');
const pnpmVersion = JSON.parse(fs.readFileSync(path.join(hostRoot, 'node_modules/pnpm/package.json'))).version;
assert.equal(pnpmVersion, '11.25.0', 'Use the pinned isolated package manager');
fs.mkdirSync('work/host-tests', { recursive: true });
const work = fs.mkdtempSync(path.resolve('work/host-tests/cli-'));
const home = path.join(work, 'home'), workspace = path.join(work, 'workspace');
fs.mkdirSync(workspace);
const denyNetwork = path.join(work, 'deny-network.mjs');
fs.writeFileSync(denyNetwork, `globalThis.__personalityTriggerNetworkCalls = 0;
globalThis.fetch = async () => { globalThis.__personalityTriggerNetworkCalls++; throw new Error('SYNTHETIC_ACCEPTANCE_NETWORK_FORBIDDEN'); };\n`);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('BILI_HUMANISM_') && !['NODE_OPTIONS', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'].includes(k)));
Object.assign(env, { DSH_HOME: home, DSH_AGENTS_HOME: path.join(work, 'agents'),
  PATH: [path.join(hostRoot, 'node_modules/.bin'), path.dirname(process.execPath), process.env.PATH].join(path.delimiter),
  COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', npm_config_ignore_scripts: 'true',
  DSH_TEST_HOST_ANCHOR: path.join(hostRoot, 'host-test.mjs'),
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
async function run(args, label, extra = {}) {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd: workspace, env: { ...env, ...extra }, timeout: 100000, windowsHide: true });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    // SDK profiles consume JSON-RPC on stdin. Keep this pipe open until the proof plugin exits.
    child.on('close', status => resolve({ status, output }));
  });
  fs.writeFileSync(path.join(work, label + '.log'), result.output);
  if (result.status !== 0 && label === 'install') {
    const logs = path.join(home, 'profiles/sdk/.plugin-manager/logs');
    for (const entry of fs.existsSync(logs) ? fs.readdirSync(logs) : []) {
      const file = path.join(logs, entry, 'pnpm.log');
      if (fs.existsSync(file)) result.output += '\n' + fs.readFileSync(file, 'utf8').slice(-5000);
    }
  }
  assert.equal(result.status, 0, `${label}: ${result.output.slice(-10000)}`);
}
await run(['plugin', '--profile', 'sdk', 'add', '--offline', '--ignore-scripts', pkg], 'install');
const installed = path.join(home, 'profiles/sdk/node_modules/dsh-bili-humanism');
assert.notEqual(fs.realpathSync(installed), fs.realpathSync(expected), 'Installed artifact must not link the development source');
const listing = spawnSync('tar', ['-tzf', pkg], { encoding: 'utf8', windowsHide: true });
assert.equal(listing.status, 0, listing.stderr);
const files = listing.stdout.trim().split(/\r?\n/).filter(p => !p.endsWith('/')).map(p => p.replace(/^package\//, ''));
assert.ok(files.length > 40);
for (const file of files) {
  assert.ok(!file.includes('..') && !path.isAbsolute(file));
  assert.deepEqual(fs.readFileSync(path.join(installed, file)), fs.readFileSync(path.join(expected, file)), `Installed bytes differ: ${file}`);
}
await run(['--profile', 'sdk', '--dump-config'], 'config', { NODE_OPTIONS: '--import=' + pathToFileURL(denyNetwork).href });
assert.ok(!fs.existsSync(path.join(home, 'profiles/sdk/compatibility.json')), 'No compatibility exemptions');
const scenarios = [];
for (const mode of ['ask', 'skip', 'off', 'learning-off', 'answer-shadow']) {
  const data = path.join(work, 'data-' + mode), resultFile = path.join(work, mode + '.json');
  const patch = path.join(work, mode + '.patch.yml');
  fs.writeFileSync(patch, JSON.stringify([
    { id: 'bili-humanism', config: { dataDir: data, enableDailyFetching: false,
      enablePersonalityLearning: mode !== 'learning-off', enablePostViewingQuestions: mode !== 'off', enablePersonalityShadow: mode === 'answer-shadow' } },
    { insert: [{ id: 'compat-session-proof', name: pathToFileURL(path.join(root, 'scripts/test-dsh-session-probe.mjs')).href }] },
  ]));
  await run(['--profile', 'sdk', '--patch', patch], mode, {
    NODE_OPTIONS: '--import=' + pathToFileURL(denyNetwork).href,
    QUESTION_PACKAGE: pathToFileURL(installed).href, QUESTION_DATA: data, QUESTION_MODE: mode, QUESTION_RESULT: resultFile,
  });
  const result = JSON.parse(fs.readFileSync(resultFile));
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.equal(result.realModelCalls, 0); assert.equal(result.platformRequests, 0); assert.equal(result.platformWrites, 0);
  scenarios.push(result);
}
const report = { passed: true, commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), host, platform: os.platform(), node: process.version, pnpm: pnpmVersion,
  tarball_sha256: createHash('sha256').update(fs.readFileSync(pkg)).digest('hex'), installed_files_verified: files.length,
  source_link_used: false, compatibility_exemptions_used: false, production_profile_modified: false,
  real_model_calls: 0, live_platform_requests: 0, live_platform_writes: 0, scenarios };
fs.mkdirSync('outputs', { recursive: true });
fs.writeFileSync(`outputs/dsh-cli-${host}-acceptance.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, host, scenarios: scenarios.length, files: files.length, tarball_sha256: report.tarball_sha256 }));
