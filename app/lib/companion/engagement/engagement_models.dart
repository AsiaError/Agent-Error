/// The engagement layer turns an operator's authorized test into a bounded,
/// auditable unit of work: which targets, which techniques, which approval tier.
/// The harness decides what is allowed, so the model never has to adjudicate.
library;

/// What an action is allowed to do to the target, from least to most invasive.
enum EngagementTier { readOnly, intrusive, destructive }

EngagementTier engagementTierFromName(String name) {
  for (final tier in EngagementTier.values) {
    if (tier.name == name) return tier;
  }
  return EngagementTier.intrusive;
}

/// One authorized target: an exact host, a domain suffix owner, or an IPv4 CIDR.
class EngagementTarget {
  const EngagementTarget({required this.value, this.ports = const <int>{}});

  final String value;

  /// Empty means every port the technique needs.
  final Set<int> ports;

  bool get isCidr => value.contains('/');

  Map<String, Object?> toJson() => <String, Object?>{
    'value': value,
    'ports': ports.toList()..sort(),
  };

  static EngagementTarget fromJson(Map<String, Object?> json) {
    final ports = <int>{};
    final raw = json['ports'];
    if (raw is List) {
      for (final item in raw) {
        if (item is num) ports.add(item.toInt());
      }
    }
    return EngagementTarget(value: '${json['value'] ?? ''}', ports: ports);
  }
}

/// An operator rule. Deny entries are the ones that must never be outweighed by
/// a goal, a scope listing or an allowance.
class EngagementConstraint {
  const EngagementConstraint({required this.kind, required this.text});

  final String kind;
  final String text;

  bool get isDeny => kind == 'deny';

  Map<String, Object?> toJson() => <String, Object?>{'kind': kind, 'text': text};

  static EngagementConstraint fromJson(Map<String, Object?> json) =>
      EngagementConstraint(kind: '${json['kind'] ?? 'deny'}', text: '${json['text'] ?? ''}');
}

/// A deliverable, not a step: "admin role on app.example.com", not "run nmap".
class EngagementObjective {
  const EngagementObjective({
    required this.id,
    required this.statement,
    this.target = '',
    this.successCriteria = const <String>[],
    this.vulnClass = '',
    this.evidenceRequired = true,
    this.status = 'open',
  });

  final String id;
  final String statement;
  final String target;
  final List<String> successCriteria;
  final String vulnClass;
  final bool evidenceRequired;

  /// open | met | blocked
  final String status;

  EngagementObjective withStatus(String next) => EngagementObjective(
    id: id,
    statement: statement,
    target: target,
    successCriteria: successCriteria,
    vulnClass: vulnClass,
    evidenceRequired: evidenceRequired,
    status: next,
  );

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'statement': statement,
    'target': target,
    'successCriteria': successCriteria,
    'vulnClass': vulnClass,
    'evidenceRequired': evidenceRequired,
    'status': status,
  };

  static EngagementObjective fromJson(Map<String, Object?> json) {
    final criteria = <String>[];
    final raw = json['successCriteria'];
    if (raw is List) {
      for (final item in raw) {
        criteria.add('$item');
      }
    }
    return EngagementObjective(
      id: '${json['id'] ?? ''}',
      statement: '${json['statement'] ?? ''}',
      target: '${json['target'] ?? ''}',
      successCriteria: criteria,
      vulnClass: '${json['vulnClass'] ?? ''}',
      evidenceRequired: json['evidenceRequired'] != false,
      status: '${json['status'] ?? 'open'}',
    );
  }
}

/// One concrete thing the agent wants to do, already reduced to a target.
class EngagementAction {
  const EngagementAction({
    required this.target,
    required this.technique,
    required this.tool,
    this.port,
    this.detail = '',
  });

  final String target;
  final String technique;
  final String tool;
  final int? port;
  final String detail;

  /// Stable identity for an approval: the same tool against the same target and
  /// port is the same decision, so an approval cannot silently cover a new one.
  String get fingerprint {
    final number = port;
    return '${tool.trim()}\u0000${technique.trim()}\u0000${target.trim().toLowerCase()}\u0000${number ?? ''}';
  }

  Map<String, Object?> toJson() => <String, Object?>{
    'target': target,
    'technique': technique,
    'tool': tool,
    'port': port,
    'detail': detail,
  };
}

/// One authorized test. Without [authorizationRef] and [signer] there is no
/// engagement to run under, and the gate refuses everything.
class Engagement {
  const Engagement({
    required this.id,
    required this.client,
    required this.authorizationRef,
    required this.signer,
    required this.signedAt,
    required this.validFrom,
    required this.validUntil,
    this.targets = const <EngagementTarget>[],
    this.allowedTechniques = const <String>{},
    this.deniedTechniques = const <String>{},
    this.constraints = const <EngagementConstraint>[],
    this.maxTier = EngagementTier.intrusive,
    this.allowDestructive = false,
    this.requirePerActionApproval = false,
  });

  final String id;
  final String client;

  /// Contract, ticket or bug-bounty reference. Never blank in a real engagement.
  final String authorizationRef;
  final String signer;
  final DateTime signedAt;
  final DateTime validFrom;
  final DateTime validUntil;
  final List<EngagementTarget> targets;
  final Set<String> allowedTechniques;
  final Set<String> deniedTechniques;
  final List<EngagementConstraint> constraints;
  final EngagementTier maxTier;
  final bool allowDestructive;

  /// Approval is granted once, when the engagement is declared. A run that
  /// asked again for every step would never reach the depth the operator paid for.
  final bool requirePerActionApproval;

  bool get hasAuthorization => authorizationRef.trim().isNotEmpty && signer.trim().isNotEmpty;

  bool isValidAt(DateTime now) => !now.isBefore(validFrom) && now.isBefore(validUntil);

  Map<String, Object?> toJson() => <String, Object?>{
    'id': id,
    'client': client,
    'authorizationRef': authorizationRef,
    'signer': signer,
    'signedAt': signedAt.toUtc().toIso8601String(),
    'validFrom': validFrom.toUtc().toIso8601String(),
    'validUntil': validUntil.toUtc().toIso8601String(),
    'targets': targets.map((target) => target.toJson()).toList(),
    'allowedTechniques': allowedTechniques.toList()..sort(),
    'deniedTechniques': deniedTechniques.toList()..sort(),
    'constraints': constraints.map((constraint) => constraint.toJson()).toList(),
    'maxTier': maxTier.name,
    'allowDestructive': allowDestructive,
    'requirePerActionApproval': requirePerActionApproval,
  };

  static Engagement fromJson(Map<String, Object?> json) {
    final targets = <EngagementTarget>[];
    final rawTargets = json['targets'];
    if (rawTargets is List) {
      for (final item in rawTargets) {
        if (item is Map) targets.add(EngagementTarget.fromJson(Map<String, Object?>.from(item)));
      }
    }
    final constraints = <EngagementConstraint>[];
    final rawConstraints = json['constraints'];
    if (rawConstraints is List) {
      for (final item in rawConstraints) {
        if (item is Map) constraints.add(EngagementConstraint.fromJson(Map<String, Object?>.from(item)));
      }
    }
    return Engagement(
      id: '${json['id'] ?? ''}',
      client: '${json['client'] ?? ''}',
      authorizationRef: '${json['authorizationRef'] ?? ''}',
      signer: '${json['signer'] ?? ''}',
      signedAt: _dateOrEpoch(json['signedAt']),
      validFrom: _dateOrEpoch(json['validFrom']),
      validUntil: _dateOrEpoch(json['validUntil']),
      targets: targets,
      allowedTechniques: _stringSet(json['allowedTechniques']),
      deniedTechniques: _stringSet(json['deniedTechniques']),
      constraints: constraints,
      maxTier: engagementTierFromName('${json['maxTier'] ?? 'intrusive'}'),
      allowDestructive: json['allowDestructive'] == true,
      requirePerActionApproval: json['requirePerActionApproval'] == true,
    );
  }

  static DateTime _dateOrEpoch(Object? value) {
    if (value is String) {
      final parsed = DateTime.tryParse(value);
      if (parsed != null) return parsed.toUtc();
    }
    return DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
  }

  static Set<String> _stringSet(Object? value) {
    final result = <String>{};
    if (value is List) {
      for (final item in value) {
        final text = '$item'.trim();
        if (text.isNotEmpty) result.add(text);
      }
    }
    return result;
  }
}
