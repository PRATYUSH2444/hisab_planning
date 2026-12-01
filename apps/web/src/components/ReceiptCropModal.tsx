import { ArrowClockwiseIcon, CameraIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "./feedback";
import { PrimaryButton } from "./Screen";

interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type DragMode = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";

const DEFAULT_CROP: CropBox = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
const MIN_SIZE = 0.14;

export function ReceiptCropModal({
  file,
  onCancel,
  onConfirm,
}: {
  file: File | null;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void;
}) {
  const { t } = useTranslation();
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<CropBox>(DEFAULT_CROP);
  const [processing, setProcessing] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startCrop: CropBox;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    setRotation(0);
    setCrop(DEFAULT_CROP);
  }, [file]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    let cancelled = false;
    let url: string | null = null;

    void (async () => {
      try {
        const bitmap = await createImageBitmap(file);
        try {
          const rotated90 = rotation === 90 || rotation === 270;
          const fullW = rotated90 ? bitmap.height : bitmap.width;
          const fullH = rotated90 ? bitmap.width : bitmap.height;
          const scale = fullW > 1200 ? 1200 / fullW : 1;
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(fullW * scale));
          canvas.height = Math.max(1, Math.round(fullH * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) return;

          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate((rotation * Math.PI) / 180);
          const drawW = bitmap.width * scale;
          const drawH = bitmap.height * scale;
          ctx.drawImage(bitmap, -drawW / 2, -drawH / 2, drawW, drawH);

          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
          if (!blob || cancelled) return;
          url = URL.createObjectURL(blob);
          setPreviewUrl(url);
        } finally {
          bitmap.close();
        }
      } catch {
        if (!cancelled) {
          url = URL.createObjectURL(file);
          setPreviewUrl(url);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, rotation]);

  const startDrag = (mode: DragMode) => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...crop },
      rect,
    };
  };

  const onDragMove = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / drag.rect.width;
    const dy = (e.clientY - drag.startY) / drag.rect.height;
    const s = drag.startCrop;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

    if (drag.mode === "move") {
      setCrop({
        x: clamp(s.x + dx, 0, 1 - s.w),
        y: clamp(s.y + dy, 0, 1 - s.h),
        w: s.w,
        h: s.h,
      });
      return;
    }

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (drag.mode.includes("w")) left = clamp(s.x + dx, 0, right - MIN_SIZE);
    if (drag.mode.includes("e")) right = clamp(s.x + s.w + dx, left + MIN_SIZE, 1);
    if (drag.mode.includes("n")) top = clamp(s.y + dy, 0, bottom - MIN_SIZE);
    if (drag.mode.includes("s")) bottom = clamp(s.y + s.h + dy, top + MIN_SIZE, 1);

    setCrop({ x: left, y: top, w: right - left, h: bottom - top });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const applyCrop = async (useFullFrame = false) => {
    if (!file) return;
    setProcessing(true);
    try {
      const box = useFullFrame ? { x: 0, y: 0, w: 1, h: 1 } : crop;
      const bitmap = await createImageBitmap(file);
      try {
        const rotated90 = rotation === 90 || rotation === 270;
        const rotW = rotated90 ? bitmap.height : bitmap.width;
        const rotH = rotated90 ? bitmap.width : bitmap.height;

        const rotCanvas = document.createElement("canvas");
        rotCanvas.width = rotW;
        rotCanvas.height = rotH;
        const rCtx = rotCanvas.getContext("2d");
        if (!rCtx) {
          onConfirm(file);
          return;
        }
        rCtx.translate(rotW / 2, rotH / 2);
        rCtx.rotate((rotation * Math.PI) / 180);
        rCtx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);

        const sx = Math.max(0, Math.round(box.x * rotW));
        const sy = Math.max(0, Math.round(box.y * rotH));
        const sw = Math.max(20, Math.min(rotW - sx, Math.round(box.w * rotW)));
        const sh = Math.max(20, Math.min(rotH - sy, Math.round(box.h * rotH)));

        const outCanvas = document.createElement("canvas");
        outCanvas.width = sw;
        outCanvas.height = sh;
        const oCtx = outCanvas.getContext("2d");
        if (!oCtx) {
          onConfirm(file);
          return;
        }
        oCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

        const blob = await new Promise<Blob | null>((resolve) => outCanvas.toBlob(resolve, "image/jpeg", 0.94));
        if (!blob) {
          onConfirm(file);
          return;
        }
        onConfirm(new File([blob], "receipt-cropped.jpg", { type: "image/jpeg" }));
      } finally {
        bitmap.close();
      }
    } catch {
      onConfirm(file);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <Sheet open={Boolean(file)} onClose={onCancel} label={t("ocr.cropTitle")}>
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-ink">{t("ocr.cropTitle")}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("ocr.cropHint")}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink"
          >
            <XIcon size={18} weight="bold" />
          </button>
        </div>

        {/* Crop Viewfinder Stage */}
        <div className="flex justify-center rounded-md border border-line bg-[#09090b] p-2">
          {previewUrl && (
            <div ref={stageRef} className="relative inline-block max-h-[55dvh] select-none overflow-hidden rounded-sm">
              <img src={previewUrl} alt="Receipt preview" draggable={false} className="block max-h-[55dvh] w-auto max-w-full object-contain" />

              {/* Draggable Crop Box */}
              <div
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                }}
                onPointerDown={startDrag("move")}
                onPointerMove={onDragMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className="absolute cursor-move touch-none border border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.62)]"
              >
                {/* Rule-of-thirds subtle grid */}
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/25" />
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/25" />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/25" />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/25" />

                {/* Corner Viewfinder Handles */}
                <div
                  onPointerDown={startDrag("nw")}
                  onPointerMove={onDragMove}
                  onPointerUp={endDrag}
                  className="absolute -left-2 -top-2 size-7 cursor-nwse-resize touch-none p-1.5"
                >
                  <span className="block size-full border-l-[3px] border-t-[3px] border-saffron-400" />
                </div>
                <div
                  onPointerDown={startDrag("ne")}
                  onPointerMove={onDragMove}
                  onPointerUp={endDrag}
                  className="absolute -right-2 -top-2 size-7 cursor-nesw-resize touch-none p-1.5"
                >
                  <span className="block size-full border-r-[3px] border-t-[3px] border-saffron-400" />
                </div>
                <div
                  onPointerDown={startDrag("sw")}
                  onPointerMove={onDragMove}
                  onPointerUp={endDrag}
                  className="absolute -bottom-2 -left-2 size-7 cursor-nesw-resize touch-none p-1.5"
                >
                  <span className="block size-full border-b-[3px] border-l-[3px] border-saffron-400" />
                </div>
                <div
                  onPointerDown={startDrag("se")}
                  onPointerMove={onDragMove}
                  onPointerUp={endDrag}
                  className="absolute -bottom-2 -right-2 size-7 cursor-nwse-resize touch-none p-1.5"
                >
                  <span className="block size-full border-b-[3px] border-r-[3px] border-saffron-400" />
                </div>

                {/* Edge resize targets */}
                <div onPointerDown={startDrag("n")} onPointerMove={onDragMove} onPointerUp={endDrag} className="absolute -top-2 inset-x-6 h-4 cursor-ns-resize touch-none" />
                <div onPointerDown={startDrag("s")} onPointerMove={onDragMove} onPointerUp={endDrag} className="absolute -bottom-2 inset-x-6 h-4 cursor-ns-resize touch-none" />
                <div onPointerDown={startDrag("w")} onPointerMove={onDragMove} onPointerUp={endDrag} className="absolute -left-2 inset-y-6 w-4 cursor-ew-resize touch-none" />
                <div onPointerDown={startDrag("e")} onPointerMove={onDragMove} onPointerUp={endDrag} className="absolute -right-2 inset-y-6 w-4 cursor-ew-resize touch-none" />
              </div>
            </div>
          )}
        </div>

        {/* Toolbar: Rotate / Reset / Skip Crop */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRotation((r) => (((r + 90) % 360) as 0 | 90 | 180 | 270))}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:border-ink/40"
            >
              <ArrowClockwiseIcon size={14} weight="bold" />
              {t("ocr.rotate")}
            </button>
            <button
              type="button"
              onClick={() => setCrop({ x: 0, y: 0, w: 1, h: 1 })}
              className="rounded-md border border-line bg-surface px-3 py-1.5 text-xs font-bold text-muted hover:border-ink/40 hover:text-ink"
            >
              {t("ocr.resetCrop")}
            </button>
          </div>
          <button
            type="button"
            disabled={processing}
            onClick={() => void applyCrop(true)}
            className="text-xs font-bold text-muted underline hover:text-ink"
          >
            {t("ocr.useFull")}
          </button>
        </div>

        <PrimaryButton disabled={processing || !previewUrl} onClick={() => void applyCrop(false)}>
          <CameraIcon size={17} weight="bold" />
          {processing ? t("ocr.scanning") : t("ocr.scanCropped")}
        </PrimaryButton>
      </div>
    </Sheet>
  );
}
