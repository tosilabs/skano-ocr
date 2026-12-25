import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Crop,
  Eraser,
  Loader2,
  RotateCcw,
  RotateCw,
  ScanText,
  Sparkles,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import {
  detectDocumentCorners,
  loadImage,
  makeThumbnailFromCanvas,
  processPageImage,
} from '../engine/imageProcessing';
import type { TranslationDict } from '../i18n';
import type { EnhanceConfig, FilterMode, Point, QuadCorners, ScanPage } from '../types';

interface CropEnhanceModalProps {
  t: TranslationDict;
  page: ScanPage;
  onSave: (
    updated: {
      corners: QuadCorners;
      enhance: EnhanceConfig;
      processedDataUrl: string;
      thumbnailDataUrl: string;
      width: number;
      height: number;
    },
    runOcrAfter: boolean
  ) => void;
  onSplitSpread: (splitRatio: number) => void;
  onClose: () => void;
}

/**
 * Samples the bright paper background around (cx, cy) so erased finger/scribble strokes
 * blend invisibly into the surrounding page margin.
 */
function samplePaperColor(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
): string {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const sampleR = Math.max(18, Math.round(radius * 1.45));
  const vals: [number, number, number, number][] = [];

  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2;
    const sx = Math.max(0, Math.min(w - 1, Math.round(cx + Math.cos(ang) * sampleR)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(cy + Math.sin(ang) * sampleR)));
    const p = ctx.getImageData(sx, sy, 1, 1).data;
    const lum = p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114;
    vals.push([lum, p[0], p[1], p[2]]);
  }
  vals.sort((a, b) => b[0] - a[0]);
  // Pick upper quartile (~brightest clean paper tone around the finger)
  const pick = vals[Math.min(3, vals.length - 1)] || [252, 252, 252, 252];
  return `rgb(${pick[1]}, ${pick[2]}, ${pick[3]})`;
}

export const CropEnhanceModal: React.FC<CropEnhanceModalProps> = ({
  t,
  page,
  onSave,
  onSplitSpread,
  onClose,
}) => {
  const [step, setStep] = useState<'crop' | 'enhance' | 'erase' | 'split'>('enhance');
  const [corners, setCorners] = useState<QuadCorners>(page.corners);
  const [enhance, setEnhance] = useState<EnhanceConfig>({ ...page.enhance });
  const [previewUrl, setPreviewUrl] = useState<string>(page.processedDataUrl);
  const [previewSize, setPreviewSize] = useState({ w: page.width, h: page.height });
  const [processing, setProcessing] = useState(false);
  const [activeCorner, setActiveCorner] = useState<number | null>(null);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [draggingSpine, setDraggingSpine] = useState(false);

  // Finger / Scribble Eraser state
  const [brushSize, setBrushSize] = useState(34);
  const [eraseDirty, setEraseDirty] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  const eraseCanvasRef = useRef<HTMLCanvasElement>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const isDrawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const eraseColorRef = useRef<string>('rgb(255,255,255)');

  const stageRef = useRef<HTMLDivElement>(null);
  const previewTimerRef = useRef<number | null>(null);

  // Live preview render when enhancement sliders/filters or corners change
  useEffect(() => {
    if (step !== 'enhance') return;
    if (eraseDirty) return; // keep finger-erased result intact until reset
    if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current);

    previewTimerRef.current = window.setTimeout(async () => {
      setProcessing(true);
      try {
        const res = await processPageImage(page.originalDataUrl, corners, enhance, 1100);
        setPreviewUrl(res.processedDataUrl);
        setPreviewSize({ w: res.width, h: res.height });
      } finally {
        setProcessing(false);
      }
    }, 90);

    return () => {
      if (previewTimerRef.current) window.clearTimeout(previewTimerRef.current);
    };
  }, [step, corners, enhance, page.originalDataUrl, eraseDirty]);

  // Populate eraser canvas when entering 'erase' tab
  useEffect(() => {
    if (step !== 'erase') return;
    let active = true;
    (async () => {
      const c = eraseCanvasRef.current;
      if (!c) return;
      const srcUrl = eraseDirty ? previewUrl : (await processPageImage(page.originalDataUrl, corners, enhance, 1400)).processedDataUrl;
      if (!active) return;
      const img = await loadImage(srcUrl);
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      setPreviewSize({ w: c.width, h: c.height });
      if (!eraseDirty) {
        undoStackRef.current = [];
        setUndoCount(0);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const getRelativePoint = (clientX: number, clientY: number): Point | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.max(0.005, Math.min(0.995, (clientX - rect.left) / rect.width)),
      y: Math.max(0.005, Math.min(0.995, (clientY - rect.top) / rect.height)),
    };
  };

  useEffect(() => {
    if (activeCorner === null && !draggingSpine) return;

    const handleMove = (e: PointerEvent) => {
      const pt = getRelativePoint(e.clientX, e.clientY);
      if (!pt) return;
      if (activeCorner !== null) {
        setEraseDirty(false);
        setCorners((prev) => {
          const next = [...prev] as QuadCorners;
          next[activeCorner] = pt;
          return next;
        });
      } else if (draggingSpine) {
        setSplitRatio(Math.max(0.25, Math.min(0.75, pt.x)));
      }
    };

    const handleUp = () => {
      setActiveCorner(null);
      setDraggingSpine(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [activeCorner, draggingSpine]);

  const canvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = eraseCanvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
      scale: c.width / Math.max(1, rect.width),
    };
  };

  const handleEraseDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = eraseCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    e.preventDefault();
    c.setPointerCapture?.(e.pointerId);

    // Save undo snapshot (keep last 8 strokes)
    const snap = ctx.getImageData(0, 0, c.width, c.height);
    undoStackRef.current = [...undoStackRef.current.slice(-7), snap];
    setUndoCount(undoStackRef.current.length);

    const pt = canvasCoords(e);
    const scaledBrush = brushSize * pt.scale;
    eraseColorRef.current = samplePaperColor(ctx, pt.x, pt.y, scaledBrush);

    isDrawingRef.current = true;
    lastPtRef.current = { x: pt.x, y: pt.y };

    ctx.fillStyle = eraseColorRef.current;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, scaledBrush / 2, 0, Math.PI * 2);
    ctx.fill();
    setEraseDirty(true);
  };

  const handleEraseMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !eraseCanvasRef.current || !lastPtRef.current) return;
    const c = eraseCanvasRef.current;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const pt = canvasCoords(e);
    const scaledBrush = brushSize * pt.scale;

    ctx.strokeStyle = eraseColorRef.current;
    ctx.lineWidth = scaledBrush;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = { x: pt.x, y: pt.y };
  };

  const handleEraseUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPtRef.current = null;
    if (eraseCanvasRef.current) {
      setPreviewUrl(eraseCanvasRef.current.toDataURL('image/jpeg', 0.92));
    }
  };

  const handleUndoErase = () => {
    const c = eraseCanvasRef.current;
    if (!c || undoStackRef.current.length === 0) return;
    const ctx = c.getContext('2d')!;
    const prev = undoStackRef.current.pop()!;
    ctx.putImageData(prev, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setPreviewUrl(c.toDataURL('image/jpeg', 0.92));
    if (undoStackRef.current.length === 0) setEraseDirty(false);
  };

  const handleAutoDetect = async () => {
    setProcessing(true);
    try {
      const found = await detectDocumentCorners(page.originalDataUrl);
      setEraseDirty(false);
      setCorners(found);
      setStep('crop');
    } finally {
      setProcessing(false);
    }
  };

  const handleRotate = (dir: -90 | 90) => {
    setEraseDirty(false);
    setEnhance((prev) => ({
      ...prev,
      rotation: ((((prev.rotation + dir) % 360) + 360) % 360) as 0 | 90 | 180 | 270,
    }));
  };

  const handleCommit = async (runOcrAfter: boolean) => {
    setProcessing(true);
    try {
      if (eraseDirty) {
        const srcUrl =
          step === 'erase' && eraseCanvasRef.current
            ? eraseCanvasRef.current.toDataURL('image/jpeg', 0.92)
            : previewUrl;
        const img = await loadImage(srcUrl);
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d')!.drawImage(img, 0, 0);
        onSave(
          {
            corners,
            enhance,
            processedDataUrl: srcUrl,
            thumbnailDataUrl: makeThumbnailFromCanvas(c, 340),
            width: c.width,
            height: c.height,
          },
          runOcrAfter
        );
        return;
      }

      const full = await processPageImage(page.originalDataUrl, corners, enhance, 2100);
      onSave(
        {
          corners,
          enhance,
          processedDataUrl: full.processedDataUrl,
          thumbnailDataUrl: full.thumbnailDataUrl,
          width: full.width,
          height: full.height,
        },
        runOcrAfter
      );
    } finally {
      setProcessing(false);
    }
  };

  const filters: { id: FilterMode; label: string }[] = [
    { id: 'magic', label: t.filterMagic },
    { id: 'bw', label: t.filterBw },
    { id: 'sharp', label: t.filterSharp },
    { id: 'grayscale', label: t.filterGrayscale },
    { id: 'original', label: t.filterOriginal },
  ];

  const polygonPoints = corners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ');
  const loupeCorner = activeCorner !== null ? corners[activeCorner] : null;

  return (
    <div className="studio-modal-overlay" role="dialog" aria-modal="true">
      <div className="studio-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button type="button" className="btn btn-studio btn-icon btn-sm" onClick={onClose} aria-label={t.close}>
            <X size={18} />
          </button>
          <h2>{t.editScanTitle}</h2>
        </div>

        <div className="camera-mode-switch studio-header-tabs" role="tablist">
          <button
            type="button"
            className={step === 'crop' ? 'active' : ''}
            onClick={() => setStep('crop')}
            id="studio-tab-crop"
          >
            <Crop size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
            {t.autoDetect.split(' ')[0]}
          </button>
          <button
            type="button"
            className={step === 'enhance' ? 'active' : ''}
            onClick={() => setStep('enhance')}
            id="studio-tab-enhance"
          >
            <Sparkles size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
            {t.filters}
          </button>
          <button
            type="button"
            className={step === 'erase' ? 'active' : ''}
            onClick={() => setStep('erase')}
            id="studio-tab-erase"
          >
            <Eraser size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
            {t.fingerEraser}
          </button>
          <button
            type="button"
            className={step === 'split' ? 'active' : ''}
            onClick={() => setStep('split')}
            id="studio-tab-split"
          >
            <BookOpen size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
            2x
          </button>
        </div>

        <div style={{ width: 42, display: 'flex', justifyContent: 'flex-end' }}>
          {processing && <Loader2 size={18} className="spin" color="#14b8a6" />}
        </div>
      </div>

      <div className="studio-body">
        <div className="studio-canvas-area">
          <div className="crop-stage" ref={stageRef}>
            {step === 'crop' && (
              <>
                <img src={page.originalDataUrl} alt="" draggable={false} />
                <svg className="crop-svg-overlay" viewBox="0 0 100 100" preserveAspectRatio="none">
                  <polygon
                    points={polygonPoints}
                    fill="rgba(20, 184, 166, 0.14)"
                    stroke="#14b8a6"
                    strokeWidth="0.6"
                  />
                </svg>
                {corners.map((c, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className="crop-handle"
                    aria-label={`Corner ${idx + 1}`}
                    style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                      setActiveCorner(idx);
                    }}
                  />
                ))}
                {loupeCorner && (
                  <div
                    className="loupe"
                    style={{
                      left: `clamp(6px, calc(${loupeCorner.x * 100}% - 56px), calc(100% - 118px))`,
                      top: loupeCorner.y > 0.28 ? `calc(${loupeCorner.y * 100}% - 134px)` : `calc(${loupeCorner.y * 100}% + 34px)`,
                      backgroundImage: `url(${page.originalDataUrl})`,
                      backgroundSize: '420% 420%',
                      backgroundPosition: `${loupeCorner.x * 100}% ${loupeCorner.y * 100}%`,
                    }}
                  />
                )}
              </>
            )}

            {step === 'enhance' && (
              <img
                src={previewUrl}
                alt=""
                draggable={false}
                style={{ opacity: processing ? 0.85 : 1, transition: 'opacity 120ms' }}
              />
            )}

            {step === 'erase' && (
              <canvas
                ref={eraseCanvasRef}
                className="erase-canvas"
                onPointerDown={handleEraseDown}
                onPointerMove={handleEraseMove}
                onPointerUp={handleEraseUp}
                onPointerCancel={handleEraseUp}
              />
            )}

            {step === 'split' && (
              <>
                <img src={page.originalDataUrl} alt="" draggable={false} />
                <div
                  className="spine-line"
                  style={{ left: `${splitRatio * 100}%` }}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    setDraggingSpine(true);
                  }}
                >
                  <div className="spine-knob">⇄</div>
                </div>
              </>
            )}
          </div>

          {step === 'crop' && <div className="studio-tip">{t.tipCorners}</div>}
          {step === 'erase' && <div className="studio-tip">{t.eraserHint}</div>}
          {step === 'split' && <div className="studio-tip">{t.tipSpine}</div>}
          {step === 'enhance' && (
            <div className="studio-tip" style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem' }}>
              {previewSize.w} × {previewSize.h} px
            </div>
          )}
        </div>

        <aside className="studio-sidebar">
          {step === 'erase' ? (
            <div className="studio-section">
              <span className="studio-section-title">{t.eraserTitle}</span>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--studio-muted)', lineHeight: 1.45 }}>
                {t.eraserHint}
              </p>
              <div className="slider-row">
                <div className="slider-label-row">
                  <span>{t.eraserSize}</span>
                  <span>{brushSize} px</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={90}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                />
              </div>
              <div className="studio-tool-grid">
                <button
                  type="button"
                  className="btn btn-studio btn-sm"
                  disabled={undoCount === 0}
                  onClick={handleUndoErase}
                >
                  <Undo2 size={14} />
                  {t.eraserUndo} ({undoCount})
                </button>
                <button
                  type="button"
                  className="btn btn-studio btn-sm"
                  disabled={!eraseDirty}
                  onClick={async () => {
                    setEraseDirty(false);
                    undoStackRef.current = [];
                    setUndoCount(0);
                    const res = await processPageImage(page.originalDataUrl, corners, enhance, 1400);
                    setPreviewUrl(res.processedDataUrl);
                    const c = eraseCanvasRef.current;
                    if (c) {
                      const img = await loadImage(res.processedDataUrl);
                      c.width = img.naturalWidth;
                      c.height = img.naturalHeight;
                      c.getContext('2d')!.drawImage(img, 0, 0);
                    }
                  }}
                >
                  {t.eraserReset}
                </button>
              </div>
            </div>
          ) : step === 'split' ? (
            <div className="studio-section">
              <span className="studio-section-title">{t.splitBook}</span>
              <div className="slider-row">
                <div className="slider-label-row">
                  <span>{t.spinePosition}</span>
                  <span>{Math.round(splitRatio * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={25}
                  max={75}
                  value={Math.round(splitRatio * 100)}
                  onChange={(e) => setSplitRatio(Number(e.target.value) / 100)}
                />
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSplitSpread(splitRatio)}
                id="btn-confirm-split"
              >
                <BookOpen size={16} />
                {t.splitConfirm}
              </button>
            </div>
          ) : (
            <>
              <div className="studio-section">
                <span className="studio-section-title">{t.editCrop}</span>
                <div className="studio-tool-grid">
                  <button
                    type="button"
                    className="btn btn-studio btn-sm"
                    onClick={handleAutoDetect}
                    disabled={processing}
                    id="btn-auto-detect"
                  >
                    <Wand2 size={14} />
                    {t.autoDetect}
                  </button>
                  <button
                    type="button"
                    className="btn btn-studio btn-sm"
                    onClick={() => {
                      setEraseDirty(false);
                      setCorners([
                        { x: 0.01, y: 0.01 },
                        { x: 0.99, y: 0.01 },
                        { x: 0.99, y: 0.99 },
                        { x: 0.01, y: 0.99 },
                      ]);
                      setStep('crop');
                    }}
                  >
                    {t.resetCorners}
                  </button>
                  <button type="button" className="btn btn-studio btn-sm" onClick={() => handleRotate(-90)}>
                    <RotateCcw size={14} />
                    -90°
                  </button>
                  <button type="button" className="btn btn-studio btn-sm" onClick={() => handleRotate(90)}>
                    <RotateCw size={14} />
                    +90°
                  </button>
                </div>
              </div>

              <div className="studio-section">
                <span className="studio-section-title">{t.filters}</span>
                <div className="filter-pills">
                  {filters.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`filter-pill ${enhance.filter === f.id ? 'active' : ''}`}
                      onClick={() => {
                        setEraseDirty(false);
                        setStep('enhance');
                        setEnhance((prev) => ({ ...prev, filter: f.id }));
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="studio-section">
                <span className="studio-section-title">{t.adjustments}</span>

                <div className="slider-row">
                  <div className="slider-label-row">
                    <span>{t.shadowRemoval}</span>
                    <span>{enhance.shadowRemoval}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={enhance.shadowRemoval}
                    onChange={(e) => {
                      setEraseDirty(false);
                      setStep('enhance');
                      setEnhance((prev) => ({ ...prev, shadowRemoval: Number(e.target.value) }));
                    }}
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label-row">
                    <span>{t.curveDewarp}</span>
                    <span>{enhance.curveDewarp}</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    value={enhance.curveDewarp}
                    onChange={(e) => {
                      setEraseDirty(false);
                      setStep('enhance');
                      setEnhance((prev) => ({ ...prev, curveDewarp: Number(e.target.value) }));
                    }}
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label-row">
                    <span>{t.contrast}</span>
                    <span>{enhance.contrast}</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={60}
                    value={enhance.contrast}
                    onChange={(e) => {
                      setEraseDirty(false);
                      setStep('enhance');
                      setEnhance((prev) => ({ ...prev, contrast: Number(e.target.value) }));
                    }}
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label-row">
                    <span>{t.brightness}</span>
                    <span>{enhance.brightness}</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    value={enhance.brightness}
                    onChange={(e) => {
                      setEraseDirty(false);
                      setStep('enhance');
                      setEnhance((prev) => ({ ...prev, brightness: Number(e.target.value) }));
                    }}
                  />
                </div>

                <div className="slider-row">
                  <div className="slider-label-row">
                    <span>{t.sharpness}</span>
                    <span>{enhance.sharpness}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={enhance.sharpness}
                    onChange={(e) => {
                      setEraseDirty(false);
                      setStep('enhance');
                      setEnhance((prev) => ({ ...prev, sharpness: Number(e.target.value) }));
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      <div className="studio-footer">
        <button type="button" className="btn btn-studio" onClick={onClose}>
          {t.cancel}
        </button>
        <button
          type="button"
          className="btn btn-studio"
          disabled={processing}
          onClick={() => handleCommit(false)}
          id="studio-save-btn"
        >
          {t.savePage}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={processing}
          onClick={() => handleCommit(true)}
          id="studio-save-ocr-btn"
        >
          {processing ? <Loader2 size={16} className="spin" /> : <ScanText size={16} />}
          {t.saveAndOcr}
        </button>
      </div>
    </div>
  );
};
