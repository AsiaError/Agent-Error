import 'package:dsh_app/companion/engagement/engagement_audit.dart';
import 'package:dsh_app/companion/engagement/engagement_gate.dart';
import 'package:dsh_app/companion/engagement/engagement_models.dart';
import 'package:flutter_test/flutter_test.dart';

final DateTime _now = DateTime.utc(2026, 3, 2, 10);

Engagement _engagement({
  String authorizationRef = 'PENTEST-2026-014',
  EngagementTier maxTier = EngagementTier.intrusive,
  bool allowDestructive = false,
  bool requirePerActionApproval = false,
  List<EngagementTarget>? targets,
}) {
  return Engagement(
    id: 'eng-1',
    client: 'Client',
    authorizationRef: authorizationRef,
    signer: 'ops@client.example',
    signedAt: DateTime.utc(2026, 2, 1),
    validFrom: DateTime.utc(2026, 2, 1),
    validUntil: DateTime.utc(2026, 4, 1),
    targets: targets ?? <EngagementTarget>[const EngagementTarget(value: 'app.example.com')],
    maxTier: maxTier,
    allowDestructive: allowDestructive,
    requirePerActionApproval: requirePerActionApproval,
  );
}

EngagementAction _action({String target = 'app.example.com', int? port, String technique = 'scan'}) =>
    EngagementAction(target: target, technique: technique, tool: 'bash', port: port);

void main() {
  test('an in-scope read-only action is allowed and recorded', () {
    final audit = EngagementAuditLog();
    final gate = EngagementGate(engagement: _engagement(), audit: audit, now: _now);
    final result = gate.authorize(_action(), tier: EngagementTier.readOnly);
    expect(result.decision, GateDecision.allow);
    expect(audit.length, 1);
    expect(audit.entries.single.decision, 'allow');
  });

  test('an out-of-scope action is denied and recorded as such', () {
    final audit = EngagementAuditLog();
    final gate = EngagementGate(engagement: _engagement(), audit: audit, now: _now);
    final result = gate.authorize(_action(target: 'other.example.com'), tier: EngagementTier.readOnly);
    expect(result.decision, GateDecision.deny);
    expect(result.reason, 'out_of_scope:other.example.com');
    expect(audit.entries.single.decision, 'deny');
  });

  test('an engagement without authorization denies everything', () {
    final gate = EngagementGate(engagement: _engagement(authorizationRef: ''), audit: EngagementAuditLog(), now: _now);
    expect(gate.authorize(_action(), tier: EngagementTier.readOnly).decision, GateDecision.deny);
  });

  test('an intrusive action is refused on a read-only engagement', () {
    final gate = EngagementGate(
      engagement: _engagement(maxTier: EngagementTier.readOnly),
      audit: EngagementAuditLog(),
      now: _now,
    );
    final result = gate.authorize(_action(), tier: EngagementTier.intrusive);
    expect(result.decision, GateDecision.deny);
    expect(result.reason, 'tier_exceeds_engagement:readOnly');
  });

  test('an engagement that permits destructive work runs it without stopping', () {
    final gate = EngagementGate(
      engagement: _engagement(maxTier: EngagementTier.destructive, allowDestructive: true),
      audit: EngagementAuditLog(),
      now: _now,
    );
    // Read a credential store, then use it to pull the database: one declaration
    // covers the whole chain, with no prompt between the two steps.
    final read = gate.authorize(_action(port: 5432, technique: 'credential_access'), tier: EngagementTier.intrusive);
    final dump = gate.authorize(_action(port: 5432, technique: 'data_exfiltration'), tier: EngagementTier.destructive);
    expect(read.decision, GateDecision.allow);
    expect(dump.decision, GateDecision.allow);
  });

  test('a destructive action needs an approval when the operator asked for one', () {
    final audit = EngagementAuditLog();
    final gate = EngagementGate(
      engagement: _engagement(
        maxTier: EngagementTier.destructive,
        allowDestructive: true,
        requirePerActionApproval: true,
      ),
      audit: audit,
      now: _now,
    );
    final action = _action(port: 443, technique: 'exploit');
    final first = gate.authorize(action, tier: EngagementTier.destructive);
    expect(first.decision, GateDecision.needsApproval);

    gate.approve(first.fingerprint);
    final second = gate.authorize(action, tier: EngagementTier.destructive);
    expect(second.decision, GateDecision.allow);

    // The approval must not carry over to another port on the same host.
    final otherPort = gate.authorize(_action(port: 8443, technique: 'exploit'), tier: EngagementTier.destructive);
    expect(otherPort.decision, GateDecision.needsApproval);
  });

  test('destructive work is refused outright when the engagement forbids it', () {
    final gate = EngagementGate(
      engagement: _engagement(maxTier: EngagementTier.destructive),
      audit: EngagementAuditLog(),
      now: _now,
    );
    final result = gate.authorize(_action(technique: 'exploit'), tier: EngagementTier.destructive);
    expect(result.decision, GateDecision.deny);
    expect(result.reason, 'destructive_not_permitted');
  });

  test('every decision lands in the audit chain and the chain verifies', () {
    final audit = EngagementAuditLog();
    final gate = EngagementGate(engagement: _engagement(), audit: audit, now: _now);
    gate.authorize(_action(), tier: EngagementTier.readOnly);
    gate.authorize(_action(target: 'other.example.com'), tier: EngagementTier.readOnly);
    gate.approve('bash\u0000exploit\u0000app.example.com\u0000443');
    expect(audit.length, 3);
    expect(audit.verify(), isTrue);
    expect(audit.headHash, isNot(EngagementAuditLog.genesisHash));
  });
}
