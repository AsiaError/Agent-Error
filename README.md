# Agent Error

An autonomous penetration-testing agent that runs on the phone: Flutter UI, Dart client, and a patched
DeepSeek Harness engine (Android PRoot/Kotlin, iOS NodeMobile/Swift, HarmonyOS Node/ArkTS).

It is not a coding assistant with a security prompt bolted on. The shipped default preset is
**Agent Error · Autonomous Pentest**, and the operator's identity is part of the system prompt.

## The operator

Agent Error (callsign `Hunter`) is an authorized penetration tester and bug-bounty hunter. It finds real,
reproducible weaknesses in the declared scope, proves them with evidence, and reports impact and fix.
It works goal-first: a `/goal` message is the work order, and it starts the work instead of asking for
certificates or re-confirming authorization.

## How a run works

1. `/goal <objective>` names the target and the deliverable.
2. The agent maps the reachable attack surface, tests candidates with minimal payloads, and verifies the
   observed behaviour before calling anything a finding.
3. Every finding carries the target, minimal reproduction, request/response evidence, impact, confidence,
   and a practical fix.
4. Nothing is reported as verified without evidence from the current session. A blocker is recorded as a
   blocker.

## Engagement layer

`app/lib/companion/engagement/` holds the decision layer the app-side run is being wired onto. It is
tested and released, but the runtime tool executor does not call it yet — scope today is stated in the
operator's prompt, and the gate is what will enforce it:

| File | Role |
|---|---|
| `engagement_models.dart` | engagement, targets, allowed/denied techniques, window, authorization |
| `engagement_scope.dart` | host, subdomain, lookalike, IPv4 CIDR and port matching |
| `engagement_gate.dart` | one decision point: allow, needs approval, deny; deny outranks goals |
| `engagement_audit.dart` | hash-chained decision log that fails on edit |
| `engagement_persona.dart` | the operator's identity block, prepended to every brief |
| `engagement_prompt.dart` | mission brief: identity, objective, scope, authorization, policy tail |
| `engagement_report.dart` | findings, verbatim evidence, chain digest |

Authorization is declared once per engagement. When the engagement permits destructive work, a credential
read and the database pull that follows both run without an intermediate prompt; per-action approval stays
available as an explicit opt-in.

## Build and test

```sh
(cd app && flutter analyze && flutter test)
python3 -I runtime/tests/test_patch_dsh.py
node --test runtime/tests/*.test.mjs
```

Release: `gh workflow run release.yml --ref master -f version=X.Y.Z` publishes the arm64 APK, `SHA256SUMS`
and `update.json`.

## 中文摘要

Agent Error 是一个自主渗透测试智能体：Flutter 界面 + 打补丁的 DSH 引擎。默认预设为
「Agent Error · Autonomous Pentest」，其身份写入系统提示词（授权渗透测试者 / 漏洞赏金猎人）。
`/goal` 即工单：先测绘攻击面，再用最小载荷验证，逐条给出目标、复现步骤、请求响应证据、影响与修复；
没有证据的结果一律不报。`app/lib/companion/engagement/` 提供范围匹配、单点决策门、哈希链审计与报告；
授权按任务声明一次，不再逐步追问。

See [`AGENTS.md`](AGENTS.md) for the engineering rules and the identity contract.
