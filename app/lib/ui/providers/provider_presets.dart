// Known endpoints: one tap fills the Base URL, the user adds the
// key and picks models. Nothing here stores a credential or talks to the
// network; discovery still runs against the real endpoint in the form.

import 'package:flutter/material.dart';

import '../../l10n/l10n.dart';
import '../../state/providers_state.dart';
import '../common/app_sheet.dart';
import '../theme/app_icons.dart';

class ProviderPreset {
  const ProviderPreset({
    required this.id,
    required this.label,
    required this.api,
    required this.baseUrl,
    this.keyHint,
    this.note,
  });

  final String id;
  final String label;
  final ProviderApi api;
  final String baseUrl;

  /// Placeholder for the key field, so the shape of the key is obvious.
  final String? keyHint;

  /// Replaces the Base URL as the row's second line when there is more to say.
  final String? note;
}

/// OpenRouter first: it reaches every major model with one key.
const providerPresets = <ProviderPreset>[
  ProviderPreset(
    id: 'openrouter',
    label: 'OpenRouter',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://openrouter.ai/api/v1',
    keyHint: 'sk-or-v1-…',
    note: 'One key for OpenAI, Anthropic, Google and more',
  ),
  ProviderPreset(
    id: 'openai',
    label: 'OpenAI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.openai.com/v1',
    keyHint: 'sk-…',
  ),
  ProviderPreset(
    id: 'anthropic',
    label: 'Anthropic',
    api: ProviderApi.anthropicMessages,
    baseUrl: 'https://api.anthropic.com',
    keyHint: 'sk-ant-…',
  ),
  ProviderPreset(
    id: 'deepseek',
    label: 'DeepSeek',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.deepseek.com/v1',
    keyHint: 'sk-…',
  ),
  ProviderPreset(
    id: 'google',
    label: 'Google Gemini',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    note: 'Google Gemini API endpoint',
  ),
  ProviderPreset(
    id: 'xai',
    label: 'xAI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.x.ai/v1',
    keyHint: 'xai-…',
  ),
  ProviderPreset(
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1',
    keyHint: 'Cloudflare API token',
    note: 'Replace ACCOUNT_ID with your Cloudflare account ID',
  ),
  ProviderPreset(
    id: 'groq',
    label: 'Groq',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.groq.com/openai/v1',
    keyHint: 'gsk_…',
  ),
  ProviderPreset(
    id: 'mistral',
    label: 'Mistral',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.mistral.ai/v1',
  ),
  ProviderPreset(
    id: 'together',
    label: 'Together AI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.together.xyz/v1',
  ),
  ProviderPreset(
    id: 'fireworks',
    label: 'Fireworks AI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.fireworks.ai/inference/v1',
  ),
  ProviderPreset(
    id: 'ollama',
    label: 'Ollama (this machine)',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'http://127.0.0.1:11434/v1',
    note: 'Runs on the host; no key needed',
  ),
  ProviderPreset(
    id: 'lmstudio',
    label: 'LM Studio (this machine)',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'http://127.0.0.1:1234/v1',
    note: 'Runs on the host; no key needed',
  ),
];

/// Picks a preset, or null for a blank form (any other endpoint).
Future<ProviderPreset?> showProviderPresetSheet(BuildContext context) {
  return showAppSheet<ProviderPreset>(context, heightFactor: 0.72, builder: (context) => const _PresetSheet());
}

class _PresetSheet extends StatelessWidget {
  const _PresetSheet();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SheetHeader(l10n.engineProviderAdd),
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.only(bottom: 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SheetGroup(
                  children: [
                    for (final preset in providerPresets)
                      _PresetRow(
                        key: ValueKey('provider-preset-${preset.id}'),
                        title: preset.label,
                        subtitle: preset.note ?? preset.baseUrl,
                        onTap: () => Navigator.of(context).pop(preset),
                      ),
                  ],
                ),
                SheetGroup(
                  children: [
                    _PresetRow(
                      key: const ValueKey('provider-preset-custom'),
                      leading: const Icon(AppIcons.configure, size: 20),
                      title: l10n.engineProviderCustomEndpoint,
                      onTap: () => Navigator.of(context).pop(),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _PresetRow extends StatelessWidget {
  const _PresetRow({super.key, required this.title, required this.onTap, this.subtitle, this.leading});

  final String title;
  final String? subtitle;
  final Widget? leading;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.colorScheme.onSurfaceVariant;
    return ListTile(
      leading: leading,
      title: Text(title),
      subtitle: subtitle == null ? null : Text(subtitle!, style: theme.textTheme.bodySmall?.copyWith(color: muted)),
      trailing: Icon(AppIcons.forward, color: muted, size: 20),
      onTap: onTap,
    );
  }
}
