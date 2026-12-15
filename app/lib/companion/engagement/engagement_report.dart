/// The client-facing deliverable. Every claim in it points at an audit entry or
/// an evidence quote, and the chain digest is printed so a reader can verify it.
library;

import 'engagement_audit.dart';
import 'engagement_models.dart';

class EngagementFinding {
  const EngagementFinding({
    required this.id,
    required this.title,
    required this.severity,
    required this.target,
    this.evidenceQuote = '',
    this.verified = false,
  });

  final String id;
  final String title;

  /// critical | high | medium | low | info
  final String severity;
  final String target;
  final String evidenceQuote;
  final bool verified;

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'title': title,
    'severity': severity,
    'target': target,
    'evidenceQuote': evidenceQuote,
    'verified': verified,
  };
}

String renderEngagementReport({
  required Engagement engagement,
  required List<EngagementObjective> objectives,
  required List<EngagementFinding> findings,
  required EngagementAuditLog audit,
}) {
  final buffer = StringBuffer()
    ..writeln('# Engagement report — ${engagement.client}')
    ..writeln()
    ..writeln('- Engagement: `${engagement.id}`')
    ..writeln('- Authorization: `${engagement.authorizationRef}` signed by ${engagement.signer}')
    ..writeln('- Window: ${_date(engagement.validFrom)} → ${_date(engagement.validUntil)}')
    ..writeln('- Tier ceiling: ${engagement.maxTier.name}')
    ..writeln()
    ..writeln('## Scope')
    ..writeln();
  if (engagement.targets.isEmpty) {
    buffer.writeln('- No target was declared.');
  } else {
    for (final target in engagement.targets) {
      final ports = target.ports.isEmpty ? 'all ports' : 'ports ${(target.ports.toList()..sort()).join(', ')}';
      buffer.writeln('- `${target.value}` ($ports)');
    }
  }
  buffer
    ..writeln()
    ..writeln('## Objectives')
    ..writeln();
  for (final objective in objectives) {
    buffer.writeln('- **${objective.id}** (${objective.status}) — ${objective.statement}');
    for (final criterion in objective.successCriteria) {
      buffer.writeln('  - success: $criterion');
    }
  }
  buffer
    ..writeln()
    ..writeln('## Findings')
    ..writeln();
  if (findings.isEmpty) {
    buffer.writeln('- None recorded.');
  } else {
    for (final finding in findings) {
      final status = finding.verified ? 'verified' : 'unverified';
      buffer.writeln('- **${finding.id}** [${finding.severity}] $status — ${finding.title}');
      buffer.writeln('  - target: `${finding.target}`');
      if (finding.evidenceQuote.trim().isNotEmpty) {
        buffer.writeln('  - evidence: `${finding.evidenceQuote.trim()}`');
      }
    }
  }
  final verified = audit.verify();
  buffer
    ..writeln()
    ..writeln('## Audit')
    ..writeln()
    ..writeln('- Entries: ${audit.length}')
    ..writeln('- Head hash: `${audit.headHash}`')
    ..writeln('- Chain verified: ${verified ? 'yes' : 'NO — the log was modified after it was written'}');
  return buffer.toString().trimRight();
}

String _date(DateTime value) => value.toUtc().toIso8601String().split('T').first;
