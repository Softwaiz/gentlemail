import { t } from "@lingui/core/macro";
import { toast } from "sonner";
import { useBuilderProps, useBuilderStore } from "../context";
import { findItem } from "../model";

const offline = () => t({ id: "builder.save_offline", message: "The design couldn't be saved: check the connection." });

/** Saved blocks: dropped in at the end (the server copies their images into this email), kept from this email, deleted. */
export function useSavedBlocks() {
  const store = useBuilderStore();
  const p = useBuilderProps();
  return {
    async place(id: string) {
      if (!p.placeBlock || store.get().placing) return;
      store.set({ placing: id });
      try {
        const r = await p.placeBlock(id);
        if (!r.ok) return void toast.error(r.error);
        store.actions.add(r.item);
      } catch {
        toast.error(offline());
      } finally {
        store.set({ placing: null });
      }
    },
    /** Gone from the list at once; back if the server couldn't. */
    async forget(id: string) {
      const before = store.get().kept;
      store.set({ kept: before.filter((b) => b.id !== id) });
      const r = await p.deleteBlock?.(id).catch(() => ({ ok: false }));
      if (!r?.ok) store.set({ kept: before });
    },
    /** Keeps a block under a name; true once it's saved. */
    async keep(id: string, name: string): Promise<boolean> {
      // In the default language's words: the layout and words every campaign starts from.
      const it = findItem(store.get().now.doc.content, id);
      if (!it || !p.saveBlock) return false;
      const r = await p.saveBlock(it, name).catch(() => ({ ok: false as const, error: offline() }));
      if (!r.ok) return void toast.error(r.error), false;
      store.set({ kept: [r.block, ...store.get().kept] });
      toast.success(t({ id: "builder.block_saved", message: `${name} is in Saved, in the blocks.` }));
      return true;
    },
  };
}
