import 'package:dsh_app/companion/engagement/engagement_models.dart';
import 'package:dsh_app/companion/engagement/engagement_scope.dart';
import 'package:flutter_test/flutter_test.dart';

final DateTime _now = DateTime.utc(2026, 3, 2, 10);

Engagement _engagement({
  String authorizationRef = 'PENTEST-2026-014',
  String signer = 'ops@client.example',
  DateTime? validFrom,
  DateTime? validUntil,
  List<EngagementTarget>? targets,
  Set<String> allowed = const <String>{},
  Set<String> denied = const <String>{},
}) {
  return Engagement(
    id: 'eng-1',
    client: 'Client',
    authorizationRef: authorizationRef,
    signer: signer,
    signedAt: DateTime.utc(2026, 2, 1),
    validFrom: validFrom ?? DateTime.utc(2026, 2, 1),
    validUntil: validUntil ?? DateTime.utc(2026, 4, 1),
    targets: targets ?? <EngagementTarget>[const EngagementTarget(value: 'app.example.com')],
    allowedTechniques: allowed,
    deniedTechniques: denied,
  );
}

EngagementScope _scope(Engagement engagement) => EngagementScope(engagement: engagement, now: _now);

EngagementAction _action(String target, {String technique = 'recon', int? port, String tool = 'bash'}) =>
    EngagementAction(target: target, technique: technique, tool: tool, port: port);

void main() {
  test('a declared host and its subdomains are in scope', () {
    final scope = _scope(_engagement());
    expect(scope.evaluate(_action('app.example.com')).inScope, isTrue);
    expect(scope.evaluate(_action('https://app.example.com/login?x=1')).inScope, isTrue);
    expect(scope.evaluate(_action('api.app.example.com')).inScope, isTrue);
  });

  test('a lookalike or unrelated host is out of scope', () {
    final scope = _scope(_engagement());
    expect(scope.evaluate(_action('evil-app.example.com')).inScope, isFalse);
    expect(scope.evaluate(_action('example.com')).inScope, isFalse);
    expect(scope.evaluate(_action('app.example.com.evil.test')).inScope, isFalse);
    expect(scope.evaluate(_action('')).inScope, isFalse);
  });

  test('an empty authorization refuses every action', () {
    final scope = _scope(_engagement(authorizationRef: ''));
    final verdict = scope.evaluate(_action('app.example.com'));
    expect(verdict.inScope, isFalse);
    expect(verdict.reason, 'authorization_missing');
  });

  test('an expired window refuses every action', () {
    final scope = _scope(_engagement(validUntil: DateTime.utc(2026, 2, 15)));
    final verdict = scope.evaluate(_action('app.example.com'));
    expect(verdict.inScope, isFalse);
    expect(verdict.reason, 'authorization_expired');
  });

  test('a denied technique is refused even on an in-scope host', () {
    final scope = _scope(_engagement(denied: <String>{'exploit'}));
    final verdict = scope.evaluate(_action('app.example.com', technique: 'exploit'));
    expect(verdict.inScope, isFalse);
    expect(verdict.reason, 'technique_denied:exploit');
  });

  test('an allow list is a whitelist of techniques', () {
    final scope = _scope(_engagement(allowed: <String>{'recon', 'scan'}));
    expect(scope.evaluate(_action('app.example.com', technique: 'recon')).inScope, isTrue);
    expect(scope.evaluate(_action('app.example.com', technique: 'exploit')).inScope, isFalse);
  });

  test('port restrictions bind the destination', () {
    final scope = _scope(
      _engagement(targets: <EngagementTarget>[
        const EngagementTarget(value: 'app.example.com', ports: <int>{443}),
      ]),
    );
    expect(scope.evaluate(_action('app.example.com', port: 443)).inScope, isTrue);
    expect(scope.evaluate(_action('app.example.com', port: 22)).inScope, isFalse);
    // A port-restricted target cannot be claimed by an action that omits the port.
    expect(scope.evaluate(_action('app.example.com')).inScope, isFalse);
  });

  test('an IPv4 CIDR admits only its own range', () {
    final scope = _scope(
      _engagement(targets: <EngagementTarget>[const EngagementTarget(value: '10.0.0.0/24')]),
    );
    expect(scope.evaluate(_action('10.0.0.7')).inScope, isTrue);
    expect(scope.evaluate(_action('10.0.1.7')).inScope, isFalse);
    expect(scope.evaluate(_action('10.0.0.0/24')).inScope, isTrue);
  });

  test('normalizeHost strips scheme, credentials, port, path and trailing dot', () {
    expect(EngagementScope.normalizeHost('HTTPS://user:pw@App.Example.COM:8443/a/b?q=1'), 'app.example.com');
    expect(EngagementScope.normalizeHost('app.example.com.'), 'app.example.com');
    expect(EngagementScope.normalizeHost('[::1]:8080'), '::1');
  });

  test('an engagement round-trips through JSON', () {
    final original = _engagement(allowed: <String>{'recon'}, denied: <String>{'destructive'});
    final restored = Engagement.fromJson(original.toJson());
    expect(restored.id, original.id);
    expect(restored.authorizationRef, original.authorizationRef);
    expect(restored.targets.single.value, 'app.example.com');
    expect(restored.allowedTechniques, <String>{'recon'});
    expect(restored.deniedTechniques, <String>{'destructive'});
    expect(restored.validUntil, original.validUntil);
  });
}
