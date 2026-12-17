import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  ApprovalError,
  ScopeError,
  autoEngage,
  chooseBackend,
  hunterPaths,
  hunterStatus,
  loadFindings,
  normalizeEngagement,
  readEvidence,
  retestFinding,
  runHunterCommand,
  sha256,
  verifyFinding,
} from '../hunter/engine.mjs';

let usersStatus = 200;

function startFixture() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const send = (status, body, headers = {}) => {
        res.writeHead(status, { 'content-type': 'text/plain', server: 'HunterFixture/1.0', ...headers });
        res.end(body);
      };
      if (url.pathname === '/.git/HEAD') return send(200, 'ref: refs/heads/main\n');
      if (url.pathname === '/.env') return send(200, 'DB_PASSWORD=fixture-secret\n');
      if (url.pathname === '/server-status') return send(200, 'Apache Server Status\n');
      if (url.pathname === '/actuator/env') return send(200, '{"DB_PASSWORD":"fixture-secret"}\n');
      if (url.pathname === '/backup.zip') return send(200, 'PK\u0003\u0004fixture');
      if (url.pathname === '/admin') return send(403, 'forbidden');
      if (url.pathname === '/api/v1/users' && req.method === 'GET') {
        return send(usersStatus, usersStatus === 200 ? JSON.stringify([{ id: 1, email: 'fixture@example.com' }]) : '{"error":"unauthorized"}', { 'content-type': 'application/json' });
      }
      if (url.pathname === '/api/v1/users/1' && req.method === 'DELETE') return send(204, '');
      if (url.pathname === '/robots.txt') return send(200, 'User-agent: *\nDisallow:\n');
      if (url.pathname === '/sitemap.xml') return send(200, '<urlset></urlset>');
      return send(200, 'ok', {
        'access-control-allow-origin': '*',
        'access-control-allow-credentials': 'true',
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function fixtureRoot() {
  return await fs.mkdtemp(path.join(os.tmpdir(), 'hunter-engine-'));
}

function engagementFor(port) {
  return {
    id: 'ENG-FIXTURE',
    client: 'Local fixture',
    authorizationRef: 'TEST-AUTH-001',
    signer: 'OpenHands test',
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2030-01-01T00:00:00.000Z',
    targets: [{ scheme: 'http', host: '127.0.0.1', port, kind: 'web' }],
    allowedTechniques: ['recon', 'http', 'tls', 'misconfiguration', 'access-control'],
    deniedTechniques: ['exploit', 'bruteforce', 'dos', 'write', 'delete'],
    destructiveTechniques: ['exploit', 'bruteforce', 'dos', 'write', 'delete'],
    tierCeiling: 2,
    objectives: ['Find exposed files and unauthenticated data'],
    budget: { maxTasks: 20, maxDurationMs: 60_000 },
  };
}

function runtimeFor(root, approval = null) {
  return { cwd: root, signal: undefined, agent: null, callId: null, terminals: undefined, approval };
}

test('planner/worker finds, verifies, retests and reports with a dual state/evidence store', async (t) => {
  const { server, port } = await startFixture();
  t.after(() => server.close());
  usersStatus = 200;
  const root = await fixtureRoot();
  const engagement = normalizeEngagement(engagementFor(port));
  const result = await autoEngage({ root, engagement, runtime: runtimeFor(root), maxTasks: 20, verify: true, retest: true });
  assert.equal(result.state.status, 'complete');
  assert.ok(result.plan.tasks.length >= 10);
  assert.ok(result.findings.length >= 4, `expected findings, got ${result.findings.length}`);
  assert.ok(result.findings.some((finding) => finding.title === 'Git metadata exposed'));
  assert.ok(result.findings.some((finding) => finding.title === 'Environment file exposed'));
  assert.ok(result.findings.some((finding) => finding.title === 'Unauthenticated API returns user data'));
  assert.ok(result.findings.every((finding) => finding.status === 'verified'));
  assert.ok(result.findings.every((finding) => finding.retest?.status === 'passed'));
  assert.ok(result.facts.length > 0);
  const paths = hunterPaths(root);
  for (const file of [paths.engagement, paths.plan, paths.state, paths.facts, paths.findings, paths.findingsLog, paths.report]) {
    await fs.access(file);
  }
  const report = await fs.readFile(paths.report, 'utf8');
  assert.match(report, /## Findings/);
  assert.match(report, /Git metadata exposed/);
  const evidence = await readEvidence(root, result.findings[0].evidenceId);
  assert.equal(evidence.meta.sha256.stdout, sha256(evidence.stdout));
  assert.equal(evidence.meta.sha256.stderr, sha256(evidence.stderr));
  const status = await hunterStatus(root);
  assert.equal(status.state.status, 'complete');
  assert.ok(status.evidence >= result.findings.length);
});

test('scope gate denies an out-of-scope target and logs the attempt', async (t) => {
  const { server, port } = await startFixture();
  t.after(() => server.close());
  const root = await fixtureRoot();
  const engagement = normalizeEngagement(engagementFor(port));
  await assert.rejects(
    () => runHunterCommand({
      root,
      engagement,
      target: 'http://127.0.0.1:1',
      technique: 'http',
      request: { url: 'http://127.0.0.1:1/' },
      runtime: runtimeFor(root),
    }),
    (error) => error instanceof ScopeError && error.code === 'SCOPE_DENIED',
  );
  const log = await fs.readFile(hunterPaths(root).outOfScope, 'utf8');
  assert.match(log, /out of scope/);
});

test('destructive actions fail closed without approval and run only with allowed-once', async (t) => {
  const { server, port } = await startFixture();
  t.after(() => server.close());
  const root = await fixtureRoot();
  const engagement = normalizeEngagement(engagementFor(port));
  const request = { url: `http://127.0.0.1:${port}/api/v1/users/1`, method: 'DELETE' };
  await assert.rejects(
    () => runHunterCommand({
      root,
      engagement,
      target: request.url,
      technique: 'http',
      request,
      destructive: true,
      runtime: runtimeFor(root),
    }),
    (error) => error instanceof ApprovalError && error.code === 'APPROVAL_DENIED',
  );
  await assert.rejects(
    () => runHunterCommand({
      root,
      engagement,
      target: request.url,
      technique: 'http',
      request,
      destructive: true,
      runtime: runtimeFor(root, { request: async () => 'rejected' }),
    }),
    (error) => error instanceof ApprovalError,
  );
  const approved = await runHunterCommand({
    root,
    engagement,
    target: request.url,
    technique: 'http',
    request,
    destructive: true,
    runtime: runtimeFor(root, { request: async () => 'allowed-once' }),
  });
  assert.equal(approved.gate.destructive, true);
  assert.equal(approved.gate.approvalOutcome, 'allowed-once');
  assert.equal(approved.result.status, 204);
  assert.ok(approved.evidence.id);
});

test('terminal backend routing is explicit and testable', () => {
  assert.equal(chooseBackend({ command: 'curl -sS http://127.0.0.1/' }), 'shell');
  assert.equal(chooseBackend({ command: 'adb devices' }), 'adb');
  assert.equal(chooseBackend({ command: 'ssh user@host' }), 'pty');
  assert.equal(chooseBackend({ command: 'nmap -sV 127.0.0.1' }), 'shell');
  assert.equal(chooseBackend({ request: { url: 'http://127.0.0.1/' } }), 'http');
  assert.equal(chooseBackend({ command: 'anything', backend: 'shell' }), 'shell');
});

test('a verified finding becomes regressed when the observable changes', async (t) => {
  const { server, port } = await startFixture();
  t.after(() => server.close());
  usersStatus = 200;
  const root = await fixtureRoot();
  const engagement = normalizeEngagement(engagementFor(port));
  await autoEngage({ root, engagement, runtime: runtimeFor(root), maxTasks: 20, verify: true, retest: false });
  const finding = (await loadFindings(root)).find((item) => item.title === 'Unauthenticated API returns user data');
  assert.ok(finding);
  assert.equal(finding.status, 'verified');
  usersStatus = 401;
  const result = await retestFinding(root, finding.id, engagement, runtimeFor(root));
  assert.equal(result.matched, false);
  assert.equal(result.finding.retest.status, 'regressed');
});
