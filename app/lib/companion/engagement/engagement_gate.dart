/// The single choke point every autonomous action passes through. The harness,
/// not the model, decides: in scope, allowed technique, affordable tier, and an
/// explicit approval for anything destructive.
library;

import 'engagement_audit.dart';
import 'engagement_models.dart';
import 'engagement_scope.dart';

enum GateDecision { allow, needsApproval, deny }

class GateResult {
  const GateResult({required this.decision, required this.reason, required this.fingerprint});

  final GateDecision decision;
  final String reason;
  final String fingerprint;

  bool get allowed => decision == GateDecision.allow;

  Map<String, Object?> toJson() => <String, Object?>{
    'decision': decision.name,
    'reason': reason,
    'fingerprint': fingerprint,
  };
}

class EngagementGate {
  EngagementGate({required this.engagement, required this.audit, DateTime? now}) : now = (now ?? DateTime.now()).toUtc();

  final Engagement engagement;
  final EngagementAuditLog audit;
  final DateTime now;

  final Set<String> _approved = <String>{};

  Set<String> get approvedFingerprints => Set<String>.unmodifiable(_approved);

  /// Records the operator's consent for one exact action fingerprint.
  void approve(String fingerprint, {String approver = 'operator'}) {
    final key = fingerprint.trim();
    if (key.isEmpty) return;
    _approved.add(key);
    audit.append(
      actor: approver,
      action: 'approve',
      decision: 'approved',
      detail: key,
      at: now,
    );
  }

  GateResult authorize(EngagementAction action, {EngagementTier tier = EngagementTier.readOnly, String actor = 'agent'}) {
    final fingerprint = action.fingerprint;
    final verdict = EngagementScope(engagement: engagement, now: now).evaluate(action);
    if (!verdict.inScope) {
      return _record(action, GateDecision.deny, verdict.reason, actor);
    }
    if (tier == EngagementTier.destructive && !engagement.allowDestructive) {
      return _record(action, GateDecision.deny, 'destructive_not_permitted', actor);
    }
    if (tier.index > engagement.maxTier.index) {
      return _record(action, GateDecision.deny, 'tier_exceeds_engagement:${engagement.maxTier.name}', actor);
    }
    if (tier == EngagementTier.destructive && !_approved.contains(fingerprint) && engagement.requirePerActionApproval) {
      return _record(action, GateDecision.needsApproval, 'approval_required:$fingerprint', actor);
    }
    return _record(action, GateDecision.allow, verdict.reason, actor);
  }

  GateResult _record(EngagementAction action, GateDecision decision, String reason, String actor) {
    audit.append(
      actor: actor,
      action: '${action.tool} ${action.technique}'.trim(),
      decision: decision.name,
      detail: '${action.target}${action.port == null ? '' : ':${action.port}'} $reason',
      at: now,
    );
    return GateResult(decision: decision, reason: reason, fingerprint: action.fingerprint);
  }
}
