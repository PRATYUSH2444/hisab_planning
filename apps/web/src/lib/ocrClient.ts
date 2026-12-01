/**
 * Client-side zero-cost receipt OCR using HTML5 Canvas preprocessing + Tesseract.js WebAssembly.
 * Runs entirely in the browser with zero paid vision API fees.
 */

export interface OcrScanOutput {
  text: string;
  confidence: number;
}

async function preprocessReceiptImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    // Normalize resolution: upscale small images for better OCR, cap huge camera photos to avoid mobile OOM
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    if (targetW < 1200) {
      const scale = 1200 / targetW;
      targetW = Math.round(targetW * scale);
      targetH = Math.round(targetH * scale);
    } else if (targetW > 2200) {
      const scale = 2200 / targetW;
      targetW = Math.round(targetW * scale);
      targetH = Math.round(targetH * scale);
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    // Grayscale + contrast boost to sharpen faded thermal receipt text
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    const data = imgData.data;
    const contrast = 1.45;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      const stretched = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }

    ctx.putImageData(imgData, 0, 0);

    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? file), "image/png");
    });
  } finally {
    bitmap.close();
  }
}

export async function extractReceiptText(file: File, onProgress?: (pct: number) => void): Promise<OcrScanOutput> {
  onProgress?.(5);
  const processed = await preprocessReceiptImage(file);
  onProgress?.(15);

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(Math.min(99, Math.round(15 + m.progress * 84)));
      }
    },
  });

  try {
    const result = await worker.recognize(processed);
    onProgress?.(100);
    return {
      text: result.data.text ?? "",
      confidence: result.data.confidence ?? 0,
    };
  } finally {
    await worker.terminate();
  }
}
