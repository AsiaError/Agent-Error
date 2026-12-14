// Known endpoints: one tap fills the protocol and Base URL, the user adds the
// key and picks models. Nothing here stores a credential or talks to the
// network; discovery still runs against the real endpoint in the form.

import 'package:flutter/material.dart';

import '../../state/providers_state.dart';
import '../common/app_sheet.dart';

class ProviderPreset {
  const ProviderPreset({
    required this.id,
    required this.label,
    required this.api,
    required this.baseUrl,
    this.keyHint,
    this.models = const [],
    this.note,
  });

  final String id;
  final String label;
  final ProviderApi api;
  final String baseUrl;

  /// Placeholder for the key field, so the shape of the key is obvious.
  final String? keyHint;

  /// Suggested model ids, offered by hand when the endpoint lists none.
  final List<String> models;

  /// One line under the label in the picker.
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
    models: ['openai/gpt-4o', 'anthropic/claude-sonnet-4', 'google/gemini-2.5-pro', 'deepseek/deepseek-chat'],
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
    note: 'OpenAI-compatible endpoint',
  ),
  ProviderPreset(
    id: 'xai',
    label: 'xAI',
    api: ProviderApi.openaiCompletions,
    baseUrl: 'https://api.x.ai/v1',
    keyHint: 'xai-…',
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
  return showAppSheet<ProviderPreset>(
    context,
    heightFactor: 0.72,
    builder: (context) => _PresetSheet(presets: providerPresets),
  );
}

class _PresetSheet extends StatelessWidget {
  const _PresetSheet({required this.presets});

  final List<ProviderPreset> presets;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHeader('Add provider'),
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.only(bottom: 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                SheetGroup(
                  children: [
                    for (final preset in presets)
                      ListTile(
                        key: ValueKey('provider-preset-${preset.id}'),
                        title: Text(preset.label),
                        subtitle: preset.note == null
                            ? null
                            : Text(
                                preset.note!,
                                style: theme.textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
                              ),
                        trailing: Icon(Icons.chevron_right, color: colors.onSurfaceVariant, size: 20),
                        onTap: () => Navigator.of(context).pop(preset),
                      ),
                  ],
                ),
                SheetGroup(
                  children: [
                    ListTile(
                      key: const ValueKey('provider-preset-custom'),
                      leading: const Icon(Icons.tune, size: 20),
                      title: const Text('Custom endpoint'),
                      subtitle: Text(
                        'Any OpenAI, Anthropic or Responses compatible URL',
                        style: theme.textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
                      ),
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
