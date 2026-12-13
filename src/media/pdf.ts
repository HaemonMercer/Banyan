// 用 pdf.js 讀 PDF：頁數、第一頁的封面（加入時）、閱讀器（media/PdfReader.tsx）。
// pdf.js 很大，用到時才載入。
import type { PDFDocumentProxy } from "pdfjs-dist";

let lib: Promise<typeof import("pdfjs-dist")> | null = null;

export function pdfjs() {
  lib ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default;
    return m;
  });
  return lib;
}

export async function openPdf(data: Blob | ArrayBuffer, password?: string): Promise<PDFDocumentProxy> {
  const m = await pdfjs();
  const bytes = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
  return m.getDocument({ data: bytes, password }).promise;
}

/** 有密碼 */
export const isPasswordError = (e: unknown) => (e as { name?: string })?.name === "PasswordException";

/** 頁數、第一頁大小、第一頁縮小成長邊 640 的圖 */
export async function pdfCover(blob: Blob): Promise<{ pages: number; w: number; h: number; cover: Blob | null; locked: boolean }> {
  let doc: PDFDocumentProxy;
  try {
    doc = await openPdf(blob);
  } catch (e) {
    if (isPasswordError(e)) return { pages: 0, w: 0, h: 0, cover: null, locked: true };
    throw e;
  }
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = 640 / Math.max(base.width, base.height);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport: vp }).promise;
    }
    const cover = await toBlob(canvas);
    return { pages: doc.numPages, w: Math.round(base.width), h: Math.round(base.height), cover, locked: false };
  } finally {
    void doc.loadingTask.destroy();
  }
}

/** 縮圖用 WebP；不會編 WebP 的（WebKit）改用 JPEG */
export function toBlob(c: HTMLCanvasElement, quality = 0.85): Promise<Blob | null> {
  return new Promise((resolve) =>
    c.toBlob(
      (b) => {
        if (b && b.type !== "image/webp") c.toBlob(resolve, "image/jpeg", quality);
        else resolve(b);
      },
      "image/webp",
      quality,
    ),
  );
}
