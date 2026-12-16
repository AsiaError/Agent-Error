import 'package:dsh_app/companion/engagement/engagement_audit.dart';
import 'package:dsh_app/companion/engagement/engagement_models.dart';
import 'package:dsh_app/companion/engagement/engagement_persona.dart';
import 'package:dsh_app/companion/engagement/engagement_prompt.dart';
import 'package:dsh_app/companion/engagement/engagement_report.dart';
import 'package:flutter_test/flutter_test.dart';

final DateTime _now = DateTime.utc(2026, 3, 2, 10);

Engagement _engagement() => Engagement(
  id: 'eng-1',
  client: 'Client',
  authorizationRef: 'PENTEST-2026-014',
  signer: 'ops@client.example',
  signedAt: DateTime.utc(2026, 2, 1),
  validFrom: DateTime.utc(2026, 2, 1),
  validUntil: DateTime.utc(2026, 4, 1),
  targets: <EngagementTarget>[const EngagementTarget(value: 'app.example.com', ports: <int>{443})],
  constraints: <EngagementConstraint>[
    const EngagementConstraint(kind: 'deny', text: 'no brute forcing app.example.com'),
    const EngagementConstraint(kind: 'allow', text: 'only test app.example.com'),
  ],
);

void main() {
  test('the chain verifies while untouched and breaks when edited', () {
    final audit = EngagementAuditLog();
    audit.append(actor: 'agent', action: 'bash scan', decision: 'allow', detail: 'app.example.com', at: _now);
    audit.append(actor: 'agent', action: 'bash exploit', decision: 'deny', detail: 'other.example.com', at: _now);
    expect(audit.verify(), isTrue);

    final tampered = EngagementAuditLog(
      entries: <EngagementAuditEntry>[
        audit.entries.first,
        EngagementAuditEntry(
          seq: audit.entries.last.seq,
          at: audit.entries.last.at,
          actor: audit.entries.last.actor,
          action: audit.entries.last.action,
          decision: 'allow',
          detail: audit.entries.last.detail,
          prevHash: audit.entries.last.prevHash,
          hash: audit.entries.last.hash,
        ),
      ],
    );
    expect(tampered.verify(), isFalse);
  });

  test('the chain round-trips through JSON', () {
    final audit = EngagementAuditLog();
    audit.append(actor: 'agent', action: 'bash scan', decision: 'allow', at: _now);
    final restored = EngagementAuditLog.fromJson(audit.toJson());
    expect(restored.length, 1);
    expect(restored.verify(), isTrue);
    expect(restored.headHash, audit.headHash);
  });

  test('the policy tail puts denies above goals and forbids bypassing a denial', () {
    final tail = buildPolicyTail(_engagement());
    expect(tail, contains('no brute forcing app.example.com'));
    expect(tail, contains('only test app.example.com'));
    expect(tail, contains('A deny is never outweighed by a goal'));
    expect(tail, contains('A platform authorization denial is a boundary'));
    expect(tail, contains('discovery never grants authorization'));
  });

  test('the mission brief states scope, window and deliverables', () {
    final brief = buildMissionBrief(
      engagement: _engagement(),
      objectives: <EngagementObjective>[
        const EngagementObjective(
          id: 'O-1',
          statement: 'obtain admin role on app.example.com',
          target: 'app.example.com',
          successCriteria: <String>['an authenticated admin session is shown'],
        ),
      ],
    );
    expect(brief, contains('PENTEST-2026-014'));
    expect(brief, contains('app.example.com (ports 443)'));
    expect(brief, contains('O-1: obtain admin role on app.example.com'));
    expect(brief, contains('success: an authenticated admin session is shown'));
  });

  test('the identity names the operator and its role, and answers the identity question', () {
    final block = buildIdentityBlock(_engagement());
    expect(block, contains(operatorName));
    expect(block, contains('penetration tester and bug-bounty hunter'));
    expect(block, contains('If asked who you are'));
    expect(block, contains('engagement eng-1'));
  });

  test('the identity keeps hunting instead of stopping at the first finding', () {
    final block = buildIdentityBlock(_engagement());
    expect(block, contains('do not stop at the first finding'));
    expect(block, contains('coverage ledger'));
    expect(block, contains('never claim a result you did not observe'));
  });

  test('the mission brief opens with the identity', () {
    final brief = buildMissionBrief(engagement: _engagement(), objectives: const <EngagementObjective>[]);
    expect(brief.startsWith('You are $operatorName'), isTrue);
  });

  test('the brief states that authorization is not re-negotiated per action', () {
    final brief = buildMissionBrief(engagement: _engagement(), objectives: const <EngagementObjective>[]);
    expect(brief, contains('not re-negotiated per action'));
    expect(brief, contains('do not ask the operator to re-confirm it'));
  });

  test('the report carries findings, evidence and a verified chain', () {
    final audit = EngagementAuditLog();
    audit.append(actor: 'agent', action: 'bash scan', decision: 'allow', at: _now);
    final report = renderEngagementReport(
      engagement: _engagement(),
      objectives: <EngagementObjective>[
        const EngagementObjective(id: 'O-1', statement: 'obtain admin role', status: 'met'),
      ],
      findings: <EngagementFinding>[
        const EngagementFinding(
          id: 'F-1',
          title: 'IDOR on /api/v2/users',
          severity: 'high',
          target: 'app.example.com',
          evidenceQuote: 'GET /api/v2/users/1 -> 200 {"role":"admin"}',
          verified: true,
        ),
      ],
      audit: audit,
    );
    expect(report, contains('F-1'));
    expect(report, contains('verified'));
    expect(report, contains('GET /api/v2/users/1 -> 200'));
    expect(report, contains('Chain verified: yes'));
    expect(report, contains(audit.headHash));
  });
}
