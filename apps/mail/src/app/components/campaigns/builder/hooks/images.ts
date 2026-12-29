import { useEffect, useRef } from "react";
import { t } from "@lingui/core/macro";
import { toast } from "sonner";
import { useBuilder, useBuilderProps, useBuilderStore } from "../context";
import { cropImage, withPlayMark } from "../crop";
import { findItem } from "../model";
import { type BuilderState, type BuilderStore, selectedItem } from "../store";
import type { BuilderProps } from "../types";

/*
 * Images: uploaded as they're picked, cropped here from their original, and videos' pictures brought by the app. The
 * settings call useImages; useImageJobs runs once per builder (index.tsx), as the settings can be drawn twice.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Links the app can bring a picture for. */
const VIDEO_LINK = /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts\/|live\/)|youtu\.be\/|vimeo\.com\/\d)/i;

const videoFailed = () => t({ id: "builder.video_picture_failed", message: "This picture couldn't be used. Try another one." });
const inDesign = (store: BuilderStore, id: string) => findItem(store.get().now.doc.content, id);

/** A video's picture: its thumbnail (fetched by the app from YouTube or Vimeo, or uploaded) with a play mark drawn in. */
async function setVideoPicture(store: BuilderStore, p: BuilderProps, id: string, original: string) {
  const file = await withPlayMark(p.imageUrl(original));
  const r = await p.upload(file);
  if (!r.ok) return void toast.error(r.error);
  store.actions.changeBlock(id, { original, src: r.image });
}

export function useImages() {
  const store = useBuilderStore();
  const p = useBuilderProps();
  const { changeBlock } = store.actions;
  /** Uploads a file, `busy` meanwhile; the image's id, or null once why not is said. */
  const upload = async (busy: string, file: File) => {
    store.set({ busy });
    const r = await p.upload(file);
    store.set({ busy: null });
    return r.ok ? r.image : (toast.error(r.error), null);
  };
  return {
    /** An image block's picture. */
    async replace(id: string, file: File) {
      const image = await upload(id, file);
      if (image) changeBlock(id, { src: image, original: image });
    },
    /** Other pictures (a card's, a quote's photo, a row's background), into their property. */
    async replaceIn(id: string, key: string, file: File) {
      const image = await upload(`${id}:${key}`, file);
      if (image) changeBlock(id, { [key]: image });
    },
    async replaceVideo(id: string, file: File) {
      store.set({ busy: `${id}:src` });
      try {
        const r = await p.upload(file);
        if (!r.ok) return void toast.error(r.error);
        await setVideoPicture(store, p, id, r.image);
      } catch {
        toast.error(videoFailed());
      } finally {
        store.set({ busy: null });
      }
    },
  };
}

/** The selected image's crop, as text: what a cropped file depends on. Empty when there's nothing to crop. */
function cropOf(s: BuilderState): string {
  const item = selectedItem(s);
  const it = item?.type === "Image" ? findItem(s.now.doc.content, item.props.id) : null;
  if (it?.type !== "Image" || it.props.fit !== "cover" || !UUID.test(it.props.original)) return "";
  return JSON.stringify([it.props.id, it.props.original, it.props.shape, it.props.focus]);
}

/** The selected video's link and picture, as text. */
function videoOf(s: BuilderState): string {
  const item = selectedItem(s);
  const it = item?.type === "Video" ? findItem(s.now.doc.content, item.props.id) : null;
  return it?.type === "Video" ? JSON.stringify([it.props.id, it.props.url.trim(), it.props.original]) : "";
}

export function useImageJobs() {
  const store = useBuilderStore();
  const given = useBuilderProps();
  const props = useRef(given);
  props.current = given;

  // A cropped image gets its file made here, from the original, a moment after its shape or centre last changed. It
  // replaces the shown file quietly: undo goes back to the shape, not the file.
  const crop = useBuilder(cropOf);
  const cropped = useRef(new Map<string, string>());
  useEffect(() => {
    if (!crop) return;
    const [id, original, shape, focus] = JSON.parse(crop);
    const show = (src: string) => store.actions.changeBlock(id, { src }, { quiet: true });
    const known = cropped.current.get(crop);
    if (known) {
      const it = inDesign(store, id);
      if (it?.type === "Image" && it.props.src !== known) show(known);
      return;
    }
    const wait = setTimeout(async () => {
      try {
        const p = props.current;
        const file = await cropImage(p.imageUrl(original), shape, focus);
        const r = await p.upload(file);
        if (!r.ok) return void toast.error(r.error);
        cropped.current.set(crop, r.image);
        const it = inDesign(store, id);
        // Still the same picture, shape and centre: the cropped file is the one shown and sent.
        if (it?.type === "Image" && it.props.original === original && it.props.fit === "cover" && JSON.stringify([it.props.shape, it.props.focus]) === JSON.stringify([shape, focus])) show(r.image);
      } catch {
        toast.error(t({ id: "builder.crop_failed", message: "This image couldn't be cropped. Try another one." }));
      }
    }, 600);
    return () => clearTimeout(wait);
  }, [crop, store]);

  // A video's link changed: its picture is fetched a moment later.
  const video = useBuilder(videoOf);
  const fetchedFor = useRef(new Map<string, string>());
  useEffect(() => {
    if (!video || !props.current.thumbnail) return;
    const [id, url, original] = JSON.parse(video) as [string, string, string];
    // A video opened with its picture already keeps it; a link that changes brings its own.
    if (!fetchedFor.current.has(id)) fetchedFor.current.set(id, original ? url : "");
    if (fetchedFor.current.get(id) === url || !VIDEO_LINK.test(url)) return;
    const wait = setTimeout(async () => {
      const p = props.current;
      fetchedFor.current.set(id, url);
      store.set({ fetching: id });
      try {
        const r = await p.thumbnail!(url);
        if (!r.ok) return void toast.error(r.error);
        const it = inDesign(store, id);
        if (it?.type === "Video" && it.props.url.trim() === url) await setVideoPicture(store, p, id, r.image);
      } catch {
        toast.error(videoFailed());
      } finally {
        store.set({ fetching: null });
      }
    }, 700);
    return () => clearTimeout(wait);
  }, [video, store]);
}
