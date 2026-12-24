import type { EnhanceConfig, Point, QuadCorners } from '../types';

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Computes distance between two normalized or pixel points.
 */
function dist(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Orders any 4 corners clockwise as [TL, TR, BR, BL].
 */
export function orderCorners(pts: Point[]): QuadCorners {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  // Find TL (smallest x + y)
  let tlIdx = 0;
  let minSum = Infinity;
  sorted.forEach((p, i) => {
    const s = p.x + p.y;
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  });
  return [
    sorted[tlIdx % 4],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

/**
 * Fast automatic document edge/corner detector using adaptive luminance thresholding
 * and extremal projection on a downscaled canvas.
 */
export async function detectDocumentCorners(src: string | HTMLImageElement): Promise<QuadCorners> {
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const maxDim = 240;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(32, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(32, Math.round((img.naturalHeight || img.height) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [
    { x: 0.04, y: 0.04 },
    { x: 0.96, y: 0.04 },
    { x: 0.96, y: 0.96 },
    { x: 0.04, y: 0.96 },
  ];

  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  // Convert to grayscale luminance & compute histogram
  const gray = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) {
    const lum = Math.round(data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);
    gray[i] = lum;
    hist[lum]++;
  }

  // Otsu threshold to separate bright paper from darker desk/background
  const total = w * h;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let thresh = 140;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      thresh = t;
    }
  }

  // Check border brightness — if border is already mostly bright (clean scan), keep near-full bounds
  let borderBright = 0;
  let borderTotal = 0;
  for (let x = 0; x < w; x++) {
    borderTotal += 2;
    if (gray[x] >= thresh) borderBright++;
    if (gray[(h - 1) * w + x] >= thresh) borderBright++;
  }
  for (let y = 0; y < h; y++) {
    borderTotal += 2;
    if (gray[y * w] >= thresh) borderBright++;
    if (gray[y * w + w - 1] >= thresh) borderBright++;
  }
  if (borderBright / borderTotal > 0.72) {
    return [
      { x: 0.02, y: 0.02 },
      { x: 0.98, y: 0.02 },
      { x: 0.98, y: 0.98 },
      { x: 0.02, y: 0.98 },
    ];
  }

  // Build binary mask for bright pixels + 3x3 erosion to reject noise speckles
  const mask = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let brightNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (gray[(y + dy) * w + (x + dx)] >= thresh) brightNeighbors++;
        }
      }
      if (brightNeighbors >= 6) mask[y * w + x] = 1;
    }
  }

  // Extreme corner scoring: min(x+y), max(x-y), max(x+y), min(x-y)
  let tl: Point = { x: 0.04, y: 0.04 };
  let tr: Point = { x: 0.96, y: 0.04 };
  let br: Point = { x: 0.96, y: 0.96 };
  let bl: Point = { x: 0.04, y: 0.96 };
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let count = 0;

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      if (!mask[y * w + x]) continue;
      count++;
      const s = x + y;
      const d = x - y;
      if (s < minSum) { minSum = s; tl = { x: x / w, y: y / h }; }
      if (s > maxSum) { maxSum = s; br = { x: x / w, y: y / h }; }
      if (d > maxDiff) { maxDiff = d; tr = { x: x / w, y: y / h }; }
      if (d < minDiff) { minDiff = d; bl = { x: x / w, y: y / h }; }
    }
  }

  if (count < total * 0.12) {
    return [
      { x: 0.04, y: 0.04 },
      { x: 0.96, y: 0.04 },
      { x: 0.96, y: 0.96 },
      { x: 0.04, y: 0.96 },
    ];
  }

  // Validate area isn't degenerate
  const ordered = orderCorners([tl, tr, br, bl]);
  const topW = dist(ordered[0], ordered[1]);
  const botW = dist(ordered[3], ordered[2]);
  const leftH = dist(ordered[0], ordered[3]);
  const rightH = dist(ordered[1], ordered[2]);
  if (Math.min(topW, botW) < 0.25 || Math.min(leftH, rightH) < 0.25) {
    return [
      { x: 0.04, y: 0.04 },
      { x: 0.96, y: 0.04 },
      { x: 0.96, y: 0.96 },
      { x: 0.04, y: 0.96 },
    ];
  }

  return ordered.map((p) => ({
    x: clamp(p.x, 0.005, 0.995),
    y: clamp(p.y, 0.005, 0.995),
  })) as QuadCorners;
}

/**
 * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinear8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Computes projective homography H mapping dst(x,y) -> src(u,v) for inverse warping.
 */
function computeHomography(dstPts: Point[], srcPts: Point[]): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const x = dstPts[i].x;
    const y = dstPts[i].y;
    const u = srcPts[i].x;
    const v = srcPts[i].y;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solveLinear8(A, b);
  return h ? [...h, 1] : null;
}

/**
 * Warps a 4-corner quadrilateral inside an image into a crisp flat rectangle
 * using inverse homography + bilinear interpolation.
 */
export function warpPerspectiveToCanvas(
  img: HTMLImageElement | HTMLCanvasElement,
  corners: QuadCorners,
  maxOutputDim = 2200
): HTMLCanvasElement {
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight : img.height;

  const srcPts: Point[] = corners.map((p) => ({
    x: p.x * srcW,
    y: p.y * srcH,
  }));

  const topW = dist(srcPts[0], srcPts[1]);
  const botW = dist(srcPts[3], srcPts[2]);
  const leftH = dist(srcPts[0], srcPts[3]);
  const rightH = dist(srcPts[1], srcPts[2]);

  let outW = Math.round(Math.max(topW, botW));
  let outH = Math.round(Math.max(leftH, rightH));
  outW = Math.max(64, outW);
  outH = Math.max(64, outH);

  const scale = Math.min(1, maxOutputDim / Math.max(outW, outH));
  outW = Math.round(outW * scale);
  outH = Math.round(outH * scale);

  // Check if corners are basically full frame (fast path)
  const isNearFull =
    Math.abs(corners[0].x) < 0.006 && Math.abs(corners[0].y) < 0.006 &&
    Math.abs(corners[1].x - 1) < 0.006 && Math.abs(corners[1].y) < 0.006 &&
    Math.abs(corners[2].x - 1) < 0.006 && Math.abs(corners[2].y - 1) < 0.006 &&
    Math.abs(corners[3].x) < 0.006 && Math.abs(corners[3].y - 1) < 0.006;

  const dstCanvas = document.createElement('canvas');
  dstCanvas.width = outW;
  dstCanvas.height = outH;
  const dstCtx = dstCanvas.getContext('2d', { willReadFrequently: true })!;

  if (isNearFull) {
    dstCtx.drawImage(img, 0, 0, outW, outH);
    return dstCanvas;
  }

  // Read source pixels
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0, srcW, srcH);
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

  const dstPts: Point[] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const H = computeHomography(dstPts, srcPts);
  if (!H) {
    dstCtx.drawImage(img, 0, 0, outW, outH);
    return dstCanvas;
  }

  const outImg = dstCtx.createImageData(outW, outH);
  const dstData = outImg.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  for (let y = 0; y < outH; y++) {
    const rowOff = y * outW * 4;
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + 1;
      const u = (h0 * x + h1 * y + h2) / denom;
      const v = (h3 * x + h4 * y + h5) / denom;

      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const di = rowOff + x * 4;

      if (x0 >= 0 && x0 < srcW - 1 && y0 >= 0 && y0 < srcH - 1) {
        const fx = u - x0;
        const fy = v - y0;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const i00 = (y0 * srcW + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + srcW * 4;
        const i11 = i01 + 4;

        dstData[di] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
        dstData[di + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
        dstData[di + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
        dstData[di + 3] = 255;
      } else {
        dstData[di] = 255;
        dstData[di + 1] = 255;
        dstData[di + 2] = 255;
        dstData[di + 3] = 255;
      }
    }
  }

  dstCtx.putImageData(outImg, 0, 0);
  return dstCanvas;
}

/**
 * Rotates a canvas by 0, 90, 180, or 270 degrees clockwise.
 */
export function rotateCanvas(src: HTMLCanvasElement, angle: 0 | 90 | 180 | 270): HTMLCanvasElement {
  if (angle === 0) return src;
  const out = document.createElement('canvas');
  const swap = angle === 90 || angle === 270;
  out.width = swap ? src.height : src.width;
  out.height = swap ? src.width : src.height;
  const ctx = out.getContext('2d')!;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

/**
 * Flattens curved book pages using smooth vertical arc displacement & gentle horizontal stretch.
 * Positive curveAmount straightens a page that curves downward toward the center/spine.
 */
export function dewarpBookCurve(src: HTMLCanvasElement, curveAmount: number): HTMLCanvasElement {
  if (Math.abs(curveAmount) < 1) return src;
  const w = src.width;
  const h = src.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const srcCtx = src.getContext('2d', { willReadFrequently: true })!;
  const dstCtx = out.getContext('2d', { willReadFrequently: true })!;
  const srcData = srcCtx.getImageData(0, 0, w, h).data;
  const outImg = dstCtx.createImageData(w, h);
  const dstData = outImg.data;

  // Max displacement ratio relative to height
  const amp = (curveAmount / 100) * 0.14 * h;

  for (let x = 0; x < w; x++) {
    const nx = (x / Math.max(1, w - 1)) * 2 - 1; // -1..1
    const arch = 1 - nx * nx; // 0 at edges, 1 at center
    for (let y = 0; y < h; y++) {
      const ny = y / Math.max(1, h - 1); // 0..1
      // Stronger curve correction near top & bottom margins (like real book cylinder projection)
      const edgeWeight = Math.cos(ny * Math.PI * 0.5) * 0.75 + 0.25;
      const v = y + amp * arch * (edgeWeight * 1.4 - 0.35);
      const y0 = Math.floor(v);
      const di = (y * w + x) * 4;

      if (y0 >= 0 && y0 < h - 1) {
        const fy = v - y0;
        const i0 = (y0 * w + x) * 4;
        const i1 = i0 + w * 4;
        dstData[di] = srcData[i0] * (1 - fy) + srcData[i1] * fy;
        dstData[di + 1] = srcData[i0 + 1] * (1 - fy) + srcData[i1 + 1] * fy;
        dstData[di + 2] = srcData[i0 + 2] * (1 - fy) + srcData[i1 + 2] * fy;
        dstData[di + 3] = 255;
      } else {
        dstData[di] = 255;
        dstData[di + 1] = 255;
        dstData[di + 2] = 255;
        dstData[di + 3] = 255;
      }
    }
  }

  dstCtx.putImageData(outImg, 0, 0);
  return out;
}

/**
 * Estimates smooth background illumination map using a downsampled multi-pass blur
 * (approximates Gaussian background for shadow removal).
 */
function estimateBackground(canvas: HTMLCanvasElement, radiusRatio = 0.055): Float32Array {
  const w = canvas.width;
  const h = canvas.height;
  // Downsample strongly for ultra-fast smooth background estimation
  const ds = Math.max(1, Math.round(Math.max(w, h) / 140));
  const sw = Math.max(8, Math.round(w / ds));
  const sh = Math.max(8, Math.round(h / ds));

  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const sdata = sctx.getImageData(0, 0, sw, sh).data;

  const lum = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    lum[i] = sdata[i * 4] * 0.299 + sdata[i * 4 + 1] * 0.587 + sdata[i * 4 + 2] * 0.114;
  }

  // Max-filter dilation first so dark ink strokes don't drag down the paper illumination estimate
  const dil = new Float32Array(sw * sh);
  const dRad = clamp(Math.round(Math.min(sw, sh) * 0.03), 1, 5);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let mx = 0;
      const y0 = Math.max(0, y - dRad);
      const y1 = Math.min(sh - 1, y + dRad);
      const x0 = Math.max(0, x - dRad);
      const x1 = Math.min(sw - 1, x + dRad);
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          const val = lum[yy * sw + xx];
          if (val > mx) mx = val;
        }
      }
      dil[y * sw + x] = mx;
    }
  }

  // Separable box blur (2 passes) to smooth the background illumination map
  const bRad = clamp(Math.round(Math.max(sw, sh) * radiusRatio), 2, 14);
  const temp = new Float32Array(sw * sh);
  const blur = new Float32Array(sw * sh);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      let cnt = 0;
      const x0 = Math.max(0, x - bRad);
      const x1 = Math.min(sw - 1, x + bRad);
      for (let xx = x0; xx <= x1; xx++) {
        sum += dil[y * sw + xx];
        cnt++;
      }
      temp[y * sw + x] = sum / cnt;
    }
  }
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      let cnt = 0;
      const y0 = Math.max(0, y - bRad);
      const y1 = Math.min(sh - 1, y + bRad);
      for (let yy = y0; yy <= y1; yy++) {
        sum += temp[yy * sw + x];
        cnt++;
      }
      blur[y * sw + x] = sum / cnt;
    }
  }

  // Upsample back to full size with bilinear interpolation
  const full = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = (y / Math.max(1, h - 1)) * (sh - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < w; x++) {
      const sx = (x / Math.max(1, w - 1)) * (sw - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;

      const v00 = blur[y0 * sw + x0];
      const v10 = blur[y0 * sw + x1];
      const v01 = blur[y1 * sw + x0];
      const v11 = blur[y1 * sw + x1];
      full[y * w + x] =
        v00 * (1 - fx) * (1 - fy) +
        v10 * fx * (1 - fy) +
        v01 * (1 - fx) * fy +
        v11 * fx * fy;
    }
  }
  return full;
}

/**
 * Fast integral-image adaptive threshold (Bradley-Roth) for ultra-crisp B&W OCR mode.
 */
function applyAdaptiveThreshold(data: Uint8ClampedArray, w: number, h: number, tBias = 0.14): void {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  }

  const iw = w + 1;
  const integral = new Float64Array(iw * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    for (let x = 1; x <= w; x++) {
      rowSum += gray[(y - 1) * w + (x - 1)];
      integral[y * iw + x] = integral[(y - 1) * iw + x] + rowSum;
    }
  }

  const half = clamp(Math.round(Math.min(w, h) / 28), 8, 36);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(h - 1, y + half);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(w - 1, x + half);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * iw + (x1 + 1)] -
        integral[y0 * iw + (x1 + 1)] -
        integral[(y1 + 1) * iw + x0] +
        integral[y0 * iw + x0];
      const mean = sum / area;
      const g = gray[y * w + x];
      const val = g < mean * (1 - tBias) ? 0 : 255;
      const di = (y * w + x) * 4;
      data[di] = val;
      data[di + 1] = val;
      data[di + 2] = val;
      data[di + 3] = 255;
    }
  }
}

/**
 * Simple fast 3x3 unsharp mask to sharpen blurry text edges.
 */
function applyUnsharpMask(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (amount <= 0.01) return;
  const copy = new Uint8ClampedArray(data);
  const a = amount * 0.9;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const blur =
          (copy[i - 4 + c] + copy[i + 4 + c] + copy[i - w * 4 + c] + copy[i + w * 4 + c]) * 0.25;
        data[i + c] = clamp(copy[i + c] + a * (copy[i + c] - blur), 0, 255);
      }
    }
  }
}

/**
 * Applies the full vFlat-style enhancement pipeline onto a canvas.
 */
export function applyEnhancement(srcCanvas: HTMLCanvasElement, config: EnhanceConfig): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = srcCanvas.width;
  out.height = srcCanvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(srcCanvas, 0, 0);

  const w = out.width;
  const h = out.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const useShadow =
    (config.filter === 'magic' || config.filter === 'sharp' || config.shadowRemoval > 0) &&
    config.filter !== 'original';
  const shadowMix =
    config.filter === 'magic'
      ? clamp(config.shadowRemoval / 100, 0.35, 1)
      : config.filter === 'bw'
      ? 0.9
      : clamp(config.shadowRemoval / 100, 0, 1);

  const bgMap = useShadow && shadowMix > 0.05 && config.filter !== 'bw' ? estimateBackground(srcCanvas) : null;

  const brightOffset = config.brightness * 1.4;
  const contrastFactor =
    config.filter === 'magic'
      ? Math.pow((100 + config.contrast + 22) / 100, 1.8)
      : config.filter === 'sharp'
      ? Math.pow((100 + config.contrast + 14) / 100, 1.6)
      : Math.pow((100 + config.contrast) / 100, 1.6);

  if (config.filter === 'bw') {
    applyAdaptiveThreshold(data, w, h, clamp(0.16 - config.brightness * 0.0008, 0.06, 0.28));
  } else {
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];

      if (bgMap) {
        const bg = Math.max(bgMap[i], 35);
        const norm = 248 / bg;
        const mix = shadowMix;
        r = r * (1 - mix) + Math.min(255, r * norm) * mix;
        g = g * (1 - mix) + Math.min(255, g * norm) * mix;
        b = b * (1 - mix) + Math.min(255, b * norm) * mix;
      }

      if (config.filter === 'magic') {
        // Clean paper whites gently while keeping ink deep and readable
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        if (lum > 205) {
          const boost = (lum - 205) / 50;
          r = r + (255 - r) * boost * 0.72;
          g = g + (255 - g) * boost * 0.72;
          b = b + (255 - b) * boost * 0.72;
        }
      }

      if (config.filter === 'grayscale') {
        const lum = r * 0.299 + g * 0.587 + b * 0.114;
        r = g = b = lum;
      }

      r = (r - 128) * contrastFactor + 128 + brightOffset;
      g = (g - 128) * contrastFactor + 128 + brightOffset;
      b = (b - 128) * contrastFactor + 128 + brightOffset;

      data[idx] = clamp(r, 0, 255);
      data[idx + 1] = clamp(g, 0, 255);
      data[idx + 2] = clamp(b, 0, 255);
      data[idx + 3] = 255;
    }

    const sharpAmt =
      config.filter === 'sharp'
        ? Math.max(0.55, config.sharpness / 100)
        : config.sharpness / 100;
    if (sharpAmt > 0.05) {
      applyUnsharpMask(data, w, h, sharpAmt);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Full pipeline: load original -> perspective warp -> rotate -> book dewarp -> enhance.
 */
export async function processPageImage(
  originalDataUrl: string,
  corners: QuadCorners,
  enhance: EnhanceConfig,
  maxOutputDim = 2000
): Promise<{ processedDataUrl: string; thumbnailDataUrl: string; width: number; height: number }> {
  const img = await loadImage(originalDataUrl);
  let canvas = warpPerspectiveToCanvas(img, corners, maxOutputDim);
  if (enhance.rotation !== 0) {
    canvas = rotateCanvas(canvas, enhance.rotation);
  }
  if (Math.abs(enhance.curveDewarp) >= 1) {
    canvas = dewarpBookCurve(canvas, enhance.curveDewarp);
  }
  canvas = applyEnhancement(canvas, enhance);

  const processedDataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const thumbnailDataUrl = makeThumbnailFromCanvas(canvas, 340);
  return {
    processedDataUrl,
    thumbnailDataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Splits a 2-page open book spread into Left and Right JPEG data URLs.
 */
export async function splitSpreadDataUrl(
  srcDataUrl: string,
  splitRatio = 0.5,
  trimMargin = 0.01
): Promise<[string, string]> {
  const img = await loadImage(srcDataUrl);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const splitX = Math.round(w * clamp(splitRatio, 0.25, 0.75));
  const trimPx = Math.round(w * clamp(trimMargin, 0, 0.04));

  const leftCanvas = document.createElement('canvas');
  leftCanvas.width = Math.max(64, splitX - trimPx);
  leftCanvas.height = h;
  leftCanvas.getContext('2d')!.drawImage(
    img, 0, 0, leftCanvas.width, h,
    0, 0, leftCanvas.width, h
  );

  const rightStart = Math.min(w - 64, splitX + trimPx);
  const rightCanvas = document.createElement('canvas');
  rightCanvas.width = Math.max(64, w - rightStart);
  rightCanvas.height = h;
  rightCanvas.getContext('2d')!.drawImage(
    img, rightStart, 0, rightCanvas.width, h,
    0, 0, rightCanvas.width, h
  );

  return [
    leftCanvas.toDataURL('image/jpeg', 0.92),
    rightCanvas.toDataURL('image/jpeg', 0.92),
  ];
}

export function makeThumbnailFromCanvas(canvas: HTMLCanvasElement, maxWidth = 340): string {
  const scale = Math.min(1, maxWidth / Math.max(1, canvas.width));
  const tw = Math.max(24, Math.round(canvas.width * scale));
  const th = Math.max(24, Math.round(canvas.height * scale));
  const tc = document.createElement('canvas');
  tc.width = tw;
  tc.height = th;
  tc.getContext('2d')!.drawImage(canvas, 0, 0, tw, th);
  return tc.toDataURL('image/jpeg', 0.76);
}

export async function makeThumbnail(dataUrl: string, maxWidth = 340): Promise<string> {
  const img = await loadImage(dataUrl);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return makeThumbnailFromCanvas(c, maxWidth);
}

/**
 * Generates an OCR-optimized high-contrast grayscale canvas (upscaled if small).
 */
export async function prepareImageForOcr(dataUrl: string, autoEnhance: boolean): Promise<string> {
  const img = await loadImage(dataUrl);
  const w0 = img.naturalWidth;
  const h0 = img.naturalHeight;
  // Upscale low-res scans for noticeably sharper Tesseract accuracy
  const targetScale = w0 < 1200 ? Math.min(2.2, 1600 / Math.max(1, w0)) : 1;
  const w = Math.min(2600, Math.round(w0 * targetScale));
  const h = Math.min(3400, Math.round(h0 * targetScale));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);

  if (!autoEnhance) return c.toDataURL('image/png');

  const bg = estimateBackground(c, 0.05);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    const lum = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
    const norm = (lum * 250) / Math.max(bg[i], 40);
    // Gentle S-curve preserving anti-aliased glyph edges (better than hard binary for LSTM!)
    const stretched = clamp((norm - 128) * 1.48 + 132, 0, 255);
    data[idx] = stretched;
    data[idx + 1] = stretched;
    data[idx + 2] = stretched;
    data[idx + 3] = 255;
  }
  applyUnsharpMask(data, w, h, 0.4);
  ctx.putImageData(imgData, 0, 0);
  return c.toDataURL('image/png');
}

/**
 * Downscales an overly huge uploaded camera photo so IndexedDB stays fast & responsive.
 */
export async function normalizeUploadedFile(file: File | Blob, maxDim = 2200): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return {
      dataUrl: c.toDataURL('image/jpeg', 0.9),
      width: w,
      height: h,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
