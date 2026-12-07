/**
 * Client-side zero-cost receipt OCR using adaptive Canvas preprocessing + Tesseract.js WebAssembly,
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
    // Scale cleanly (up to ~1600px width) so thin punctuation and currency symbols remain crisp for OCR
    if (targetW < 1000) {
      const factor = Math.min(2.5, 1400 / targetW);
      targetW = Math.round(targetW * factor);
      targetH = Math.round(targetH * factor);
    } else if (targetW > 2000) {
      const scale = 1800 / targetW;
      targetW = Math.round(targetW * scale);
      targetH = Math.round(targetH * scale);
    }

    const pad = 28;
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

    // Grayscale + auto-invert dark receipts + clean contrast calibration
    const imgData = ctx.getImageData(pad, pad, targetW, targetH);
    const data = imgData.data;
    const pixelCount = data.length / 4;
    const grays = new Uint8Array(pixelCount);
    const hist = new Uint32Array(256);

    let lumSum = 0;
    let nearWhite = 0;
    for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
      const g = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
      grays[p] = g;
      lumSum += g;
      if (g >= 220) nearWhite += 1;
    }

    const isDarkBackground = pixelCount > 0 && lumSum / pixelCount < 115;
    const isAlreadyCleanWhite = !isDarkBackground && pixelCount > 0 && nearWhite / pixelCount >= 0.55;

    for (let p = 0; p < pixelCount; p += 1) {
      const g = isDarkBackground ? 255 - grays[p]! : grays[p]!;
      grays[p] = g;
      hist[g]! += 1;
    }

    let low = 0;
    let high = 255;
    if (isAlreadyCleanWhite) {
      // Digital / bright receipts: gentle black/white crispness without speckling dotted dividers
      low = 55;
      high = 225;
    } else {
      // Photo thermal paper: stretch [2nd percentile .. 91st percentile] -> [0 .. 255]
      const lowTarget = Math.floor(pixelCount * 0.02);
      const highTarget = Math.floor(pixelCount * 0.91);
      let acc = 0;
      for (let v = 0; v < 256; v += 1) {
        acc += hist[v]!;
        if (acc <= lowTarget) low = v;
        if (acc <= highTarget) high = v;
      }
    }
    const span = Math.max(40, high - low);

    for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
      const normalized = Math.max(0, Math.min(255, Math.round(((grays[p]! - low) * 255) / span)));
      data[i] = normalized;
      data[i + 1] = normalized;
      data[i + 2] = normalized;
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
      const maxWidth = 1600;
      const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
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
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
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

/**
 * Downscales receipt image to max 1600px on longest side and compresses to WebP <= 250 KB (JPEG fallback).
 */
export async function compressReceiptForUpload(file: File): Promise<File> {
  if (file.size <= 250 * 1024 && file.type === "image/webp") return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const maxDim = 1600;
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of [0.84, 0.72, 0.58, 0.44]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
        if (blob && (blob.size <= 250 * 1024 || quality === 0.44)) {
          return new File([blob], "receipt.webp", { type: "image/webp" });
        }
      }
      const jpegBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.72));
      if (jpegBlob) {
        return new File([jpegBlob], "receipt.jpg", { type: "image/jpeg" });
      }
      return file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

/**
 * Client-side Tesseract assist on UPI payment confirmation screenshots.
 * Strictly pre-fills form hints — never auto-confirms anything.
 */
export async function extractPaymentScreenshotHint(file: File): Promise<{
  amountText?: string;
  reference?: string;
}> {
  const scan = await extractReceiptText(file).catch(() => ({ text: "", confidence: 0 }));
  const text = scan.text;
  if (!text) return {};
  const utrMatch = /\b(?:utr|ref(?:erence)?|txn(?:\s*id)?|upi\s*ref)[:#\s-]*([A-Z0-9]{10,22})\b/i.exec(text) || /\b(\d{12})\b/.exec(text);
  const amtMatch = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text) || /\bpaid\s+(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(text);
  return {
    amountText: amtMatch?.[1]?.replaceAll(",", ""),
    reference: utrMatch?.[1],
  };
}
