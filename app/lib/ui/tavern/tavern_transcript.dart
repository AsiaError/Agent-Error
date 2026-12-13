import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

/// A reversed history, but the reply grows down from its first line.
class TavernTranscript extends ListView {
  TavernTranscript({
    super.key,
    required super.controller,
    required super.padding,
    required super.children,
    required this.liveReply,
  }) : super(reverse: true);

  /// Null for stored history, empty while waiting for the reply ID.
  final String? liveReply;

  @override
  Widget buildChildLayout(BuildContext context) =>
      _TranscriptRows(delegate: childrenDelegate, liveReply: liveReply, insets: padding!.vertical);
}

class _TranscriptRows extends SliverList {
  const _TranscriptRows({required super.delegate, required this.liveReply, required this.insets});

  final String? liveReply;
  final double insets;

  @override
  RenderSliverList createRenderObject(BuildContext context) => _RenderRows(context as SliverMultiBoxAdaptorElement);
}

class _RenderRows extends RenderSliverList {
  _RenderRows(this.rows) : super(childManager: rows);

  final SliverMultiBoxAdaptorElement rows;
  ({String id, double height})? _reply;

  @override
  void performLayout() {
    super.performLayout();
    if (geometry!.scrollOffsetCorrection != null) return;
    final newest = firstChild;
    if (newest == null || indexOf(newest) != 0) {
      // Outside the cache the list already lays out from an older row.
      _reply = null;
      return;
    }

    // The total extent is an estimate and changes when history pages load.
    // Only the live row moves the text above it, including on the layout
    // that replaces it with the stored reply and its action bar.
    final list = rows.widget as _TranscriptRows;
    final before = _reply;
    final id = list.liveReply;
    if (before == null && id == null) return;
    final height = paintExtentOf(newest);
    _reply = id == null ? null : (id: id, height: height);
    if (before == null || height == before.height) return;
    // A new group speaker starts another row below the previous reply.
    if (id != null && before.id.isNotEmpty && id != before.id) return;

    // Let a short story fill the screen before holding its first line.
    final overflow = geometry!.scrollExtent + list.insets - constraints.viewportMainAxisExtent;
    if (overflow <= 0) return;
    final shift = (height - before.height).clamp(-constraints.scrollOffset, overflow);
    if (shift != 0) geometry = SliverGeometry(scrollOffsetCorrection: shift);
  }
}
