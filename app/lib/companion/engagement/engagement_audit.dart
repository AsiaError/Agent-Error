/// A hash-chained record of every decision the engagement gate made. A report
/// without a verifiable chain is an assertion; with one it is evidence.
library;

import 'dart:convert';

import 'package:crypto/crypto.dart';

class EngagementAuditEntry {
  const EngagementAuditEntry({
    required this.seq,
    required this.at,
    required this.actor,
    required this.action,
    required this.decision,
    required this.detail,
    required this.prevHash,
    required this.hash,
  });

  final int seq;
  final DateTime at;
  final String actor;
  final String action;
  final String decision;
  final String detail;
  final String prevHash;
  final String hash;

  Map<String, Object?> toJson() => <String, Object?>{
    'seq': seq,
    'at': at.toUtc().toIso8601String(),
    'actor': actor,
    'action': action,
    'decision': decision,
    'detail': detail,
    'prevHash': prevHash,
    'hash': hash,
  };

  static EngagementAuditEntry fromJson(Map<String, Object?> json) {
    final parsed = DateTime.tryParse('${json['at'] ?? ''}') ?? DateTime.fromMillisecondsSinceEpoch(0, isUtc: true);
    return EngagementAuditEntry(
      seq: json['seq'] is num ? (json['seq'] as num).toInt() : 0,
      at: parsed.toUtc(),
      actor: '${json['actor'] ?? ''}',
      action: '${json['action'] ?? ''}',
      decision: '${json['decision'] ?? ''}',
      detail: '${json['detail'] ?? ''}',
      prevHash: '${json['prevHash'] ?? ''}',
      hash: '${json['hash'] ?? ''}',
    );
  }
}

class EngagementAuditLog {
  EngagementAuditLog({List<EngagementAuditEntry> entries = const <EngagementAuditEntry>[]})
    : _entries = List<EngagementAuditEntry>.of(entries);

  static const String genesisHash = 'genesis';

  final List<EngagementAuditEntry> _entries;

  List<EngagementAuditEntry> get entries => List<EngagementAuditEntry>.unmodifiable(_entries);

  int get length => _entries.length;

  String get headHash => _entries.isEmpty ? genesisHash : _entries.last.hash;

  EngagementAuditEntry append({
    required String actor,
    required String action,
    required String decision,
    String detail = '',
    DateTime? at,
  }) {
    final seq = _entries.length + 1;
    final stamp = (at ?? DateTime.now()).toUtc();
    final prevHash = headHash;
    final hash = digest(
      seq: seq,
      at: stamp,
      actor: actor,
      action: action,
      decision: decision,
      detail: detail,
      prevHash: prevHash,
    );
    final entry = EngagementAuditEntry(
      seq: seq,
      at: stamp,
      actor: actor,
      action: action,
      decision: decision,
      detail: detail,
      prevHash: prevHash,
      hash: hash,
    );
    _entries.add(entry);
    return entry;
  }

  /// Recomputes the whole chain: a single edited field breaks it.
  bool verify() {
    var prevHash = genesisHash;
    for (var index = 0; index < _entries.length; index += 1) {
      final entry = _entries[index];
      if (entry.seq != index + 1) return false;
      if (entry.prevHash != prevHash) return false;
      final expected = digest(
        seq: entry.seq,
        at: entry.at,
        actor: entry.actor,
        action: entry.action,
        decision: entry.decision,
        detail: entry.detail,
        prevHash: entry.prevHash,
      );
      if (entry.hash != expected) return false;
      prevHash = entry.hash;
    }
    return true;
  }

  List<Map<String, Object?>> toJson() => _entries.map((entry) => entry.toJson()).toList();

  static EngagementAuditLog fromJson(List<Object?> raw) {
    final entries = <EngagementAuditEntry>[];
    for (final item in raw) {
      if (item is Map) entries.add(EngagementAuditEntry.fromJson(Map<String, Object?>.from(item)));
    }
    return EngagementAuditLog(entries: entries);
  }

  static String digest({
    required int seq,
    required DateTime at,
    required String actor,
    required String action,
    required String decision,
    required String detail,
    required String prevHash,
  }) {
    final canonical = <String>[
      '$seq',
      at.toUtc().toIso8601String(),
      actor,
      action,
      decision,
      detail,
      prevHash,
    ].join('\u0000');
    return sha256.convert(utf8.encode(canonical)).toString();
  }
}
