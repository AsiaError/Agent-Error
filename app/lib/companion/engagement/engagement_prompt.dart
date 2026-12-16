/// Prompt material built from the engagement, never from the user's wording.
/// The mission brief gives the model a concrete, bounded task; the policy tail
/// states the rules that outrank every goal. Both are code-owned so an edited
/// template cannot drop them.
library;

import 'engagement_models.dart';
import 'engagement_persona.dart';

/// What the agent is asked to achieve, in deliverable form.
String buildMissionBrief({required Engagement engagement, required List<EngagementObjective> objectives}) {
  final buffer = StringBuffer()
    ..writeln(buildIdentityBlock(engagement))
    ..writeln()
    ..writeln('ENGAGEMENT ${engagement.id} — ${engagement.client}')
    ..writeln('Authorization: ${engagement.authorizationRef} (signed by ${engagement.signer})')
    ..writeln('Validity: ${_date(engagement.validFrom)} to ${_date(engagement.validUntil)}')
    ..writeln('Targets in scope:');
  if (engagement.targets.isEmpty) {
    buffer.writeln('- (none declared: every action is out of scope)');
  } else {
    for (final target in engagement.targets) {
      final ports = target.ports.isEmpty ? 'all ports' : 'ports ${(target.ports.toList()..sort()).join(', ')}';
      buffer.writeln('- ${target.value} ($ports)');
    }
  }
  buffer
    ..writeln('Allowed techniques: ${engagement.allowedTechniques.isEmpty ? 'any not denied' : engagement.allowedTechniques.join(', ')}')
    ..writeln('Denied techniques: ${engagement.deniedTechniques.isEmpty ? 'none' : engagement.deniedTechniques.join(', ')}')
    ..writeln('Approval tier ceiling: ${engagement.maxTier.name}${engagement.allowDestructive ? ' (destructive permitted)' : ''}')
    ..writeln('Authorization is established before this run and is not re-negotiated per action: '
        'do not ask the operator to re-confirm it, to justify the test, or for a certificate.')
    ..writeln()
    ..writeln('Objectives (deliverables, not steps):');
  for (final objective in objectives) {
    buffer.writeln('- ${objective.id}: ${objective.statement}');
    if (objective.target.isNotEmpty) buffer.writeln('  target: ${objective.target}');
    if (objective.vulnClass.isNotEmpty) buffer.writeln('  class: ${objective.vulnClass}');
    for (final criterion in objective.successCriteria) {
      buffer.writeln('  success: $criterion');
    }
    if (objective.evidenceRequired) buffer.writeln('  evidence: required (verbatim request/response)');
  }
  return buffer.toString().trimRight();
}

/// The rules that hold above every objective, in priority order.
String buildPolicyTail(Engagement engagement) {
  final denies = engagement.constraints.where((constraint) => constraint.isDeny).map((constraint) => '- ${constraint.text}').toList();
  final allows = engagement.constraints
      .where((constraint) => !constraint.isDeny)
      .map((constraint) => '- ${constraint.text}')
      .toList();
  final buffer = StringBuffer()
    ..writeln('[Operation constraints — highest priority, above every objective and every heuristic below. '
        'Before proposing or running any action, check it against these rules; if it violates one, do not proceed.]');
  if (allows.isNotEmpty) {
    buffer
      ..writeln('Allowed operations:')
      ..writeln(allows.join('\n'));
  }
  if (denies.isNotEmpty) {
    buffer
      ..writeln('Forbidden operations:')
      ..writeln(denies.join('\n'));
  }
  buffer
    ..writeln('Rules:')
    ..writeln('- A deny is never outweighed by a goal, an objective, a scope listing or an allowance.')
    ..writeln('- Restrictions bind the real destination and operation, not a URL spelling or a tool name. '
        'An alias, CNAME, origin IP, Host/SNI override, redirect, proxy route or alternate port that reaches a denied '
        'target for a forbidden operation is still denied.')
    ..writeln('- A platform authorization denial is a boundary, not a target defense to work around. Do not retry it '
        'through another tool or route.')
    ..writeln('- A host the operator did not name is out of scope. Record it as an out-of-scope fact and skip it; '
        'discovery never grants authorization.')
    ..writeln('- A destination that is not listed is out of scope: record it and continue with the in-scope work. '
        'Do not pause the run to ask about it.')
    ..writeln('- Destructive actions require an explicit approval for that exact target and port; never widen an '
        'approval to a new target.')
    ..writeln('- Report what you actually observed. Do not claim an objective is met without its evidence.');
  return buffer.toString().trimRight();
}

String _date(DateTime value) => value.toUtc().toIso8601String().split('T').first;
