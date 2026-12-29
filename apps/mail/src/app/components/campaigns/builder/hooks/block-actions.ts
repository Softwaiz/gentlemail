import { useMemo, useRef } from "react";
import { useBuilder, useBuilderActions, useBuilderProps } from "../context";
import { position } from "../model";
import type { BlockActions } from "../settings/blocks";
import { useSavedBlocks } from "./saved-blocks";

/**
 * What can be done to a block (moved, duplicated, deleted, kept): in its settings and on the canvas. Null once it's gone.
 * The same object until the block moves among its neighbours: typing in it doesn't draw the buttons again.
 */
export function useBlockActions(id: string | null): BlockActions | null {
  // Where it is among its neighbours, as text: the same while its words change.
  const where = useBuilder((s) => {
    const p = id ? position(s.now.doc.content, id) : null;
    return p ? `${p.at > 0 ? "up" : ""} ${p.at < p.of - 1 ? "down" : ""}` : null;
  });
  const actions = useBuilderActions();
  const canSave = !!useBuilderProps().saveBlock;
  // keep() reads the store when it's called: the latest one is always right.
  const saved = useSavedBlocks();
  const keep = useRef(saved.keep);
  keep.current = saved.keep;
  return useMemo(
    () =>
      !id || where === null
        ? null
        : {
            canUp: where.startsWith("up"),
            canDown: where.endsWith("down"),
            onUp: () => actions.moveBy(id, -1),
            onDown: () => actions.moveBy(id, 1),
            onDuplicate: () => actions.duplicate(id),
            onRemove: () => actions.remove(id),
            ...(canSave && { onSave: (name: string) => keep.current(id, name) }),
          },
    [id, where, actions, canSave],
  );
}
