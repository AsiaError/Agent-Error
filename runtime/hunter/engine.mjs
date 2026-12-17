// Hunter engagement engine: a deterministic planner/worker around the DSH
// tool runtime. The model never executes a target command directly; every
// command passes the scope/technique/approval gate and leaves evidence.
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const HUNTER_ENGINE_VERSION = '1.0.0';
export const DEFAULT_TIMEOUT_MS = 120_000;
export const MAX_TIMEOUT_MS = 600_000;
export const MAX_OUTPUT_BYTES = 262_144;

const TIER = {
  recon: 1,
  http: 1,
  tls: 1,
  misconfiguration: 2,
  'access-control': 2,
  android: 2,
  network: 2,
  injection: 3,
  exploit: 4,
  bruteforce: 4,
  write: 4,
  delete: 4,
  dos: 4,
};

const DEFAULT_ALLOWED = ['recon', 'http', 'tls', 'misconfiguration', 'access-control', 'android', 'network'];
const DEFAULT_DENIED = ['exploit', 'bruteforce', 'dos', 'write', 'delete'];
const DEFAULT_DESTRUCTIVE = ['exploit', 'bruteforce', 'dos', 'write', 'delete'];

const SENSITIVE_PATHS = new Map([
  ['/.git/head', { severity: 'high', title: 'Git metadata exposed', contains: 'ref:' }],
  ['/.env', { severity: 'critical', title: 'Environment file exposed', contains: '=' }],
  ['/server-status', { severity: 'medium', title: 'Server status page exposed', contains: 'server status' }],
  ['/actuator/env', { severity: 'high', title: 'Actuator environment exposed', contains: 'propertysources' }],
  ['/actuator/health', { severity: 'low', title: 'Actuator health endpoint exposed' }],
  ['/backup.zip', { severity: 'high', title: 'Backup archive exposed' }],
  ['/admin', { severity: 'medium', title: 'Admin surface reachable' }],
]);

const looksLikeHtml = (body) => /^\s*(?:<!doctype\s+html|<html)/i.test(String(body ?? '').slice(0, 256));

const NETWORK_TOOLS = /^\s*(?:nmap|masscan|rustscan|curl|wget|http|httpie|ssh|scp|sftp|dig|host|whois|ping|nc|ncat|telnet|adb|sqlmap|nikto|nuclei|msfconsole|hydra)\b/i;

// Ways a command can reach a host other than the gated target. Fail closed.
const SCOPE_BYPASS = [
  { pattern: /\b(?:curl|wget)\b[^\n]*?(?:\s-x\s|\s--proxy\b|\s--preproxy\b)/i, reason: 'proxy routing is not allowed' },
  { pattern: /--resolve\b|--connect-to\b/i, reason: 'DNS or connection override is not allowed' },
  { pattern: /\/dev\/(?:tcp|udp)\//i, reason: 'raw socket redirection is not allowed' },
  { pattern: /\b(?:proxychains|socat|torsocks)\b/i, reason: 'proxy tooling is not allowed' },
  { pattern: /^\s*ssh\b[^\n]*\s-[LRD]\b/i, reason: 'tunnel forwarding is not allowed' },
];

export function hostOverride(command = '', request = null, target = null) {
  const hosts = [];
  for (const [key, value] of Object.entries(request?.headers ?? {})) {
    if (key.toLowerCase() === 'host') hosts.push(String(value));
  }
  for (const match of String(command).matchAll(/(?:-H|--header)\s+['"]?host:\s*([^'"\s]+)/gi)) hosts.push(match[1]);
  const want = target?.host ? String(target.host).toLowerCase() : null;
  if (!want) return null;
  for (const host of hosts) {
    const hostname = host.replace(/:\d+$/, '').toLowerCase();
    if (hostname !== want) return { host: hostname, want };
  }
  return null;
}

export class HunterError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'HunterError';
    this.code = code;
    this.details = details;
  }
}

export class AuthorizationError extends HunterError {
  constructor(message, details) {
    super('AUTHORIZATION_DENIED', message, details);
    this.name = 'AuthorizationError';
  }
}

export class ScopeError extends HunterError {
  constructor(message, details) {
    super('SCOPE_DENIED', message, details);
    this.name = 'ScopeError';
  }
}

export class TechniqueError extends HunterError {
  constructor(message, details) {
    super('TECHNIQUE_DENIED', message, details);
    this.name = 'TechniqueError';
  }
}

export class ApprovalError extends HunterError {
  constructor(message, details) {
    super('APPROVAL_DENIED', message, details);
    this.name = 'ApprovalError';
  }
}

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function hunterPaths(root) {
  const dir = path.join(root, 'hunter');
  return {
    root,
    dir,
    engagement: path.join(dir, 'engagement.json'),
    plan: path.join(dir, 'plan.json'),
    state: path.join(dir, 'state.json'),
    facts: path.join(dir, 'facts.jsonl'),
    findings: path.join(dir, 'findings.json'),
    findingsLog: path.join(dir, 'findings.jsonl'),
    outOfScope: path.join(dir, 'out-of-scope.jsonl'),
    audit: path.join(dir, 'audit.jsonl'),
    evidenceDir: path.join(dir, 'evidence'),
    evidenceIndex: path.join(dir, 'evidence', 'index.jsonl'),
    report: path.join(dir, 'report.md'),
  };
}

async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function readJsonl(file) {
  try {
    const text = await fs.readFile(file, 'utf8');
    return text.split('\n').filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function appendJsonl(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${JSON.stringify(value)}\n`);
}

export async function ensureHunter(root) {
  const paths = hunterPaths(root);
  await fs.mkdir(paths.evidenceDir, { recursive: true });
  return paths;
}

export function normalizeTarget(input) {
  if (input === null || input === undefined || input === '') return null;
  if (typeof input === 'object') {
    if (input.url) {
      const parsed = normalizeTarget(input.url);
      return { ...parsed, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
    }
    const host = String(input.host ?? input.hostname ?? '').trim().toLowerCase();
    if (!host && !input.serial) return null;
    return {
      raw: input.raw ?? input.host ?? input.serial,
      scheme: input.scheme ?? null,
      host: host || null,
      port: input.port === null || input.port === undefined || input.port === '' ? null : Number(input.port),
      pathPrefix: normalizePath(input.pathPrefix ?? input.path ?? '/'),
      kind: input.kind ?? null,
      serial: input.serial ?? null,
      ports: Array.isArray(input.ports) ? input.ports.map(Number).filter(Number.isFinite) : null,
    };
  }
  const raw = String(input).trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw.includes('://') ? raw : `http://${raw}`);
  } catch {
    return { raw, scheme: null, host: raw.toLowerCase(), port: null, pathPrefix: '/', kind: null, serial: null };
  }
  const scheme = parsed.protocol.replace(':', '');
  const port = parsed.port ? Number(parsed.port) : scheme === 'https' ? 443 : scheme === 'http' ? 80 : null;
  return {
    raw,
    scheme,
    host: parsed.hostname.toLowerCase(),
    port,
    pathPrefix: normalizePath(parsed.pathname || '/'),
    kind: null,
    serial: null,
  };
}

function normalizePath(value) {
  const text = String(value || '/');
  const withSlash = text.startsWith('/') ? text : `/${text}`;
  return withSlash.length > 1 && withSlash.endsWith('/') ? withSlash.slice(0, -1) : withSlash;
}

export function normalizeEngagement(input) {
  if (!input || typeof input !== 'object') throw new HunterError('INVALID_ENGAGEMENT', 'engagement must be an object');
  const targets = Array.isArray(input.targets) ? input.targets.map(normalizeTarget).filter(Boolean) : [];
  if (targets.length === 0) throw new HunterError('INVALID_ENGAGEMENT', 'engagement.targets must list at least one target');
  const allowed = Array.isArray(input.allowedTechniques) ? input.allowedTechniques.map(String) : DEFAULT_ALLOWED;
  const denied = Array.isArray(input.deniedTechniques) ? input.deniedTechniques.map(String) : DEFAULT_DENIED;
  const destructive = Array.isArray(input.destructiveTechniques) ? input.destructiveTechniques.map(String) : DEFAULT_DESTRUCTIVE;
  const normalized = {
    id: String(input.id || '').trim(),
    client: String(input.client || '').trim(),
    authorizationRef: String(input.authorizationRef || '').trim(),
    signer: String(input.signer || '').trim(),
    validFrom: input.validFrom ? String(input.validFrom) : null,
    validUntil: input.validUntil ? String(input.validUntil) : null,
    targets,
    allowedTechniques: [...new Set(allowed)],
    deniedTechniques: [...new Set(denied)],
    destructiveTechniques: [...new Set(destructive)],
    tierCeiling: Number.isFinite(Number(input.tierCeiling)) ? Number(input.tierCeiling) : 2,
    objectives: Array.isArray(input.objectives) && input.objectives.length > 0
      ? input.objectives.map(String)
      : ['Map the in-scope attack surface and report evidence-backed findings.'],
    budget: {
      maxTasks: Number.isFinite(Number(input.budget?.maxTasks)) ? Number(input.budget.maxTasks) : 40,
      maxDurationMs: Number.isFinite(Number(input.budget?.maxDurationMs)) ? Number(input.budget.maxDurationMs) : 900_000,
    },
    notes: input.notes ? String(input.notes) : '',
  };
  if (!normalized.id) throw new HunterError('INVALID_ENGAGEMENT', 'engagement.id is required');
  if (!normalized.authorizationRef) throw new HunterError('INVALID_ENGAGEMENT', 'engagement.authorizationRef is required');
  if (!normalized.signer) throw new HunterError('INVALID_ENGAGEMENT', 'engagement.signer is required');
  return normalized;
}

export async function loadEngagement(root) {
  const value = await readJson(hunterPaths(root).engagement);
  if (!value) throw new HunterError('NO_ENGAGEMENT', 'hunter/engagement.json does not exist; call hunter_engage first');
  return normalizeEngagement(value);
}

export async function saveEngagement(root, engagement) {
  const normalized = normalizeEngagement(engagement);
  await ensureHunter(root);
  await writeAtomic(hunterPaths(root).engagement, `${JSON.stringify(normalized, null, 2)}\n`);
  return normalized;
}

export function assertAuthorized(engagement, now = new Date()) {
  if (!engagement.authorizationRef || !engagement.signer) {
    throw new AuthorizationError('authorizationRef and signer are required before any target action');
  }
  if (engagement.validFrom && now < new Date(engagement.validFrom)) {
    throw new AuthorizationError(`authorization is not valid before ${engagement.validFrom}`);
  }
  if (engagement.validUntil && now > new Date(engagement.validUntil)) {
    throw new AuthorizationError(`authorization expired at ${engagement.validUntil}`);
  }
}

export function targetInScope(engagement, targetInput) {
  const target = normalizeTarget(targetInput);
  if (!target) return null;
  for (const scope of engagement.targets) {
    if (scope.serial && target.serial && scope.serial !== target.serial) continue;
    if (scope.host && target.host) {
      const scopeHost = scope.host.toLowerCase();
      const targetHost = target.host.toLowerCase();
      const wildcard = scopeHost.startsWith('*.');
      const hostMatches = wildcard
        ? targetHost.endsWith(scopeHost.slice(1)) && targetHost !== scopeHost.slice(2)
        : targetHost === scopeHost;
      if (!hostMatches) continue;
    } else if (scope.host && !target.host) {
      continue;
    }
    if (scope.port !== null && scope.port !== undefined && target.port !== null && target.port !== undefined && Number(scope.port) !== target.port) continue;
    if (scope.scheme && target.scheme && scope.scheme !== target.scheme) continue;
    if (scope.pathPrefix && target.pathPrefix && !target.pathPrefix.startsWith(scope.pathPrefix)) continue;
    if (scope.kind && target.kind && scope.kind !== target.kind) continue;
    return scope;
  }
  return null;
}

export function techniqueTier(technique) {
  return TIER[technique] ?? 2;
}

export function classifyTechnique(command = '', request = null) {
  if (request) return 'http';
  const text = String(command);
  if (/\badb\b/i.test(text)) return 'android';
  if (/\b(sqlmap|sqli|injection)\b/i.test(text)) return 'injection';
  if (/\b(nikto|nuclei|nessus|openvas)\b/i.test(text)) return 'misconfiguration';
  if (/\b(msfconsole|metasploit|exploit)\b/i.test(text)) return 'exploit';
  if (/\b(hydra|medusa|bruteforce)\b/i.test(text)) return 'bruteforce';
  if (/\b(ssh|scp|sftp)\b/i.test(text)) return 'access-control';
  if (/\b(curl|wget|httpie|http)\b/i.test(text)) return 'http';
  if (/\b(nmap|masscan|rustscan|dig|host|whois|ping|traceroute|nc|ncat|telnet)\b/i.test(text)) return 'recon';
  if (/^https?:\/\//i.test(text)) return 'http';
  return 'recon';
}

export function extractTargets(command = '') {
  const text = String(command);
  const found = [];
  const urls = text.match(/\bhttps?:\/\/[^\s"'`<>]+/gi) ?? [];
  for (const raw of urls) {
    const target = normalizeTarget(raw.replace(/[),.;]+$/, ''));
    if (target) found.push(target);
  }
  const serial = text.match(/\badb\s+(?:-s\s+)?([A-Za-z0-9._:-]+)/i);
  if (serial && !/^shell$/i.test(serial[1])) {
    found.push({ raw: serial[1], scheme: null, host: null, port: null, pathPrefix: '/', kind: 'android', serial: serial[1] });
  }
  if (!NETWORK_TOOLS.test(text)) return dedupeTargets(found);
  // URLs were parsed above; re-scanning their host as a bare host would default the port to 80
  const withoutUrls = text.replace(/\bhttps?:\/\/[^\s"'`<>]+/gi, ' ');
  const ipv4 = withoutUrls.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [];
  for (const ip of ipv4) found.push(normalizeTarget(ip));
  const hostname = withoutUrls.match(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b/gi) ?? [];
  for (const host of hostname) {
    if (/\.(?:js|json|txt|xml|yml|yaml|md|sh|py|go|dart|zip|gz|tgz|png|jpg|jpeg|gif|css|html?)$/i.test(host)) continue;
    found.push(normalizeTarget(host));
  }
  return dedupeTargets(found.filter(Boolean));
}

function dedupeTargets(targets) {
  const seen = new Set();
  return targets.filter((target) => {
    const key = `${target.scheme ?? ''}|${target.host ?? ''}|${target.port ?? ''}|${target.pathPrefix ?? ''}|${target.serial ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function destructiveReason({ engagement, technique, command = '', request = null, destructive = false }) {
  if (destructive) return 'caller marked the action destructive';
  if (engagement.destructiveTechniques.includes(technique)) return `technique ${technique} is destructive`;
  if (request && !['GET', 'HEAD', 'OPTIONS'].includes(String(request.method || 'GET').toUpperCase())) {
    return `HTTP ${request.method} is a write action`;
  }
  const text = String(command);
  if (/\brm\b[^\n]*\s-(?:[a-z]*[rf][a-z]*)\b|\brm\b[^\n]*--recursive\b/i.test(text)) return 'command deletes files';
  if (/\bmkfs(?:\.\w+)?\b|\bdd\s+(?:if|of)=|\bshred\b|\bwipefs\b/i.test(text)) return 'command rewrites storage';
  if (/\b(?:shutdown|reboot|halt|poweroff)\b|drop\s+(?:table|database)|delete\s+from|truncate\s+table/i.test(text)) return 'command destroys state';
  if (/>\s*\/(?:etc|boot|dev|system)\/|chmod\s+(?:-R\s+)?777\s+\//i.test(text)) return 'command overwrites system files';
  if (/:\(\)\s*\{.*\}\s*;\s*:/i.test(text)) return 'command is a fork bomb';
  if (/\bcurl\b[^\n]*\s-X\s*(?:DELETE|PUT|PATCH|POST)\b/i.test(text)) return 'curl write method';
  if (/\bsqlmap\b[^\n]*--os-shell\b/i.test(text)) return 'sqlmap OS shell';
  return null;
}

export async function checkGate({
  root,
  engagement,
  target,
  technique,
  command = '',
  request = null,
  destructive = false,
  approval = null,
  agent = null,
  toolName = 'hunter_run',
  callId,
  signal,
}) {
  assertAuthorized(engagement);
  const targetSpec = normalizeTarget(target || request?.url || extractTargets(command)[0]);
  if (!targetSpec) throw new ScopeError('a target is required for every target action');
  const scope = targetInScope(engagement, targetSpec);
  if (!scope) {
    await appendJsonl(hunterPaths(root).outOfScope, {
      at: new Date().toISOString(),
      target: targetSpec,
      technique,
      command: command || null,
      request: request || null,
      reason: 'target is out of scope: not listed in engagement.targets',
    });
    throw new ScopeError(`target ${targetSpec.host ?? targetSpec.serial ?? targetSpec.raw} is out of scope`);
  }
  const declaredTechnique = technique ? String(technique) : null;
  const classifiedTechnique = classifyTechnique(command, request);
  const effectiveTechnique = declaredTechnique ?? classifiedTechnique;
  // A declared technique may not under-state what the command actually does.
  const checks = new Set([effectiveTechnique]);
  if (techniqueTier(classifiedTechnique) > techniqueTier(effectiveTechnique)
    || engagement.deniedTechniques.includes(classifiedTechnique)) {
    checks.add(classifiedTechnique);
  }
  for (const candidate of checks) {
    if (engagement.deniedTechniques.includes(candidate)) {
      throw new TechniqueError(`technique ${candidate} is denied by the engagement`);
    }
    if (!engagement.allowedTechniques.includes(candidate)) {
      throw new TechniqueError(`technique ${candidate} is not allowed by the engagement`);
    }
    const tier = techniqueTier(candidate);
    if (tier > engagement.tierCeiling) {
      throw new TechniqueError(`technique ${candidate} is tier ${tier}, above the ceiling ${engagement.tierCeiling}`);
    }
  }
  for (const bypass of SCOPE_BYPASS) {
    if (bypass.pattern.test(command)) {
      await appendJsonl(hunterPaths(root).outOfScope, {
        at: new Date().toISOString(),
        target: targetSpec,
        technique: effectiveTechnique,
        command,
        reason: bypass.reason,
      });
      throw new ScopeError(`command rejected: ${bypass.reason}`);
    }
  }
  for (const extracted of extractTargets(command)) {
    if (!targetInScope(engagement, extracted)) {
      await appendJsonl(hunterPaths(root).outOfScope, {
        at: new Date().toISOString(),
        target: extracted,
        technique: effectiveTechnique,
        command,
        reason: 'command references a target outside engagement.targets',
      });
      throw new ScopeError(`command references out-of-scope target ${extracted.host ?? extracted.serial ?? extracted.raw}`);
    }
  }
  if (request?.url) {
    const requestTarget = normalizeTarget(request.url);
    if (!requestTarget || !targetInScope(engagement, requestTarget)) {
      await appendJsonl(hunterPaths(root).outOfScope, {
        at: new Date().toISOString(),
        target: requestTarget ?? { raw: request.url },
        technique: effectiveTechnique,
        request,
        reason: 'request.url is outside engagement.targets',
      });
      throw new ScopeError(`request url ${request.url} is out of scope`);
    }
  }
  const override = hostOverride(command, request, targetSpec);
  if (override) {
    await appendJsonl(hunterPaths(root).outOfScope, {
      at: new Date().toISOString(),
      target: { ...targetSpec, host: override.host },
      technique: effectiveTechnique,
      command: command || null,
      request: request || null,
      reason: `Host header ${override.host} does not match the gated target ${override.want}`,
    });
    throw new ScopeError(`Host header ${override.host} does not match the gated target ${override.want}`);
  }
  const reason = destructiveReason({ engagement, technique: effectiveTechnique, command, request, destructive });
  let approvalOutcome = 'not-required';
  if (reason) {
    if (!approval || typeof approval.request !== 'function') {
      throw new ApprovalError(`destructive action requires approval: ${reason}`);
    }
    approvalOutcome = await approval.request({
      agent,
      toolName,
      callId,
      reason: `${reason}; target ${targetSpec.host ?? targetSpec.serial ?? targetSpec.raw}`,
      signal,
    });
    if (approvalOutcome !== 'allowed-once') {
      throw new ApprovalError(`destructive action was not approved (${approvalOutcome})`);
    }
  }
  return { target: targetSpec, scope, technique: effectiveTechnique, destructive: Boolean(reason), approvalOutcome };
}

export function chooseBackend({ backend, command = '', request = null, interactive = false }) {
  if (backend && backend !== 'auto') return backend;
  if (request) return 'http';
  if (interactive || /\b(?:ssh|scp|sftp|nc|ncat|telnet|msfconsole|sqlmap\b[^\n]*--os-shell|python\s+-i|bash\s+-i)\b/i.test(command)) return 'pty';
  if (/^\s*adb\b/i.test(command)) return 'adb';
  if (/^\s*(?:ssh|scp|sftp)\b/i.test(command)) return 'ssh';
  return 'shell';
}

function bounded(value, maxBytes = MAX_OUTPUT_BYTES) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''));
  const truncated = buffer.length > maxBytes;
  let end = truncated ? maxBytes : buffer.length;
  // back up over UTF-8 continuation bytes so truncation never emits a replacement char
  while (truncated && end > 0 && (buffer[end] & 0xc0) === 0x80) end--;
  return { text: buffer.subarray(0, end).toString('utf8'), truncated };
}

export async function runShell({ command, cwd, timeoutMs = DEFAULT_TIMEOUT_MS, signal, env = {} }) {
  const started = Date.now();
  const shell = process.env.HUNTER_SHELL || process.env.SHELL || '/bin/sh';
  const child = spawn(shell, ['-lc', command], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    // own process group: a timeout kills the whole tree, not just the shell
    detached: true,
  });
  let stdout = Buffer.alloc(0);
  let stderr = Buffer.alloc(0);
  let truncated = false;
  const append = (current, chunk) => {
    const next = Buffer.concat([current, chunk]);
    if (next.length > MAX_OUTPUT_BYTES) {
      truncated = true;
      return next.subarray(0, MAX_OUTPUT_BYTES);
    }
    return next;
  };
  child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
  child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
  let timedOut = false;
  const killTree = (sig) => {
    try { process.kill(-child.pid, sig); } catch { try { child.kill(sig); } catch { /* already gone */ } }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    killTree('SIGKILL');
  }, timeoutMs);
  const onAbort = () => killTree('SIGKILL');
  signal?.addEventListener('abort', onAbort, { once: true });
  const result = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, sig) => resolve({ code, sig }));
  }).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  });
  return {
    backend: 'shell',
    command,
    cwd,
    exitCode: result.code,
    signal: result.sig,
    stdout: stdout.toString('utf8'),
    stderr: stderr.toString('utf8'),
    truncated,
    timedOut,
    durationMs: Date.now() - started,
  };
}

export async function runPty({ command, cwd, terminals, agent, timeoutMs = DEFAULT_TIMEOUT_MS, signal }) {
  if (!terminals || !agent) {
    const fallback = await runShell({ command, cwd, timeoutMs, signal });
    return { ...fallback, backend: 'shell-fallback', ptyError: 'terminals service unavailable' };
  }
  const started = Date.now();
  let session;
  let timer;
  try {
    session = await terminals.spawn(agent, { type: 'shell', cwd }, signal);
    const pending = terminals.startSend(agent, session.sessionId, {
      text: command,
      submit: true,
      signal,
    }).done.catch((error) => ({ ptyError: String(error) }));
    const result = await Promise.race([
      pending,
      new Promise((resolve) => { timer = setTimeout(() => resolve({ ptyTimeout: true }), timeoutMs); }),
    ]);
    if (result?.ptyTimeout) {
      return {
        backend: 'pty',
        command,
        cwd,
        exitCode: null,
        signal: 'SIGKILL',
        stdout: '',
        stderr: '',
        truncated: false,
        timedOut: true,
        waitReason: 'timeout',
        durationMs: Date.now() - started,
      };
    }
    if (result?.ptyError) {
      if (signal?.aborted) {
        return {
          backend: 'pty',
          command,
          cwd,
          exitCode: null,
          signal: 'SIGKILL',
          stdout: '',
          stderr: '',
          truncated: false,
          timedOut: true,
          waitReason: 'aborted',
          durationMs: Date.now() - started,
        };
      }
      throw new Error(result.ptyError);
    }
    const status = result.sessionStatus ?? {};
    return {
      backend: 'pty',
      command,
      cwd,
      exitCode: status.exitCode ?? null,
      signal: status.signal ?? null,
      stdout: result.viewport ?? '',
      stderr: '',
      truncated: result.truncated === true,
      timedOut: result.waitReason === 'timeout',
      waitReason: result.waitReason,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    // never replay an aborted command through the shell fallback
    if (signal?.aborted) throw error;
    const fallback = await runShell({ command, cwd, timeoutMs, signal });
    return { ...fallback, backend: 'shell-fallback', ptyError: String(error) };
  } finally {
    clearTimeout(timer);
    if (session) await terminals.kill(agent, session.sessionId).catch(() => {});
  }
}

async function readCappedBody(response, maxBytes = MAX_OUTPUT_BYTES) {
  const reader = response.body?.getReader?.();
  if (!reader) return bounded(Buffer.from(await response.arrayBuffer()), maxBytes);
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = Buffer.from(value);
    if (total + chunk.length > maxBytes) {
      chunks.push(chunk);
      await reader.cancel().catch(() => {});
      return { ...bounded(Buffer.concat(chunks), maxBytes), truncated: true };
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  const raw = Buffer.concat(chunks);
  return raw.length > maxBytes ? bounded(raw, maxBytes) : { text: raw.toString('utf8'), truncated: false };
}

export async function runHttp({ request, timeoutMs = DEFAULT_TIMEOUT_MS, signal }) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const method = String(request.method || 'GET').toUpperCase();
    const response = await fetch(request.url, {
      method,
      headers: request.headers ?? {},
      body: request.body === undefined ? undefined : (typeof request.body === 'string' ? request.body : JSON.stringify(request.body)),
      redirect: 'manual',
      signal: controller.signal,
    });
    const boundedBody = await readCappedBody(response);
    return {
      backend: 'http',
      command: `${method} ${request.url}`,
      request,
      exitCode: response.status >= 400 ? 1 : 0,
      signal: null,
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      stdout: boundedBody.text,
      stderr: '',
      truncated: boundedBody.truncated,
      timedOut: false,
      durationMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function captureEvidence(root, {
  engagement,
  target,
  technique,
  command,
  request,
  backend,
  phase = 'test',
  taskId = null,
  result,
  cwd,
}) {
  const paths = await ensureHunter(root);
  const id = `ev-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const dir = path.join(paths.evidenceDir, id);
  await fs.mkdir(dir, { recursive: true });
  const commandText = command ?? (request ? `${request.method || 'GET'} ${request.url}` : '');
  const meta = {
    id,
    engagementId: engagement.id,
    target: target?.host ?? target?.serial ?? target?.raw ?? null,
    targetSpec: target ?? null,
    technique,
    backend,
    phase,
    taskId,
    startedAt: new Date(Date.now() - (result?.durationMs ?? 0)).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: result?.durationMs ?? 0,
    cwd,
    exitCode: result?.exitCode ?? null,
    signal: result?.signal ?? null,
    status: result?.status ?? null,
    headers: result?.headers ?? null,
    timedOut: result?.timedOut ?? false,
    truncated: result?.truncated ?? false,
    waitReason: result?.waitReason ?? null,
    ptyError: result?.ptyError ?? null,
    sha256: {
      command: sha256(commandText),
      stdout: sha256(result?.stdout ?? ''),
      stderr: sha256(result?.stderr ?? ''),
    },
  };
  await fs.writeFile(path.join(dir, 'command.txt'), commandText);
  await fs.writeFile(path.join(dir, 'stdout.txt'), result?.stdout ?? '');
  await fs.writeFile(path.join(dir, 'stderr.txt'), result?.stderr ?? '');
  await fs.writeFile(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  await appendJsonl(paths.evidenceIndex, meta);
  return { id, dir, meta };
}

export async function readEvidence(root, evidenceId) {
  const id = String(evidenceId ?? '');
  if (!/^ev-[A-Za-z0-9-]+$/.test(id)) {
    throw new HunterError('INVALID_EVIDENCE_ID', `evidence id ${JSON.stringify(id)} is not a hunter evidence id`);
  }
  const base = path.resolve(hunterPaths(root).evidenceDir);
  const dir = path.resolve(base, id);
  if (dir !== base && !dir.startsWith(`${base}${path.sep}`)) {
    throw new HunterError('INVALID_EVIDENCE_ID', `evidence id ${JSON.stringify(id)} resolves outside the evidence store`);
  }
  const [meta, stdout, stderr, command] = await Promise.all([
    readJson(path.join(dir, 'meta.json')),
    fs.readFile(path.join(dir, 'stdout.txt'), 'utf8').catch(() => ''),
    fs.readFile(path.join(dir, 'stderr.txt'), 'utf8').catch(() => ''),
    fs.readFile(path.join(dir, 'command.txt'), 'utf8').catch(() => ''),
  ]);
  if (!meta) throw new HunterError('NO_EVIDENCE', `evidence ${evidenceId} does not exist`);
  return { meta, stdout, stderr, command };
}

async function appendAudit(root, value) {
  await appendJsonl(hunterPaths(root).audit, { at: new Date().toISOString(), ...value });
}

export async function recordFact(root, fact) {
  const value = {
    id: `F-${Date.now()}-${randomUUID().slice(0, 6)}`,
    at: new Date().toISOString(),
    ...fact,
  };
  await appendJsonl(hunterPaths(root).facts, value);
  return value;
}

export async function loadFindings(root) {
  const paths = hunterPaths(root);
  const current = await readJson(paths.findings);
  if (Array.isArray(current)) return current;
  const log = await readJsonl(paths.findingsLog);
  const byId = new Map();
  for (const entry of log) {
    if (entry?.type === 'finding' && entry.id) byId.set(entry.id, entry);
    else if (entry?.type === 'update' && entry.id && byId.has(entry.id)) byId.set(entry.id, { ...byId.get(entry.id), ...entry });
  }
  return [...byId.values()];
}

async function saveFindings(root, findings) {
  await writeAtomic(hunterPaths(root).findings, `${JSON.stringify(findings, null, 2)}\n`);
}

export async function recordFinding(root, finding) {
  const findings = await loadFindings(root);
  const nextNumber = findings.reduce((max, item) => {
    const match = /^H-(\d+)$/.exec(String(item.id ?? ''));
    return match ? Math.max(max, Number(match[1]) + 1) : max;
  }, findings.length + 1);
  const id = finding.id || `H-${String(nextNumber).padStart(3, '0')}`;
  const value = {
    id,
    at: new Date().toISOString(),
    status: 'suspect',
    confidence: 'medium',
    ...finding,
    id,
  };
  findings.push(value);
  await saveFindings(root, findings);
  await appendJsonl(hunterPaths(root).findingsLog, { type: 'finding', ...value });
  return value;
}

async function updateFinding(root, id, patch) {
  const findings = await loadFindings(root);
  const index = findings.findIndex((finding) => finding.id === id);
  if (index < 0) throw new HunterError('NO_FINDING', `finding ${id} does not exist`);
  findings[index] = { ...findings[index], ...patch };
  await saveFindings(root, findings);
  await appendJsonl(hunterPaths(root).findingsLog, { type: 'update', id, ...patch });
  return findings[index];
}

function joinUrl(base, suffix) {
  const root = base.endsWith('/') ? base.slice(0, -1) : base;
  return `${root}${suffix.startsWith('/') ? suffix : `/${suffix}`}`;
}

export function buildPlan(engagement) {
  const tasks = [];
  const add = (task) => {
    const id = `T-${String(tasks.length + 1).padStart(3, '0')}`;
    tasks.push({
      id,
      status: 'pending',
      createdAt: new Date().toISOString(),
      destructive: false,
      ...task,
    });
  };
  for (const target of engagement.targets) {
    const base = target.url ?? (target.scheme && target.host
      ? `${target.scheme}://${target.host}${target.port && ![80, 443].includes(target.port) ? `:${target.port}` : ''}${target.pathPrefix && target.pathPrefix !== '/' ? target.pathPrefix : ''}`
      : target.raw);
    if (target.kind === 'android' || target.serial) {
      const serial = target.serial ? ` -s ${target.serial}` : '';
      add({ title: 'Android build properties', target: base, targetSpec: target, technique: 'android', command: `adb${serial} shell getprop ro.build.version.release`, expected: 'Build release string', successCriterion: 'A non-empty release string', killCriterion: 'adb is unavailable or the device is offline' });
      add({ title: 'Android shell identity', target: base, targetSpec: target, technique: 'android', command: `adb${serial} shell id`, expected: 'uid/gid context', successCriterion: 'A non-empty identity', killCriterion: 'adb is unavailable or the device is offline' });
      add({ title: 'Android package inventory', target: base, targetSpec: target, technique: 'android', command: `adb${serial} shell pm list packages`, expected: 'Package list', successCriterion: 'A non-empty package list', killCriterion: 'adb is unavailable or the device is offline' });
      continue;
    }
    if (target.kind === 'network' || target.ports) {
      const ports = Array.isArray(target.ports) ? target.ports.join(',') : '22,80,443,3306,5432,6379,8080,8443,9200,27017';
      add({ title: 'Network service inventory', target: base, targetSpec: target, technique: 'recon', command: `nmap -sV -Pn -p ${ports} ${target.host}`, expected: 'Open ports and service versions', successCriterion: 'nmap completes and reports at least one open port', killCriterion: 'nmap is unavailable or the host is unreachable' });
      continue;
    }
    const requests = [
      ['HTTP response headers', '/', { method: 'GET' }, 'http'],
      ['robots.txt', '/robots.txt', { method: 'GET' }, 'http'],
      ['sitemap.xml', '/sitemap.xml', { method: 'GET' }, 'http'],
      ['Git metadata', '/.git/HEAD', { method: 'GET' }, 'http'],
      ['Environment file', '/.env', { method: 'GET' }, 'http'],
      ['Server status', '/server-status', { method: 'GET' }, 'http'],
      ['Actuator environment', '/actuator/env', { method: 'GET' }, 'http'],
      ['Unauthenticated user API', '/api/v1/users', { method: 'GET' }, 'access-control'],
      ['Admin surface', '/admin', { method: 'GET' }, 'http'],
      ['Backup archive', '/backup.zip', { method: 'GET' }, 'http'],
      ['Allowed methods', '/', { method: 'OPTIONS' }, 'misconfiguration'],
      ['CORS policy', '/', { method: 'GET', headers: { Origin: 'https://hunter.invalid' } }, 'misconfiguration'],
    ];
    for (const [title, suffix, request, technique] of requests) {
      add({
        title,
        target: base,
        targetSpec: target,
        technique,
        request: { url: joinUrl(base, suffix), ...request },
        expected: `${request.method} ${suffix}`,
        successCriterion: 'A response is received and stored as evidence',
        killCriterion: 'The endpoint is unreachable or the request is denied',
      });
    }
    if (target.scheme === 'https') {
      add({
        title: 'TLS certificate and handshake',
        target: base,
        targetSpec: target,
        technique: 'tls',
        command: `curl -sk -D - -o /dev/null --max-time 15 ${base}`,
        expected: 'TLS handshake details',
        successCriterion: 'curl completes and stores the handshake evidence',
        killCriterion: 'The TLS endpoint is unreachable',
      });
    }
  }
  const seen = new Set();
  return tasks.filter((task) => {
    if (!engagement.allowedTechniques.includes(task.technique)) return false;
    if (engagement.deniedTechniques.includes(task.technique)) return false;
    if (techniqueTier(task.technique) > engagement.tierCeiling) return false;
    const key = `${task.title}|${task.target}|${task.technique}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function planEngagement(root, engagement) {
  await ensureHunter(root);
  const tasks = buildPlan(engagement);
  const plan = {
    engagementId: engagement.id,
    createdAt: new Date().toISOString(),
    tasks,
  };
  await writeAtomic(hunterPaths(root).plan, `${JSON.stringify(plan, null, 2)}\n`);
  return plan;
}

export async function loadPlan(root) {
  return await readJson(hunterPaths(root).plan, { tasks: [] });
}

function analyzeHttp(task, result) {
  const facts = [];
  const findings = [];
  const status = result.status ?? 0;
  const headers = Object.fromEntries(Object.entries(result.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const body = result.stdout ?? '';
  let pathname = '/';
  try { pathname = new URL(task.request.url).pathname.toLowerCase(); } catch { /* keep / */ }
  if (status >= 200 && status < 300) {
    const sensitive = SENSITIVE_PATHS.get(pathname);
    if (sensitive) {
      const marker = sensitive.contains ? String(sensitive.contains) : null;
      const matchesMarker = marker === null || body.toLowerCase().includes(marker);
      const fallback = looksLikeHtml(body) && pathname !== '/admin';
      if (matchesMarker && !fallback) {
        findings.push({
          title: sensitive.title,
          severity: sensitive.severity,
          target: task.target,
          technique: task.technique,
          taskId: task.id,
          observable: { status, contains: marker },
          impact: `An unauthenticated GET ${pathname} returned HTTP ${status}.`,
          fix: `Remove or restrict ${pathname} and require authentication at the edge.`,
          reproduction: { request: task.request },
        });
      } else {
        facts.push({ text: `GET ${pathname} returned HTTP ${status} without the expected content`, target: task.target, technique: task.technique, confidence: 'medium' });
      }
    }
    if (/\/api\//.test(pathname) && /^\s*[[{]/.test(body) && /(?:email|e-mail|user(?:name)?|token|password|secret|account)/i.test(body)) {
      findings.push({
        title: 'Unauthenticated API returns user data',
        severity: 'high',
        target: task.target,
        technique: task.technique,
        taskId: task.id,
        observable: { status, contains: 'email' },
        impact: `An unauthenticated GET ${pathname} returned HTTP ${status} with identity fields.`,
        fix: 'Require authentication and object-level authorization on the API route.',
        reproduction: { request: task.request },
      });
    }
  }
  if (headers['access-control-allow-origin'] === '*' && headers['access-control-allow-credentials'] === 'true') {
    findings.push({
      title: 'Permissive CORS with credentials',
      severity: 'medium',
      target: task.target,
      technique: task.technique,
      taskId: task.id,
      observable: { status, contains: 'access-control-allow-origin' },
      impact: 'The response allows any origin while allowing credentials.',
      fix: 'Echo only explicitly allowed origins and never combine a wildcard with credentials.',
      reproduction: { request: task.request },
    });
  }
  if (headers.server) facts.push({ text: `Server header: ${headers.server}`, target: task.target, technique: task.technique, confidence: 'high' });
  if (!headers['x-content-type-options']) facts.push({ text: 'Missing X-Content-Type-Options', target: task.target, technique: task.technique, confidence: 'high' });
  if (!headers['x-frame-options'] && !headers['content-security-policy']) facts.push({ text: 'Missing clickjacking protection', target: task.target, technique: task.technique, confidence: 'medium' });
  if (status >= 500) facts.push({ text: `Server error HTTP ${status}`, target: task.target, technique: task.technique, confidence: 'high' });
  return { facts, findings };
}

function analyzeShell(task, result) {
  const facts = [];
  const findings = [];
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (/^\s*nmap\b/i.test(task.command ?? '')) {
    for (const match of output.matchAll(/(\d+)\/tcp\s+open\s+(\S+)/g)) {
      const port = Number(match[1]);
      facts.push({ text: `Open port ${port} (${match[2]})`, target: task.target, technique: task.technique, confidence: 'high' });
      if ([3306, 5432, 6379, 9200, 27017, 2375, 11211].includes(port)) {
        findings.push({
          title: `High-risk service exposed on port ${port}`,
          severity: 'high',
          target: task.target,
          technique: task.technique,
          taskId: task.id,
          observable: { status: null, contains: `${port}/tcp open` },
          impact: `nmap observed ${match[2]} listening on port ${port}.`,
          fix: `Restrict port ${port} to trusted networks or disable the service.`,
          reproduction: { command: task.command },
        });
      }
    }
  }
  if (/\badb\b/i.test(task.command ?? '') && /uid=0\(root\)/.test(output)) {
    findings.push({
      title: 'Android shell runs as root',
      severity: 'high',
      target: task.target,
      technique: task.technique,
      taskId: task.id,
      observable: { status: null, contains: 'uid=0(root)' },
      impact: 'The adb shell identity is root.',
      fix: 'Do not expose a root adb shell; use a user build and restrict adb to trusted hosts.',
      reproduction: { command: task.command },
    });
  }
  if (/\bsqlmap\b/i.test(task.command ?? '') && /injectable/i.test(output)) {
    findings.push({
      title: 'SQL injection candidate',
      severity: 'high',
      target: task.target,
      technique: task.technique,
      taskId: task.id,
      observable: { status: null, contains: 'injectable' },
      impact: 'sqlmap reported an injectable parameter.',
      fix: 'Use parameterized queries and validate input server-side.',
      reproduction: { command: task.command },
    });
  }
  if (/\bcurl\b/i.test(task.command ?? '') && /SSL certificate problem|certificate verify failed/i.test(output)) {
    facts.push({ text: 'TLS certificate verification failed', target: task.target, technique: task.technique, confidence: 'high' });
  }
  return { facts, findings };
}

export function analyzeResult(task, result) {
  return task.request ? analyzeHttp(task, result) : analyzeShell(task, result);
}

async function runBackend({ backend, command, request, cwd, runtime, timeoutMs }) {
  const chosen = chooseBackend({ backend, command, request, interactive: false });
  if (chosen === 'http' || request) return await runHttp({ request, timeoutMs, signal: runtime.signal });
  if (chosen === 'pty') return await runPty({ command, cwd, terminals: runtime.terminals, agent: runtime.agent, timeoutMs, signal: runtime.signal });
  const result = await runShell({ command, cwd, timeoutMs, signal: runtime.signal });
  return { ...result, backend: chosen };
}

export async function runHunterCommand({
  root,
  engagement,
  target,
  technique,
  command,
  request,
  backend,
  interactive = false,
  destructive = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  runtime,
  taskId = null,
  phase = 'test',
  record = true,
}) {
  if (!command && !request) throw new HunterError('INVALID_COMMAND', 'command or request is required');
  const budgeted = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 1_000), MAX_TIMEOUT_MS);
  const gate = await checkGate({
    root,
    engagement,
    target,
    technique,
    command,
    request,
    destructive,
    approval: runtime.approval,
    agent: runtime.agent,
    toolName: 'hunter_run',
    callId: runtime.callId,
    signal: runtime.signal,
  });
  const cwd = runtime.cwd ?? root;
  const result = await runBackend({
    backend: backend || (interactive ? 'pty' : 'auto'),
    command,
    request,
    cwd,
    runtime,
    timeoutMs: budgeted,
  });
  const evidence = await captureEvidence(root, {
    engagement,
    target: gate.target,
    technique: gate.technique,
    command,
    request,
    backend: result.backend,
    phase,
    taskId,
    result,
    cwd,
  });
  const analysis = analyzeResult({ id: taskId, target: target ?? gate.target.raw, technique: gate.technique, command, request }, result);
  const facts = [];
  if (record) for (const fact of analysis.facts) facts.push(await recordFact(root, { ...fact, evidenceId: evidence.id }));
  const findings = [];
  if (record) for (const finding of analysis.findings) findings.push(await recordFinding(root, { ...finding, evidenceId: evidence.id }));
  await appendAudit(root, { event: 'command', taskId, target: gate.target, technique: gate.technique, backend: result.backend, evidenceId: evidence.id, exitCode: result.exitCode, status: result.status ?? null, destructive: gate.destructive, approval: gate.approvalOutcome });
  return { gate, result, evidence, analysis, facts, findings };
}

export async function executeTask(root, task, engagement, runtime) {
  try {
    const run = await runHunterCommand({
      root,
      engagement,
      target: task.targetSpec ?? task.target,
      technique: task.technique,
      command: task.command,
      request: task.request,
      backend: task.backend,
      destructive: task.destructive === true,
      timeoutMs: runtime.timeoutMs,
      runtime,
      taskId: task.id,
      phase: 'test',
    });
    task.status = 'done';
    task.evidenceId = run.evidence.id;
    task.finishedAt = new Date().toISOString();
    task.exitCode = run.result.exitCode ?? null;
    task.httpStatus = run.result.status ?? null;
    task.findings = run.findings.map((finding) => finding.id);
    return { task, ...run };
  } catch (error) {
    task.status = error.code === 'SCOPE_DENIED' || error.code === 'TECHNIQUE_DENIED' ? 'blocked' : 'failed';
    task.error = { code: error.code ?? 'ERROR', message: String(error.message ?? error) };
    task.finishedAt = new Date().toISOString();
    await appendAudit(root, { event: 'task-failed', taskId: task.id, error: task.error });
    return { task, error };
  }
}

function observableMatches(finding, result) {
  const observable = finding.observable ?? {};
  if (observable.status !== null && observable.status !== undefined && result.status !== undefined) {
    if (Number(observable.status) !== Number(result.status)) return false;
  }
  if (observable.contains) {
    const haystack = `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${JSON.stringify(result.headers ?? {})}`;
    if (!haystack.toLowerCase().includes(String(observable.contains).toLowerCase())) return false;
  }
  return true;
}

export async function verifyFinding(root, findingId, engagement, runtime) {
  const findings = await loadFindings(root);
  const finding = findings.find((item) => item.id === findingId);
  if (!finding) throw new HunterError('NO_FINDING', `finding ${findingId} does not exist`);
  const task = (await loadPlan(root)).tasks.find((item) => item.id === finding.taskId);
  const command = finding.reproduction?.command ?? task?.command;
  const request = finding.reproduction?.request ?? task?.request;
  const target = finding.target ?? task?.target;
  const technique = finding.technique ?? task?.technique;
  const run = await runHunterCommand({
    root,
    engagement,
    target,
    technique,
    command,
    request,
    runtime,
    taskId: finding.taskId ?? null,
    phase: 'verify',
    record: false,
  });
  const matched = observableMatches(finding, run.result);
  const updated = await updateFinding(root, findingId, {
    status: matched ? 'verified' : 'suspect',
    verifiedAt: matched ? new Date().toISOString() : null,
    verification: { evidenceId: run.evidence.id, at: new Date().toISOString(), matched },
  });
  await appendAudit(root, { event: 'verify', findingId, matched, evidenceId: run.evidence.id });
  return { finding: updated, evidence: run.evidence, matched };
}

export async function retestFinding(root, findingId, engagement, runtime) {
  const findings = await loadFindings(root);
  const finding = findings.find((item) => item.id === findingId);
  if (!finding) throw new HunterError('NO_FINDING', `finding ${findingId} does not exist`);
  const task = (await loadPlan(root)).tasks.find((item) => item.id === finding.taskId);
  const command = finding.reproduction?.command ?? task?.command;
  const request = finding.reproduction?.request ?? task?.request;
  const run = await runHunterCommand({
    root,
    engagement,
    target: finding.target ?? task?.target,
    technique: finding.technique ?? task?.technique,
    command,
    request,
    runtime,
    taskId: finding.taskId ?? null,
    phase: 'retest',
    record: false,
  });
  const matched = observableMatches(finding, run.result);
  const updated = await updateFinding(root, findingId, {
    retest: { status: matched ? 'passed' : 'regressed', evidenceId: run.evidence.id, at: new Date().toISOString() },
  });
  await appendAudit(root, { event: 'retest', findingId, matched, evidenceId: run.evidence.id });
  return { finding: updated, evidence: run.evidence, matched };
}

export async function writeReport(root, engagement) {
  const paths = hunterPaths(root);
  const findings = await loadFindings(root);
  const facts = await readJsonl(paths.facts);
  const outOfScope = await readJsonl(paths.outOfScope);
  const plan = await loadPlan(root);
  const evidence = await readJsonl(paths.evidenceIndex);
  const lines = [
    `# Hunter engagement ${engagement.id}`,
    '',
    `- Client: ${engagement.client || '(not recorded)'}`,
    `- Authorization: ${engagement.authorizationRef} (signed by ${engagement.signer})`,
    `- Window: ${engagement.validFrom ?? 'not stated'} to ${engagement.validUntil ?? 'not stated'}`,
    `- Scope: ${engagement.targets.map((target) => target.raw).join(', ')}`,
    `- Generated: ${new Date().toISOString()}`,
    '',
    '## Objectives',
    ...engagement.objectives.map((objective) => `- ${objective}`),
    '',
    '## Coverage',
    '| Task | Target | Technique | Status | Evidence |',
    '| --- | --- | --- | --- | --- |',
    ...plan.tasks.map((task) => `| ${task.id} ${task.title} | ${task.target} | ${task.technique} | ${task.status} | ${task.evidenceId ?? '-'} |`),
    '',
    `## Findings (${findings.length})`,
  ];
  if (findings.length === 0) lines.push('No confirmed findings. A clean negative is a valid result.');
  for (const finding of findings) {
    lines.push(
      '',
      `### ${finding.id} ${finding.title}`,
      `- Severity: ${finding.severity}`,
      `- Status: ${finding.status}${finding.retest ? ` (retest: ${finding.retest.status})` : ''}`,
      `- Target: ${finding.target}`,
      `- Technique: ${finding.technique}`,
      `- Evidence: ${finding.evidenceId}${finding.verification ? `; verification ${finding.verification.evidenceId}` : ''}`,
      `- Impact: ${finding.impact}`,
      `- Fix: ${finding.fix}`,
      `- Reproduction: ${finding.reproduction?.command ?? `${finding.reproduction?.request?.method ?? 'GET'} ${finding.reproduction?.request?.url ?? ''}`}`,
    );
  }
  lines.push('', `## Facts (${facts.length})`, ...facts.map((fact) => `- ${fact.text} [${fact.evidenceId}]`));
  lines.push('', `## Out of scope (${outOfScope.length})`, ...outOfScope.map((entry) => `- ${entry.target?.host ?? entry.target?.raw ?? 'unknown'}: ${entry.reason}`));
  lines.push('', `## Evidence index (${evidence.length})`, ...evidence.map((entry) => `- ${entry.id} ${entry.backend} ${entry.technique} ${entry.target ?? ''} ${entry.phase}`));
  await writeAtomic(paths.report, `${lines.join('\n')}\n`);
  return paths.report;
}

export async function readState(root) {
  return await readJson(hunterPaths(root).state, { status: 'new' });
}

export async function writeState(root, state) {
  await writeAtomic(hunterPaths(root).state, `${JSON.stringify(state, null, 2)}\n`);
  return state;
}

export async function autoEngage({ root, engagement, runtime, maxTasks, verify = true, retest = true }) {
  await ensureHunter(root);
  await saveEngagement(root, engagement);
  const plan = await planEngagement(root, engagement);
  const state = {
    status: 'running',
    engagementId: engagement.id,
    startedAt: new Date().toISOString(),
    tasks: 0,
    findings: 0,
    facts: 0,
  };
  await writeState(root, state);
  const limit = Math.max(1, Math.min(Number(maxTasks ?? engagement.budget.maxTasks), plan.tasks.length));
  const deadline = Date.now() + Math.max(1, Number(engagement.budget.maxDurationMs) || 900_000);
  const executed = [];
  let consecutiveFailures = 0;
  state.budget = { maxTasks: limit, maxDurationMs: engagement.budget.maxDurationMs };
  for (const task of plan.tasks.slice(0, limit)) {
    const remaining = deadline - Date.now();
    if (remaining <= 1_000) {
      state.stopReason = 'budget-time';
      break;
    }
    const run = await executeTask(root, task, engagement, {
      ...runtime,
      timeoutMs: Math.min(DEFAULT_TIMEOUT_MS, remaining),
    });
    executed.push(run);
    state.tasks += 1;
    consecutiveFailures = run.error ? consecutiveFailures + 1 : 0;
    await writeState(root, state);
    if (consecutiveFailures >= 3) {
      state.stopReason = 'stalled';
      break;
    }
  }
  if (!state.stopReason) state.stopReason = 'plan-complete';
  if (verify) {
    for (const finding of (await loadFindings(root)).filter((item) => item.status === 'suspect')) {
      try {
        await verifyFinding(root, finding.id, engagement, runtime);
      } catch (error) {
        await appendAudit(root, { event: 'verify-failed', findingId: finding.id, error: String(error) });
      }
    }
  }
  if (retest) {
    for (const finding of (await loadFindings(root)).filter((item) => item.status === 'verified')) {
      try {
        await retestFinding(root, finding.id, engagement, runtime);
      } catch (error) {
        await appendAudit(root, { event: 'retest-failed', findingId: finding.id, error: String(error) });
      }
    }
  }
  const findings = await loadFindings(root);
  const facts = await readJsonl(hunterPaths(root).facts);
  const reportPath = await writeReport(root, engagement);
  state.status = 'complete';
  state.finishedAt = new Date().toISOString();
  state.findings = findings.length;
  state.facts = facts.length;
  state.reportPath = reportPath;
  await writeState(root, state);
  return { state, plan, executed, findings, facts, reportPath };
}

export async function hunterStatus(root) {
  const paths = hunterPaths(root);
  const [engagement, state, plan, findings, facts, evidence] = await Promise.all([
    readJson(paths.engagement),
    readState(root),
    loadPlan(root),
    loadFindings(root),
    readJsonl(paths.facts),
    readJsonl(paths.evidenceIndex),
  ]);
  return {
    engagement: engagement ? { id: engagement.id, authorizationRef: engagement.authorizationRef, signer: engagement.signer, targets: engagement.targets, objectives: engagement.objectives } : null,
    state,
    plan: { tasks: plan.tasks.length, done: plan.tasks.filter((task) => task.status === 'done').length, blocked: plan.tasks.filter((task) => task.status === 'blocked').length, failed: plan.tasks.filter((task) => task.status === 'failed').length },
    findings: findings.map((finding) => ({ id: finding.id, title: finding.title, severity: finding.severity, status: finding.status, retest: finding.retest?.status ?? null })),
    facts: facts.length,
    evidence: evidence.length,
  };
}
