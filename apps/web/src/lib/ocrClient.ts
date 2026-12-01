/**
 * Client-side zero-cost receipt OCR using HTML5 Canvas preprocessing + Tesseract.js WebAssembly,
 * plus compact image encoding for optional Gemini Vision server extraction.
 */

export interface OcrScanOutput {
  text: string;
  confidence: number;
}

export interface EncodedReceiptImage {
  imageBase64: string;
  mimeType: string;
}

async function preprocessReceiptImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    if (targetW < 1400) {
      const scale = 1400 / targetW;
      targetW = Math.round(targetW * scale);
      targetH = Math.round(targetH * scale);
    } else if (targetW > 2200) {
      const scale = 2200 / targetW;
      targetW = Math.round(targetW * scale);
      targetH = Math.round(targetH * scale);
    }

    const pad = 24;
    const canvas = document.createElement("canvas");
    canvas.width = targetW + pad * 2;
    canvas.height = targetH + pad * 2;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, pad, pad, targetW, targetH);

    // Grayscale + auto-invert dark-mode receipts + gentle contrast preserving decimals
    const imgData = ctx.getImageData(pad, pad, targetW, targetH);
    const data = imgData.data;

    let lumSum = 0;
    let sampleCount = 0;
    for (let i = 0; i < data.length; i += 16) {
      lumSum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      sampleCount += 1;
    }
    const isDarkBackground = sampleCount > 0 && lumSum / sampleCount < 115;
    const contrast = 1.15;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      let gray = 0.299 * r + 0.587 * g + 0.114 * b;
      if (isDarkBackground) gray = 255 - gray;
      const stretched = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
    }

    ctx.putImageData(imgData, pad, pad);

    return await new Promise<Blob>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? file), "image/png");
    });
  } finally {
    bitmap.close();
  }
}

export async function encodeReceiptImageForAi(file: File): Promise<EncodedReceiptImage | null> {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const maxWidth = 1400;
      const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
      const base64 = dataUrl.split(",")[1];
      return base64 ? { imageBase64: base64, mimeType: "image/jpeg" } : null;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

export async function extractReceiptText(file: File, onProgress?: (pct: number) => void): Promise<OcrScanOutput> {
  onProgress?.(5);
  const processed = await preprocessReceiptImage(file);
  onProgress?.(15);

  const { createWorker, PSM } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(Math.min(99, Math.round(15 + m.progress * 84)));
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_COLUMN,
      preserve_interword_spaces: "1",
      user_defined_dpi: "300",
    });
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
