import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../../state/providers_state.dart';
import '../common/app_dialog.dart';
import '../common/list_page_row.dart';
import '../features/feature_kit.dart';
import '../features/feature_widgets.dart';
import '../shell/page_frame.dart';
import '../theme/app_icons.dart';
import 'provider_detail_page.dart';

class ProviderModelsPage extends ConsumerStatefulWidget {
  const ProviderModelsPage({super.key});

  @override
  ConsumerState<ProviderModelsPage> createState() => _ProviderModelsPageState();
}

class _ProviderModelsPageState extends ConsumerState<ProviderModelsPage> {
  bool _saving = false;

  Future<void> _newModel(List<CustomProvider> providers) async {
    final draft = await showAppDialog<({String providerId, String modelId})>(
      context: context,
      builder: (_) => _NewModelDialog(providers: providers),
    );
    if (draft == null || !mounted) return;
    final provider = providers.firstWhere((entry) => entry.id == draft.providerId);
    setState(() => _saving = true);
    try {
      await ref.read(providerActionsProvider).addModel(
        provider,
        ProviderModelSpec(
          id: draft.modelId,
          input: const ['text', 'image'],
          extra: const {
            'reasoningEfforts': {'off': null, 'low': 'low', 'medium': 'medium', 'high': 'high'},
          },
        ),
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          SnackBar(content: Text(context.l10n.engineProviderSaveFailed(describeProviderError(error)))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(customProvidersProvider);
    final snapshot = state.value;
    final providers = snapshot?.providers ?? const <CustomProvider>[];
    final editableProviders = snapshot?.writable == true
        ? providers.where((provider) => provider.editable).toList()
        : const <CustomProvider>[];
    final children = <Widget>[];
    if (state.isLoading && snapshot == null) {
      children.add(const QuietSpinner());
    } else if (snapshot == null && state.hasError) {
      children.add(FeatureMessage(
        icon: AppIcons.error,
        title: l10n.engineProviderReadFailed,
        body: describeProviderError(state.error!),
        action: (l10n.commonRetry, () => ref.invalidate(customProvidersProvider)),
      ));
    } else if (snapshot == null) {
      children.add(FeatureMessage(
        icon: AppIcons.offline,
        title: l10n.engineProvidersNotConnected,
        body: l10n.engineProvidersStartEngine,
      ));
    } else {
      for (final provider in providers) {
        children.add(ListPageCard(
          title: provider.displayName,
          children: [
            for (final model in provider.models)
              ListPageRow(
                icon: AppIcons.modelItem,
                title: model.label,
                subtitle: model.id == model.label ? null : model.id,
                onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
                  builder: (_) => ProviderDetailPage(providerId: provider.id),
                )),
              ),
            if (provider.models.isEmpty)
              ListPageRow(icon: AppIcons.modelItem, title: l10n.engineProviderNoModels),
          ],
        ));
      }
      if (providers.isEmpty) {
        children.add(FeatureMessage(
          icon: AppIcons.providers,
          title: l10n.engineProviderNoModels,
          body: l10n.engineProvidersCompatibleHint,
        ));
      }
    }

    return AppPage.list(
      title: l10n.engineModelTitle,
      actions: [
        GlassIconButton(
          icon: AppIcons.add,
          tooltip: l10n.engineProviderManualModel,
          onPressed: editableProviders.isEmpty || _saving ? null : () => _newModel(editableProviders),
        ),
      ],
      children: children,
    );
  }
}

class _NewModelDialog extends StatefulWidget {
  const _NewModelDialog({required this.providers});

  final List<CustomProvider> providers;

  @override
  State<_NewModelDialog> createState() => _NewModelDialogState();
}

class _NewModelDialogState extends State<_NewModelDialog> {
  final _modelId = TextEditingController();
  late String _providerId = widget.providers.first.id;
  String? _error;

  @override
  void dispose() {
    _modelId.dispose();
    super.dispose();
  }

  void _submit() {
    final provider = widget.providers.firstWhere((entry) => entry.id == _providerId);
    final error = modelIdError(_modelId.text, provider.models.map((model) => model.id));
    if (error != null) {
      setState(() => _error = error);
      return;
    }
    Navigator.of(context).pop((providerId: _providerId, modelId: _modelId.text.trim()));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AlertDialog(
      title: Text(l10n.engineProviderManualModel),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          DropdownButtonFormField<String>(
            initialValue: _providerId,
            decoration: InputDecoration(labelText: l10n.engineProviderTitle),
            items: [for (final provider in widget.providers) DropdownMenuItem(value: provider.id, child: Text(provider.displayName))],
            onChanged: (id) => setState(() {
              _providerId = id!;
              _error = null;
            }),
          ),
          TextField(
            controller: _modelId,
            autofocus: true,
            autocorrect: false,
            enableSuggestions: false,
            onChanged: (_) {
              if (_error != null) setState(() => _error = null);
            },
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(hintText: l10n.engineProviderModelId, errorText: _error),
          ),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: Text(l10n.commonCancel)),
        FilledButton(onPressed: _submit, child: Text(l10n.commonAdd)),
      ],
    );
  }
}
