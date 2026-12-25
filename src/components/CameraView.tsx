import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Camera as NativeCamera, CameraResultType, CameraSource } from '@capacitor/camera';
import {
  Camera,
  Check,
  Flashlight,
  Grid3x3,
  ImagePlus,
  RefreshCw,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import { detectDocumentCorners } from '../engine/imageProcessing';
import type { TranslationDict } from '../i18n';
import type { BookOrder, QuadCorners, ScanMode } from '../types';

export interface CapturedShot {
  dataUrl: string;
  width: number;
  height: number;
  mode: ScanMode;
  bookOrder: BookOrder;
  detectedCorners?: QuadCorners;
}

interface CameraViewProps {
  t: TranslationDict;
  defaultAutoScan?: boolean;
  defaultBookOrder?: BookOrder;
  onComplete: (shots: CapturedShot[]) => void;
  onImportFiles: (files: File[]) => void;
  onClose: () => void;
}

export const CameraView: React.FC<CameraViewProps> = ({
  t,
  defaultAutoScan = false,
  defaultBookOrder = 'ltr',
  onComplete,
  onImportFiles,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevFrameRef = useRef<Uint8Array | null>(null);
  const steadyTicksRef = useRef(0);
  const cooldownUntilRef = useRef(0);
  const timerIntervalRef = useRef<number | null>(null);
  const latestCornersRef = useRef<QuadCorners | null>(null);
  const smoothedCornersRef = useRef<QuadCorners | null>(null);
  const stableQuadTicksRef = useRef(0);

  const [mode, setMode] = useState<ScanMode>('single');
  const [bookOrder, setBookOrder] = useState<BookOrder>(defaultBookOrder);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [showGrid, setShowGrid] = useState(true);
  const [autoScan, setAutoScan] = useState(defaultAutoScan);
  const [autoProgress, setAutoProgress] = useState(0); // 0..100
  const [timerSec, setTimerSec] = useState<0 | 3 | 5>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [error, setError] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [liveCorners, setLiveCorners] = useState<QuadCorners | null>(null);
  const [pageLocked, setPageLocked] = useState(false);

  const isNative = Capacitor.isNativePlatform();

  const stopStream = useCallback(() => {
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async (facing: 'environment' | 'user') => {
    stopStream();
    setError(false);
    setHasTorch(false);
    setTorchOn(false);
    prevFrameRef.current = null;
    steadyTicksRef.current = 0;
    setAutoProgress(0);

    if (Capacitor.isNativePlatform()) {
      try {
        await NativeCamera.requestPermissions({ permissions: ['camera'] });
      } catch {
        // continue to check getUserMedia
      }
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(true);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 2560 },
          height: { ideal: 1920 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      const track = stream.getVideoTracks()[0];
      const caps = track.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
      if (caps && caps.torch) setHasTorch(true);
    } catch {
      setError(true);
    }
  }, [stopStream]);

  useEffect(() => {
    startCamera(facingMode);
    return () => stopStream();
  }, [facingMode, startCamera, stopStream]);

  const snapFrameNow = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    setFlashing(true);
    window.setTimeout(() => setFlashing(false), 240);
    cooldownUntilRef.current = Date.now() + 2600;
    steadyTicksRef.current = 0;
    setAutoProgress(0);

    // Subtle haptic feedback on Android phones
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(25);
    }

    setShots((prev) => [
      ...prev,
      {
        dataUrl,
        width: canvas.width,
        height: canvas.height,
        mode,
        bookOrder,
        detectedCorners: latestCornersRef.current || undefined,
      },
    ]);
  }, [bookOrder, mode]);

  // Continuous live document edge detection with EMA temporal smoothing & page-lock (vFlat feel)
  useEffect(() => {
    if (error) {
      setLiveCorners(null);
      setPageLocked(false);
      latestCornersRef.current = null;
      smoothedCornersRef.current = null;
      stableQuadTicksRef.current = 0;
      return;
    }
    if (!detectCanvasRef.current) {
      detectCanvasRef.current = document.createElement('canvas');
      detectCanvasRef.current.width = 260;
      detectCanvasRef.current.height = 195;
    }
    let busy = false;
    const timer = window.setInterval(async () => {
      if (busy) return;
      const video = videoRef.current;
      const dc = detectCanvasRef.current;
      if (!video || !dc || video.videoWidth === 0) return;
      busy = true;
      try {
        const aspect = video.videoWidth / Math.max(1, video.videoHeight);
        dc.width = 260;
        dc.height = Math.max(140, Math.round(260 / aspect));
        dc.getContext('2d')!.drawImage(video, 0, 0, dc.width, dc.height);
        const found = await detectDocumentCorners(dc);
        // Ignore near-full frame fallback when no clear page border is visible
        const isDefault =
          found[0].x <= 0.04 && found[0].y <= 0.04 &&
          found[1].x >= 0.96 && found[1].y <= 0.04 &&
          found[2].x >= 0.96 && found[2].y >= 0.96 &&
          found[3].x <= 0.04 && found[3].y >= 0.96;
        if (isDefault) {
          stableQuadTicksRef.current = 0;
          smoothedCornersRef.current = null;
          latestCornersRef.current = null;
          setPageLocked(false);
          setLiveCorners(null);
        } else {
          // EMA smoothing eliminates jittery jumps frame-to-frame
          const prev = smoothedCornersRef.current;
          const alpha = 0.42;
          let avgDelta = 1;
          let smoothed: QuadCorners;
          if (prev) {
            avgDelta =
              found.reduce(
                (sum, p, i) => sum + Math.hypot(p.x - prev[i].x, p.y - prev[i].y),
                0
              ) / 4;
            smoothed = found.map((p, i) => ({
              x: prev[i].x * (1 - alpha) + p.x * alpha,
              y: prev[i].y * (1 - alpha) + p.y * alpha,
            })) as QuadCorners;
          } else {
            smoothed = found;
          }
          smoothedCornersRef.current = smoothed;
          latestCornersRef.current = smoothed;
          if (avgDelta < 0.032) {
            stableQuadTicksRef.current = Math.min(4, stableQuadTicksRef.current + 1);
          } else {
            stableQuadTicksRef.current = Math.max(0, stableQuadTicksRef.current - 1);
          }
          setPageLocked(stableQuadTicksRef.current >= 2);

          // Map raw video coords -> visible viewport coords inside object-fit: cover
          const rect = video.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const vidAspect = video.videoWidth / video.videoHeight;
            const boxAspect = rect.width / rect.height;
            let scaleX = 1;
            let scaleY = 1;
            let offX = 0;
            let offY = 0;
            if (vidAspect > boxAspect) {
              scaleX = vidAspect / boxAspect;
              offX = (1 - scaleX) / 2;
            } else {
              scaleY = boxAspect / vidAspect;
              offY = (1 - scaleY) / 2;
            }
            setLiveCorners(
              smoothed.map((p) => ({
                x: p.x * scaleX + offX,
                y: p.y * scaleY + offY,
              })) as QuadCorners
            );
          } else {
            setLiveCorners(smoothed);
          }
        }
      } catch {
        // ignore transient frame error
      } finally {
        busy = false;
      }
    }, 300);

    return () => window.clearInterval(timer);
  }, [error]);

  const triggerCapture = useCallback(() => {
    if (error || countdown !== null) return;
    if (timerSec === 0) {
      snapFrameNow();
      return;
    }
    let left = timerSec;
    setCountdown(left);
    timerIntervalRef.current = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        if (timerIntervalRef.current) window.clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
        setCountdown(null);
        snapFrameNow();
      } else {
        setCountdown(left);
      }
    }, 1000);
  }, [countdown, error, snapFrameNow, timerSec]);

  // vFlat-style Auto-Scan frame stability detector
  useEffect(() => {
    if (!autoScan || error) {
      setAutoProgress(0);
      steadyTicksRef.current = 0;
      return;
    }

    if (!sampleCanvasRef.current) {
      sampleCanvasRef.current = document.createElement('canvas');
      sampleCanvasRef.current.width = 48;
      sampleCanvasRef.current.height = 36;
    }

    const interval = window.setInterval(() => {
      const video = videoRef.current;
      const sc = sampleCanvasRef.current;
      if (!video || !sc || video.videoWidth === 0 || Date.now() < cooldownUntilRef.current) {
        setAutoProgress(0);
        return;
      }

      const ctx = sc.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, 48, 36);
      const data = ctx.getImageData(0, 0, 48, 36).data;
      const lum = new Uint8Array(48 * 36);
      for (let i = 0; i < lum.length; i++) {
        lum[i] = Math.round(data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);
      }

      const prev = prevFrameRef.current;
      prevFrameRef.current = lum;
      if (!prev) return;

      let diffSum = 0;
      for (let i = 0; i < lum.length; i++) {
        diffSum += Math.abs(lum[i] - prev[i]);
      }
      const meanDiff = diffSum / lum.length;

      if (meanDiff < 6.5) {
        steadyTicksRef.current = Math.min(5, steadyTicksRef.current + 1);
      } else {
        steadyTicksRef.current = Math.max(0, steadyTicksRef.current - 2);
      }

      const pct = Math.round((steadyTicksRef.current / 5) * 100);
      setAutoProgress(pct);
      if (steadyTicksRef.current >= 5) {
        snapFrameNow();
      }
    }, 300);

    return () => window.clearInterval(interval);
  }, [autoScan, error, snapFrameNow]);

  const handleNativeCapture = async () => {
    try {
      const photo = await NativeCamera.getPhoto({
        quality: 92,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
      });
      if (photo.dataUrl) {
        const img = new Image();
        await new Promise((res) => { img.onload = res; img.onerror = res; img.src = photo.dataUrl!; });
        setShots((prev) => [
          ...prev,
          {
            dataUrl: photo.dataUrl!,
            width: img.naturalWidth || 1600,
            height: img.naturalHeight || 2200,
            mode,
            bookOrder,
          },
        ]);
      }
    } catch {
      // user canceled native camera
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // torch not supported
    }
  };

  const cycleTimer = () => {
    setTimerSec((s) => (s === 0 ? 3 : s === 3 ? 5 : 0));
  };

  const handleDone = () => {
    stopStream();
    onComplete(shots);
  };

  const ringRadius = 35;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (autoProgress / 100) * ringCircumference;

  return (
    <div className="camera-overlay" role="dialog" aria-modal="true" aria-label={t.cameraTitle}>
      <div className="camera-topbar">
        <button
          type="button"
          className="btn btn-studio btn-icon btn-sm"
          onClick={() => {
            stopStream();
            onClose();
          }}
          aria-label={t.close}
        >
          <X size={18} />
        </button>

        <div className="camera-mode-switch" role="group">
          <button
            type="button"
            className={mode === 'single' ? 'active' : ''}
            onClick={() => setMode('single')}
          >
            {t.singlePage}
          </button>
          <button
            type="button"
            className={mode === 'book' ? 'active' : ''}
            onClick={() => setMode('book')}
          >
            {t.twoPages}
          </button>
        </div>

        <div className="camera-topbar-actions">
          <button
            type="button"
            className={`btn btn-sm ${autoScan ? 'btn-studio-active' : 'btn-studio'}`}
            style={{ padding: '0 8px', height: 30, fontSize: '0.72rem' }}
            onClick={() => setAutoScan((a) => !a)}
            title={t.autoScanOn}
            id="cam-autoscan-btn"
          >
            <Zap size={13} />
            <span>{t.autoScan}</span>
          </button>
          <button
            type="button"
            className={`btn btn-sm ${timerSec > 0 ? 'btn-studio-active' : 'btn-studio'}`}
            style={{ padding: '0 8px', height: 30, fontSize: '0.72rem' }}
            onClick={cycleTimer}
            title={t.timerLabel}
            id="cam-timer-btn"
          >
            <Timer size={13} />
            <span>{timerSec > 0 ? `${timerSec}s` : ''}</span>
          </button>
          {hasTorch && (
            <button
              type="button"
              className={`btn btn-icon btn-sm ${torchOn ? 'btn-studio-active' : 'btn-studio'}`}
              onClick={toggleTorch}
              title={t.flashToggle}
            >
              <Flashlight size={15} />
            </button>
          )}
          <button
            type="button"
            className={`btn btn-icon btn-sm ${showGrid ? 'btn-studio-active' : 'btn-studio'}`}
            onClick={() => setShowGrid((g) => !g)}
            title={t.gridToggle}
          >
            <Grid3x3 size={15} />
          </button>
          <button
            type="button"
            className="btn btn-studio btn-icon btn-sm"
            onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
            title={t.switchCamera}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      <div
        className="camera-stage"
        onClick={() => {
          if (!error) triggerCapture();
        }}
      >
        {error ? (
          <div className="camera-error-box" onClick={(e) => e.stopPropagation()}>
            <Camera size={36} color="#14b8a6" />
            <h3>{t.cameraErrorTitle}</h3>
            <p>{t.cameraErrorDesc}</p>
            <div style={{ display: 'flex', gap: 10, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
              {isNative && (
                <button type="button" className="btn btn-primary" onClick={handleNativeCapture}>
                  <Camera size={17} />
                  {t.capture}
                </button>
              )}
              <button
                type="button"
                className={isNative ? 'btn btn-studio' : 'btn btn-primary'}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={17} />
                {t.importGallery}
              </button>
              <button
                type="button"
                className="btn btn-studio"
                onClick={() => {
                  stopStream();
                  onClose();
                }}
              >
                {t.close}
              </button>
            </div>
          </div>
        ) : (
          <>
            <video ref={videoRef} className="camera-video" playsInline muted autoPlay />
            {liveCorners && (
              <svg className="camera-live-quad" viewBox="0 0 100 100" preserveAspectRatio="none">
                <polygon
                  points={liveCorners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ')}
                  fill={pageLocked ? 'rgba(16, 185, 129, 0.22)' : 'rgba(20, 184, 166, 0.14)'}
                  stroke={pageLocked ? '#10b981' : '#14b8a6'}
                  strokeWidth={pageLocked ? '1.1' : '0.75'}
                  strokeLinejoin="round"
                />
                {liveCorners.map((c, i) => (
                  <circle
                    key={i}
                    cx={c.x * 100}
                    cy={c.y * 100}
                    r={pageLocked ? 1.5 : 1.1}
                    fill={pageLocked ? '#10b981' : '#14b8a6'}
                    stroke="#ffffff"
                    strokeWidth="0.35"
                  />
                ))}
              </svg>
            )}
            <div className={`camera-guide ${autoProgress > 40 || pageLocked ? 'steady' : ''}`}>
              {showGrid && <div className="camera-guide-grid" />}
              {mode === 'book' && <div className="camera-guide-book" />}
              <span className="camera-guide-label">
                {pageLocked
                  ? '✓ Faqja u kap — gati!'
                  : autoScan
                  ? t.autoScanOn
                  : mode === 'book'
                  ? t.twoPages
                  : t.tapToScan}
              </span>
              {mode === 'book' && (
                <div className="book-page-labels">
                  <span>{bookOrder === 'ltr' ? `1 · ${t.bookGuideLeft}` : `2 · ${t.bookGuideLeft}`}</span>
                  <button
                    type="button"
                    className="book-order-chip"
                    onClick={(e) => {
                      e.stopPropagation();
                      setBookOrder((o) => (o === 'ltr' ? 'rtl' : 'ltr'));
                    }}
                  >
                    {bookOrder === 'ltr' ? t.bookOrderLtr : t.bookOrderRtl}
                  </button>
                  <span>{bookOrder === 'ltr' ? `2 · ${t.bookGuideRight}` : `1 · ${t.bookGuideRight}`}</span>
                </div>
              )}
            </div>
            {countdown !== null && (
              <div className="camera-countdown">{countdown}</div>
            )}
            {flashing && <div className="camera-flash-anim" />}
          </>
        )}
      </div>

      <div className="camera-bottombar">
        <div className="camera-left-slot">
          <button
            type="button"
            className="btn btn-studio btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={16} />
            <span>{t.importGallery}</span>
          </button>
          {isNative && (
            <button
              type="button"
              className="btn btn-studio btn-icon btn-sm"
              onClick={handleNativeCapture}
              title="Native Camera"
            >
              <Camera size={16} />
            </button>
          )}
        </div>

        <div className="shutter-ring-wrap">
          {autoScan && autoProgress > 0 && (
            <svg className="shutter-progress-svg" viewBox="0 0 80 80">
              <circle
                cx="40"
                cy="40"
                r={ringRadius}
                fill="none"
                stroke="#14b8a6"
                strokeWidth="4"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                strokeLinecap="round"
                transform="rotate(-90 40 40)"
              />
            </svg>
          )}
          <button
            type="button"
            className="shutter-btn"
            onClick={error && isNative ? handleNativeCapture : triggerCapture}
            disabled={error && !isNative}
            aria-label={t.capture}
          >
            <span className="shutter-btn-inner" />
          </button>
        </div>

        <div className="camera-right-slot">
          {shots.length > 0 && (
            <button type="button" className="captured-thumb-btn" onClick={handleDone}>
              <img src={shots[shots.length - 1].dataUrl} alt="" />
              <span>{shots.length}</span>
              <Check size={15} color="#14b8a6" />
            </button>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length > 0) {
            stopStream();
            onImportFiles(files);
          }
        }}
      />
    </div>
  );
};
