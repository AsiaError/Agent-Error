import 'package:flutter/material.dart';

import '../../l10n/l10n.dart';

/// 「Sign in your AI account」: the multi-provider sign-in (DeepSeek, ChatGPT,
/// Claude, …) is not built yet, so the button explains what is coming instead
/// of starting a DeepSeek account sign-in.
Future<void> showAiSignInComingSoon(BuildContext context) {
  final l10n = context.l10n;
  final theme = Theme.of(context);
  return showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    builder: (context) => SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(l10n.shellAiSignInTitle, style: theme.textTheme.titleLarge),
            const SizedBox(height: 10),
            Text(
              l10n.shellAiSignInMessage,
              style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant),
            ),
            const SizedBox(height: 20),
            FilledButton(onPressed: () => Navigator.of(context).pop(), child: Text(l10n.commonDone)),
          ],
        ),
      ),
    ),
  );
}
