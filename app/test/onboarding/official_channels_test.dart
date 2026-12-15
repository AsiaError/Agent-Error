import 'package:dsh_app/l10n/l10n.dart';
import 'package:dsh_app/runtime/runtime_bridge.dart';
import 'package:dsh_app/runtime/runtime_state.dart';
import 'package:dsh_app/state/onboarding_state.dart';
import 'package:dsh_app/state/settings_state.dart';
import 'package:dsh_app/state/star_prompt.dart' show starLinkOpenerProvider;
import 'package:dsh_app/ui/onboarding/appearance_step.dart';
import 'package:dsh_app/ui/onboarding/official_channels_page.dart';
import 'package:dsh_app/ui/onboarding/onboarding_flow.dart';
import 'package:dsh_app/ui/onboarding/onboarding_scaffold.dart';
import 'package:dsh_app/ui/onboarding/runtime_setup_page.dart';
import 'package:dsh_app/ui/onboarding/welcome_page.dart';
import 'package:dsh_app/ui/shell/root_gate.dart';
import 'package:dsh_app/ui/theme/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../support/test_fonts.dart';
import 'local_optional_support.dart';
import 'parallel_setup_support.dart';

const _expectedLinks = [
  ('official-channel-github', 'https://github.com/ccch1mneyyy/dsh-go'),
  ('official-channel-website', 'https://go.chimneys.ai'),
  ('official-channel-bilibili', 'https://b23.tv/9WBns6Y'),
  ('official-channel-x', 'https://x.com/cccch1mneyyyy'),
  ('official-channel-author-github', 'https://github.com/ccch1mneyyy'),
];

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    useSavedHost();
  });

  tearDown(() => AppLocale.use(AppLocale.zhCN));

  group('initialOnboardingStep with simplified welcome setup', () {
    const fresh = OnboardingPrefs(loaded: true);
    const welcomeOnly = OnboardingPrefs(loaded: true, welcomeSeen: true);
    const seenAll = OnboardingPrefs(loaded: true, welcomeSeen: true, officialChannelsSeen: true);

    test('fresh install starts at Welcome; existing installs do not see the notice interstitial', () {
      expect(initialOnboardingStep(status: missingStatus, hasApiKey: false, prefs: fresh), OnboardingStep.welcome);
      expect(initialOnboardingStep(status: missingStatus, hasApiKey: false, prefs: welcomeOnly), OnboardingStep.runtime);
      expect(initialOnboardingStep(status: missingStatus, hasApiKey: false, prefs: seenAll), OnboardingStep.runtime);
    });

    test('existing user states go straight to setup, home, or the saved step', () {
      expect(initialOnboardingStep(status: stoppedStatus, hasApiKey: true, prefs: welcomeOnly), isNull);
      expect(
        initialOnboardingStep(
          status: missingStatus,
          hasApiKey: false,
          prefs: welcomeOnly.copyWith(localDeclined: true),
        ),
        isNull,
      );
      const olderRootfs = RuntimeStatus(
        phase: RuntimePhase.notInstalled,
        bundledVersion: bundled,
        installedVersion: 'r4-old',
      );
      expect(initialOnboardingStep(status: olderRootfs, hasApiKey: true, prefs: welcomeOnly), OnboardingStep.runtime);
      expect(
        initialOnboardingStep(
          status: missingStatus,
          hasApiKey: false,
          prefs: welcomeOnly.copyWith(setupStep: SetupStep.appearance),
        ),
        OnboardingStep.appearance,
      );
    });

    test('minimal install resumes its simple progress screen after interruption', () {
      expect(
        initialOnboardingStep(
          status: installingStatus,
          hasApiKey: false,
          prefs: welcomeOnly.copyWith(keySkipped: true, setupStep: SetupStep.autoInstall),
        ),
        OnboardingStep.autoInstall,
      );
    });
  });

  test('OnboardingPrefsController persists officialChannelsSeen in SharedPreferences', () async {
    final container = ProviderContainer();
    addTearDown(container.dispose);

    container.read(onboardingPrefsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(container.read(onboardingPrefsProvider).loaded, isTrue);
    expect(container.read(onboardingPrefsProvider).officialChannelsSeen, isFalse);

    await container.read(onboardingPrefsProvider.notifier).markOfficialChannelsSeen();
    expect(container.read(onboardingPrefsProvider).officialChannelsSeen, isTrue);

    final reloaded = ProviderContainer();
    addTearDown(reloaded.dispose);
    reloaded.read(onboardingPrefsProvider);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(reloaded.read(onboardingPrefsProvider).officialChannelsSeen, isTrue);
  });

  group('RootGate simplified first-launch transitions', () {
    testWidgets('fresh install: Welcome → automatic install progress → home', (tester) async {
      final rig = await pumpGate(tester, prefs: const OnboardingPrefs(loaded: true));
      expect(find.byType(WelcomePage), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('welcome-start')));
      await frames(tester);
      expect(find.byType(OfficialChannelsPage), findsNothing);
      expect(find.byType(OnboardingStepBar), findsNothing);
      expect(rig.prefs.welcomeSeen, isTrue);
      expect(find.byType(RuntimeSetupPage), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
      expect(find.text('安装…'), findsOneWidget);
      expect(rig.prefs.keySkipped, isTrue);
      expect(rig.prefs.setupStep, SetupStep.autoInstall);
      expect(find.byType(SlimStepPage), findsNothing);
      expect(find.byType(AppearanceStepPage), findsNothing);
      expect(rig.account.signIns, isEmpty);

      rig.runtime.finish();
      await frames(tester, 16);
      expect(find.text('home'), findsOneWidget);
      expect(rig.prefs.setupStep, isNull);
      expect(rig.runtime.calls, contains('start'));
    });

    testWidgets('upgrading local user bypasses Official Channels and lands home', (tester) async {
      final rig = await pumpGate(
        tester,
        runtime: const LocalRuntimeState(loaded: true, status: stoppedStatus),
        prefs: const OnboardingPrefs(loaded: true, welcomeSeen: true),
        settings: const AppSettings(loaded: true, apiKey: 'sk-test', autoStartLocal: true),
      );
      expect(find.byType(OfficialChannelsPage), findsNothing);
      expect(find.text('home'), findsOneWidget);
      expect(find.byType(OnboardingStepBar), findsNothing);
      expect(rig.runtime.calls, ['start']);
    });

    testWidgets('remote/tavern user lands home without an interstitial or local install', (tester) async {
      final rig = await pumpGate(
        tester,
        runtime: const LocalRuntimeState(loaded: true, status: missingStatus),
        prefs: const OnboardingPrefs(loaded: true, welcomeSeen: true, localDeclined: true),
      );
      expect(find.byType(OfficialChannelsPage), findsNothing);
      expect(find.text('home'), findsOneWidget);
      expect(rig.runtime.calls, isEmpty);
    });

    testWidgets('older rootfs proceeds directly to runtime upgrade', (tester) async {
      const olderRootfs = RuntimeStatus(
        phase: RuntimePhase.notInstalled,
        bundledVersion: bundled,
        installedVersion: 'r4-old',
      );
      final rig = await pumpGate(
        tester,
        runtime: const LocalRuntimeState(loaded: true, status: olderRootfs),
        prefs: const OnboardingPrefs(loaded: true, welcomeSeen: true),
        settings: const AppSettings(loaded: true, apiKey: 'sk-test'),
      );
      expect(find.byType(OfficialChannelsPage), findsNothing);
      expect(find.byType(RuntimeSetupPage), findsOneWidget);
      expect(find.text('DSH 在哪里运行？'), findsNothing);
      expect(rig.runtime.calls, ['install']);
    });

    testWidgets('existing in-progress setup resumes its saved step without an interstitial', (tester) async {
      final rig = await pumpGate(
        tester,
        runtime: const LocalRuntimeState(loaded: true, status: missingStatus),
        prefs: const OnboardingPrefs(loaded: true, welcomeSeen: true, setupStep: SetupStep.appearance),
      );
      expect(find.byType(OfficialChannelsPage), findsNothing);
      expect(find.byType(AppearanceStepPage), findsOneWidget);
      expect(rig.prefs.setupStep, SetupStep.appearance);
    });
  });

  group('OfficialChannelsPage UI and links', () {
    late List<Uri> opened;
    late Future<bool> Function(Uri) opener;

    setUp(() {
      opened = [];
      opener = (uri) async {
        opened.add(uri);
        return true;
      };
    });

    Future<void> pumpPage(
      WidgetTester tester, {
      VoidCallback? onContinue,
      Locale locale = AppLocale.zhCN,
      Brightness brightness = Brightness.light,
      Size size = const Size(390, 844),
      double scale = 1.0,
    }) async {
      AppLocale.use(locale);
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = size;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        ProviderScope(
          overrides: [starLinkOpenerProvider.overrideWithValue((uri) => opener(uri))],
          child: MaterialApp(
            theme: withTestFonts(buildLightTheme()),
            darkTheme: withTestFonts(buildDarkTheme()),
            themeMode: brightness == Brightness.dark ? ThemeMode.dark : ThemeMode.light,
            locale: locale,
            supportedLocales: AppLocale.supported,
            localizationsDelegates: L10n.localizationsDelegates,
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                disableAnimations: true,
                textScaler: TextScaler.linear(scale),
              ),
              child: child!,
            ),
            home: OfficialChannelsPage(onContinue: onContinue ?? () {}),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('all 5 official and author channel links open expected URLs and continue fires callback', (tester) async {
      var continued = 0;
      await pumpPage(tester, onContinue: () => continued++);

      expect(find.text('认准官方下载渠道'), findsOneWidget);
      expect(find.textContaining('盗版网站'), findsOneWidget);
      expect(find.text('github.com/ccch1mneyyy/dsh-go'), findsOneWidget);
      expect(find.text('go.chimneys.ai'), findsOneWidget);
      expect(find.text('ccchimneyyy'), findsOneWidget);
      expect(find.text('@cccch1mneyyyy'), findsOneWidget);
      expect(find.text('@ccch1mneyyy'), findsOneWidget);

      for (final (key, url) in _expectedLinks) {
        final finder = find.byKey(ValueKey(key));
        await tester.ensureVisible(finder);
        await tester.tap(finder);
        await tester.pumpAndSettle();
        expect(opened.last.toString(), url);
      }
      expect(opened.length, _expectedLinks.length);

      final button = find.byKey(const ValueKey('official-channels-continue'));
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pump();
      expect(continued, 1);
    });

    testWidgets('falls back to copying URL and SnackBar when browser fails to open', (tester) async {
      opener = (_) async => false;
      String? copiedText;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        (call) async {
          if (call.method == 'Clipboard.setData') {
            copiedText = (call.arguments as Map)['text'] as String?;
          }
          return null;
        },
      );
      addTearDown(
        () => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
          SystemChannels.platform,
          null,
        ),
      );

      await pumpPage(tester);
      await tester.tap(find.byKey(const ValueKey('official-channel-website')));
      await tester.pumpAndSettle();

      expect(copiedText, 'https://go.chimneys.ai');
      expect(find.text('没能打开浏览器，网址已复制'), findsOneWidget);
    });

    for (final locale in AppLocale.supported) {
      for (final brightness in Brightness.values) {
        testWidgets('fits small 320x568 screen at 1.5x text scale without overflow ($locale $brightness)', (
          tester,
        ) async {
          await pumpPage(tester, locale: locale, brightness: brightness, size: const Size(320, 568), scale: 1.5);
          expect(tester.takeException(), isNull);
          final button = find.byKey(const ValueKey('official-channels-continue'));
          await tester.ensureVisible(button);
          await tester.pumpAndSettle();
          expect(tester.takeException(), isNull);
        });
      }
    }
  });
}
