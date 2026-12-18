import 'package:flutter/material.dart';

import '../../l10n/l10n.dart';
import '../shell/brand_mark.dart';
import 'onboarding_scaffold.dart';
import 'usage_notice_row.dart';

/// A single, localized first-launch welcome. Installation starts only after
/// the user explicitly taps Start.
class WelcomePage extends StatelessWidget {
  const WelcomePage({super.key, required this.onStart});

  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final theme = Theme.of(context);
    return OnboardingScaffold(
      showRuntime: false,
      children: [
        const Spacer(),
        const Center(child: BrandMark(size: 72)),
        const SizedBox(height: 28),
        Text(
          l10n.shellWelcomeMessage,
          textAlign: TextAlign.center,
          style: theme.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        const Spacer(),
        const UsageNoticeRow(),
        const SizedBox(height: 20),
        SizedBox(
          height: 56,
          child: FilledButton(
            key: const ValueKey('welcome-start'),
            onPressed: onStart,
            child: Text(l10n.shellGetStarted),
          ),
        ),
      ],
    );
  }
}
