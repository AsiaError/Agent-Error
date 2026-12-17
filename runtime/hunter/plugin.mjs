// DSH plugin surface for the Hunter engine. The model gets planner, worker,
// verification and evidence tools; every target action still passes the
// engine's scope, technique and approval gate.
import path from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import * as hunter from './engine.mjs';

export const name = 'tool-hunter';
export const inject = ['tools', 'systemPrompt', 'workingDirectory'];

const objectOutput = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
};

function requireAgent(agent) {
  if (!agent) throw new Error('hunter tools require an agent');
  return agent;
}

async function rootFor(ctx, exec) {
  const cwd = await ctx.workingDirectory.ensure(requireAgent(exec.agent), exec.signal);
  return path.resolve(cwd);
}

function runtimeFor(ctx, exec, root) {
  return {
    agent: exec.agent,
    callId: exec.callId,
    signal: exec.signal,
    cwd: root,
    terminals: ctx.get('terminals'),
    approval: ctx.get('approval'),
  };
}

function taskFromPlan(plan, taskId) {
  const task = plan.tasks.find((item) => item.id === taskId);
  if (!task) throw new hunter.HunterError('NO_TASK', `task ${taskId} does not exist in hunter/plan.json`);
  return task;
}

export function apply(ctx, config = {}) {
  ctx.systemPrompt.section({
    name: 'tool:hunter',
    order: 950,
    text: [
      'Hunter mode is a real engagement engine, not a prompt. Use hunter_engage to record the authorization and scope, hunter_plan to build the coverage tree, and hunter_auto to run the planner/worker loop.',
      'All target interaction goes through hunter_run or hunter_auto. The engine rejects targets outside engagement.targets, denied techniques, tier violations, and destructive actions without a one-shot user approval.',
      'Every executed test writes raw command/stdout/stderr and a sha256 manifest under hunter/evidence/. Never claim a finding without its evidence id. hunter_verify reproduces a candidate; hunter_retest re-runs a verified finding after a change.',
      'Do not attempt to run raw shell commands: this preset exposes no bash or terminal tool. Use hunter_run with command or request; the engine chooses the shell, PTY, adb, ssh or HTTP backend.',
    ].join(' '),
  });

  ctx.tools.register(defineTool({
    name: 'hunter_engage',
    description: 'Record an authorized engagement: authorization reference, signer, validity window, targets, allowed/denied techniques, tier ceiling and objectives. This is required before hunter_plan or hunter_run.',
    parameters: {
      engagement: { type: 'object', additionalProperties: true, required: true, description: 'Engagement object with id, client, authorizationRef, signer, validFrom, validUntil, targets, allowedTechniques, deniedTechniques, tierCeiling, objectives and budget.' },
      overwrite: { type: 'boolean', description: 'Replace an existing hunter/engagement.json.' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const existing = await hunter.loadEngagement(root).catch(() => null);
      if (existing && args.overwrite !== true) {
        throw new hunter.HunterError('ENGAGEMENT_EXISTS', 'hunter/engagement.json already exists; pass overwrite:true to replace it');
      }
      const engagement = await hunter.saveEngagement(root, args.engagement);
      return {
        engagement: {
          id: engagement.id,
          authorizationRef: engagement.authorizationRef,
          signer: engagement.signer,
          targets: engagement.targets,
          allowedTechniques: engagement.allowedTechniques,
          deniedTechniques: engagement.deniedTechniques,
          tierCeiling: engagement.tierCeiling,
          objectives: engagement.objectives,
        },
        path: hunter.hunterPaths(root).engagement,
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_plan',
    description: 'Build or refresh the deterministic coverage tree for the recorded engagement. Each task names its target, technique, expected observable, success criterion and kill criterion.',
    parameters: {
      refresh: { type: 'boolean', description: 'Rebuild even when hunter/plan.json already exists.' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      const existing = await hunter.loadPlan(root);
      const plan = existing.tasks?.length && args.refresh !== true ? existing : await hunter.planEngagement(root, engagement);
      return { engagementId: engagement.id, tasks: plan.tasks, path: hunter.hunterPaths(root).plan };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_run',
    description: 'Run one gated target action. Provide taskId from the plan, or target plus command/request. The engine enforces scope, allowed/denied techniques, tier ceiling and one-shot approval for destructive actions, then stores evidence.',
    parameters: {
      taskId: { type: 'string', description: 'Plan task id to execute. Its target, technique, command or request are used unless overridden.' },
      target: { type: 'string', description: 'Target URL or host when taskId is omitted.' },
      technique: { type: 'string', description: 'Technique name (recon, http, tls, misconfiguration, access-control, android, network, injection, exploit, ...).' },
      command: { type: 'string', description: 'Shell command to run through the selected backend.' },
      request: { type: 'object', additionalProperties: true, description: 'HTTP request {url, method, headers, body} to run through the HTTP backend.' },
      backend: { type: 'string', description: 'auto, shell, pty, adb, ssh or http.' },
      interactive: { type: 'boolean', description: 'Prefer the PTY backend for an interactive program.' },
      destructive: { type: 'boolean', description: 'Mark the action destructive; the engine then requires a one-shot user approval.' },
      timeoutMs: { type: 'integer', description: 'Command or request timeout in milliseconds.' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      const plan = await hunter.loadPlan(root);
      const task = args.taskId ? taskFromPlan(plan, args.taskId) : null;
      const target = args.target ?? task?.targetSpec ?? task?.target;
      if (!target && !args.request?.url) throw new hunter.HunterError('INVALID_COMMAND', 'target or request.url is required when taskId is omitted');
      const run = await hunter.runHunterCommand({
        root,
        engagement,
        target,
        technique: args.technique ?? task?.technique,
        command: args.command ?? task?.command,
        request: args.request ?? task?.request,
        backend: args.backend ?? task?.backend,
        interactive: args.interactive === true,
        destructive: args.destructive === true || task?.destructive === true,
        timeoutMs: args.timeoutMs,
        runtime: runtimeFor(ctx, exec, root),
        taskId: task?.id ?? null,
        phase: 'manual',
      });
      return {
        taskId: task?.id ?? null,
        gate: run.gate,
        backend: run.result.backend,
        exitCode: run.result.exitCode ?? null,
        status: run.result.status ?? null,
        evidenceId: run.evidence.id,
        output: run.result.stdout,
        stderr: run.result.stderr,
        findings: run.findings.map((finding) => ({ id: finding.id, title: finding.title, severity: finding.severity, status: finding.status })),
        facts: run.facts.map((fact) => fact.text),
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_auto',
    description: 'Run the autonomous planner/worker loop: plan, execute up to maxTasks, verify every suspect finding, retest every verified finding, and write hunter/report.md.',
    parameters: {
      maxTasks: { type: 'integer', description: 'Maximum number of planned tasks to execute.' },
      verify: { type: 'boolean', description: 'Reproduce suspect findings (default true).' },
      retest: { type: 'boolean', description: 'Re-run verified findings (default true).' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      const result = await hunter.autoEngage({
        root,
        engagement,
        runtime: runtimeFor(ctx, exec, root),
        maxTasks: args.maxTasks,
        verify: args.verify !== false,
        retest: args.retest !== false,
      });
      return {
        state: result.state,
        tasks: result.executed.map((item) => ({ id: item.task.id, title: item.task.title, status: item.task.status, evidenceId: item.task.evidenceId ?? null, error: item.task.error ?? null })),
        findings: result.findings.map((finding) => ({ id: finding.id, title: finding.title, severity: finding.severity, status: finding.status, retest: finding.retest?.status ?? null, evidenceId: finding.evidenceId })),
        facts: result.facts.length,
        reportPath: result.reportPath,
      };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_verify',
    description: 'Reproduce one suspect finding with the smallest recorded command or request and mark it verified or still suspect.',
    parameters: {
      findingId: { type: 'string', required: true, description: 'Finding id such as H-001.' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      const result = await hunter.verifyFinding(root, args.findingId, engagement, runtimeFor(ctx, exec, root));
      return { finding: result.finding, evidenceId: result.evidence.id, matched: result.matched };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_retest',
    description: 'Re-run a verified finding after a change and record whether it still passes or regressed.',
    parameters: {
      findingId: { type: 'string', required: true, description: 'Finding id such as H-001.' },
    },
    output: objectOutput,
    async execute(args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      const result = await hunter.retestFinding(root, args.findingId, engagement, runtimeFor(ctx, exec, root));
      return { finding: result.finding, evidenceId: result.evidence.id, matched: result.matched };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_status',
    description: 'Read the current engagement, plan progress, findings, facts and evidence count without changing state.',
    parameters: {},
    output: objectOutput,
    async execute(_args, exec) {
      return await hunter.hunterStatus(await rootFor(ctx, exec));
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_report',
    description: 'Write hunter/report.md from the current state, findings, facts, coverage and out-of-scope log.',
    parameters: {},
    output: objectOutput,
    async execute(_args, exec) {
      const root = await rootFor(ctx, exec);
      const engagement = await hunter.loadEngagement(root);
      return { reportPath: await hunter.writeReport(root, engagement) };
    },
  }));

  ctx.tools.register(defineTool({
    name: 'hunter_evidence',
    description: 'Read one evidence record by id: raw command, stdout, stderr and the sha256 manifest.',
    parameters: {
      evidenceId: { type: 'string', required: true, description: 'Evidence id such as ev-...' },
    },
    output: objectOutput,
    async execute(args, exec) {
      return await hunter.readEvidence(await rootFor(ctx, exec), args.evidenceId);
    },
  }));
}
