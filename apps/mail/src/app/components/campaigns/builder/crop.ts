import type { Shape } from "@/lib/campaigns/document";

/*
 * A cropped image is a file of its own (PRD 36, answer 14): email apps don't crop, so the builder makes the file in
 * the browser, from the original at the app's own address (same origin, so the canvas can read it), and uploads it.
 */

const RATIO: Record<Exclude<Shape, "original">, number> = { "1:1": 1, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9, "2:1": 2 };

/** At most this wide: twice a 600 px email, sharp on high-density screens, small enough to load fast. */
const MAX_WIDTH = 1200;

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
}

/** The part of the image in `shape` around `focus` (0 to 100 across and down), as a JPEG (a PNG when it had transparency to keep is not worth the size). */
export async function cropImage(url: string, shape: Shape, focus: { x: number; y: number }): Promise<File> {
  const img = await load(url);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const ratio = shape === "original" ? w / h : RATIO[shape];
  // The largest frame of that shape inside the image, centred on the focus, kept inside the edges.
  let cw = w;
  let ch = Math.round(w / ratio);
  if (ch > h) {
    ch = h;
    cw = Math.round(h * ratio);
  }
  const x = Math.min(Math.max(0, Math.round((focus.x / 100) * w - cw / 2)), w - cw);
  const y = Math.min(Math.max(0, Math.round((focus.y / 100) * h - ch / 2)), h - ch);
  const outW = Math.min(cw, MAX_WIDTH);
  const outH = Math.round((outW / cw) * ch);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, x, y, cw, ch, 0, 0, outW, outH);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("crop"))), "image/jpeg", 0.88));
  return new File([blob], "cropped.jpg", { type: "image/jpeg" });
}

/**
 * A video's picture with a play mark in its middle, as a JPEG: email apps can't lay one image over another, so the mark
 * is drawn into the file. A dark disc with a white triangle reads on any picture.
 */
export async function withPlayMark(url: string): Promise<File> {
  const img = await load(url);
  const outW = Math.min(img.naturalWidth, MAX_WIDTH);
  const outH = Math.round((outW / img.naturalWidth) * img.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, outW, outH);
  const r = Math.round(Math.min(outW, outH) * 0.11);
  const cx = outW / 2;
  const cy = outH / 2;
  ctx.fillStyle = "rgba(0,0,0,0.62)";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.32, cy - r * 0.48);
  ctx.lineTo(cx + r * 0.52, cy);
  ctx.lineTo(cx - r * 0.32, cy + r * 0.48);
  ctx.closePath();
  ctx.fill();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("video"))), "image/jpeg", 0.88));
  return new File([blob], "video.jpg", { type: "image/jpeg" });
}
