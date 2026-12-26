import { useMemo } from "react";
import { useBuilder, useBuilderActions, useBuilderProps } from "../context";
import { position } from "../model";
import type { BlockActions } from "../settings/blocks";
import { useSavedBlocks } from "./saved-blocks";

/** What can be done to a block (moved, duplicated, deleted, kept): in its settings and on the canvas. Null once it's gone. */
export function useBlockActions(id: string | null): BlockActions | null {
  const content = useBuilder((s) => s.now.doc.content);
  const actions = useBuilderActions();
  const { saveBlock } = useBuilderProps();
  const { keep } = useSavedBlocks();
  const at = useMemo(() => (id ? position(content, id) : null), [content, id]);
  if (!id || !at) return null;
  return {
    canUp: at.at > 0,
    canDown: at.at < at.of - 1,
    onUp: () => actions.moveBy(id, -1),
    onDown: () => actions.moveBy(id, 1),
    onDuplicate: () => actions.duplicate(id),
    onRemove: () => actions.remove(id),
    ...(saveBlock && { onSave: (name: string) => keep(id, name) }),
  };
}
