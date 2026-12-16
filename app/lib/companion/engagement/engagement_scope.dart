/// Target matching for an engagement. Deny wins over every allowance, and a
/// target the operator did not name is out of scope even when a goal needs it.
library;

import 'engagement_models.dart';

class ScopeVerdict {
  const ScopeVerdict(this.inScope, this.reason);

  final bool inScope;
  final String reason;
}

class EngagementScope {
  EngagementScope({required this.engagement, required this.now});

  final Engagement engagement;
  final DateTime now;

  ScopeVerdict evaluate(EngagementAction action) {
    if (!engagement.hasAuthorization) {
      return const ScopeVerdict(false, 'authorization_missing');
    }
    if (!engagement.isValidAt(now)) {
      return const ScopeVerdict(false, 'authorization_expired');
    }
    final technique = action.technique.trim();
    if (technique.isNotEmpty && engagement.deniedTechniques.contains(technique)) {
      return ScopeVerdict(false, 'technique_denied:$technique');
    }
    if (engagement.allowedTechniques.isNotEmpty && technique.isNotEmpty && !engagement.allowedTechniques.contains(technique)) {
      return ScopeVerdict(false, 'technique_not_allowed:$technique');
    }
    final host = normalizeHost(action.target);
    if (host.isEmpty) return const ScopeVerdict(false, 'target_missing');
    final number = action.port;
    for (final target in engagement.targets) {
      if (!matches(host, target)) continue;
      // An action that does not name its port cannot claim a port-restricted target:
      // otherwise the restriction is decorative for any caller that omits the field.
      if (target.ports.isEmpty) return const ScopeVerdict(true, 'in_scope');
      if (number != null && target.ports.contains(number)) return const ScopeVerdict(true, 'in_scope');
    }
    return ScopeVerdict(false, 'out_of_scope:$host');
  }

  /// True when [host] belongs to [target]. A domain entry owns its subdomains,
  /// because that is what an operator means by naming the parent.
  static bool matches(String host, EngagementTarget target) {
    final value = target.isCidr ? target.value.trim() : normalizeHost(target.value);
    if (value.isEmpty) return false;
    if (target.isCidr) return _ipv4InCidr(host, value);
    if (_isIpv4(host) || value.contains(':')) return host == value;
    return host == value || host.endsWith('.$value');
  }

  /// Lowercase host only: scheme, credentials, path, port and trailing dot are
  /// stripped so the same destination cannot pass under a different spelling.
  static String normalizeHost(String raw) {
    var value = raw.trim().toLowerCase();
    final scheme = value.indexOf('://');
    if (scheme >= 0) value = value.substring(scheme + 3);
    final slash = value.indexOf('/');
    if (slash >= 0) value = value.substring(0, slash);
    final question = value.indexOf('?');
    if (question >= 0) value = value.substring(0, question);
    final at = value.lastIndexOf('@');
    if (at >= 0) value = value.substring(at + 1);
    if (value.startsWith('[')) {
      final close = value.indexOf(']');
      if (close > 0) return value.substring(1, close);
    }
    if (value.contains(':')) {
      final first = value.indexOf(':');
      final rest = value.substring(first + 1);
      if (!rest.contains(':')) value = value.substring(0, first);
    }
    while (value.endsWith('.')) {
      value = value.substring(0, value.length - 1);
    }
    return value;
  }

  static bool _isIpv4(String value) {
    final parts = value.split('.');
    if (parts.length != 4) return false;
    for (final part in parts) {
      final number = int.tryParse(part);
      if (number == null || number < 0 || number > 255) return false;
    }
    return true;
  }

  static bool _ipv4InCidr(String host, String cidr) {
    final parts = cidr.split('/');
    if (parts.length != 2) return false;
    final base = _ipv4ToInt(parts[0]);
    final address = _ipv4ToInt(host);
    final bits = int.tryParse(parts[1]);
    if (base == null || address == null || bits == null || bits < 0 || bits > 32) return false;
    if (bits == 0) return true;
    final mask = (0xFFFFFFFF << (32 - bits)) & 0xFFFFFFFF;
    return (base & mask) == (address & mask);
  }

  static int? _ipv4ToInt(String value) {
    final parts = value.split('.');
    if (parts.length != 4) return null;
    var result = 0;
    for (final part in parts) {
      final number = int.tryParse(part);
      if (number == null || number < 0 || number > 255) return null;
      result = (result << 8) | number;
    }
    return result;
  }
}
