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

function computeOtsu(hist: Uint32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let thresh = 128;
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
  return thresh;
}

function morphBinary(src: Uint8Array, w: number, h: number, dilate: boolean, minHits: number): Uint8Array {
  const dst = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let hits = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (src[row + x + dx]) hits++;
        }
      }
      if (dilate ? hits >= minHits : hits >= minHits) {
        dst[y * w + x] = 1;
      }
    }
  }
  return dst;
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function polygonArea(pts: Point[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) * 0.5;
}

function convexHull(points: Point[]): Point[] {
  if (points.length < 4) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Reduces a convex polygon to the best 4-corner quadrilateral by iteratively
 * dropping the vertex that causes the smallest area loss (robust to rounded edges & slight noise).
 */
function simplifyHullToQuad(hull: Point[]): Point[] | null {
  if (hull.length < 4) return null;
  let pts = [...hull];
  while (pts.length > 4) {
    let minLoss = Infinity;
    let dropIdx = 0;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length];
      const curr = pts[i];
      const next = pts[(i + 1) % pts.length];
      const loss = Math.abs(cross(prev, curr, next));
      if (loss < minLoss) {
        minLoss = loss;
        dropIdx = i;
      }
    }
    pts.splice(dropIdx, 1);
  }
  return pts;
}

function quadAngleCos(a: Point, b: Point, c: Point): number {
  const ux = a.x - b.x;
  const uy = a.y - b.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const denom = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (denom < 1e-6) return 1;
  return (ux * vx + uy * vy) / denom;
}

function validateAndScoreQuad(
  quad: QuadCorners,
  mag: Float32Array,
  w: number,
  h: number
): number {
  const area = polygonArea(quad);
  if (area < 0.14 || area > 0.96) return -1;

  const topW = dist(quad[0], quad[1]);
  const botW = dist(quad[3], quad[2]);
  const leftH = dist(quad[0], quad[3]);
  const rightH = dist(quad[1], quad[2]);
  if (Math.min(topW, botW, leftH, rightH) < 0.22) return -1;

  // Reject heavily pinched/non-rectangular shapes (corner angles must be ~45°..135°)
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4];
    const curr = quad[i];
    const next = quad[(i + 1) % 4];
    const c = Math.abs(quadAngleCos(prev, curr, next));
    if (c > 0.72) return -1;
  }

  // Ensure convexity (all cross products same sign)
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const cr = cross(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]);
    if (Math.abs(cr) < 1e-5) return -1;
    const s = cr > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return -1;
  }

  // Sample average Sobel edge strength along all 4 perimeter edges (rewards true page borders!)
  let edgeSum = 0;
  let samples = 0;
  const steps = 28;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = Math.round((a.x + (b.x - a.x) * t) * (w - 1));
      const py = Math.round((a.y + (b.y - a.y) * t) * (h - 1));
      let best = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = py + dy;
        if (yy < 1 || yy >= h - 1) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = px + dx;
          if (xx < 1 || xx >= w - 1) continue;
          const v = mag[yy * w + xx];
          if (v > best) best = v;
        }
      }
      edgeSum += best;
      samples++;
    }
  }
  const avgEdge = samples > 0 ? edgeSum / samples : 0;
  // Slightly prefer larger clean document areas when edge strength is comparable
  return avgEdge * (0.65 + 0.55 * Math.sqrt(area));
}

function intersectLines(
  p1: Point, p2: Point,
  p3: Point, p4: Point
): Point | null {
  const denom = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((p1.x - p3.x) * (p3.y - p4.y) - (p1.y - p3.y) * (p3.x - p4.x)) / denom;
  return { x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) };
}

/**
 * Fits 4 strong angled edge lines (top, bottom, left, right) on the Sobel gradient map
 * as a fallback/companion for low-contrast beige/light-table pages or colored book covers.
 */
function detectQuadByEdgeLines(mag: Float32Array, gx: Float32Array, gy: Float32Array, w: number, h: number): QuadCorners | null {
  const fitHorizontal = (isTop: boolean): [Point, Point] | null => {
    const yStart = isTop ? 3 : Math.round(h * 0.52);
    const yEnd = isTop ? Math.round(h * 0.48) : h - 3;
    const x0 = Math.round(w * 0.14);
    const x1 = Math.round(w * 0.86);
    let bestScore = 0;
    let bestY = isTop ? 4 : h - 4;
    let bestSlope = 0;
    for (let y = yStart; y < yEnd; y += 2) {
      for (let slopeIdx = -6; slopeIdx <= 6; slopeIdx++) {
        const slope = slopeIdx * 0.04; // ~±13.5°
        let score = 0;
        let cnt = 0;
        for (let x = x0; x <= x1; x += 3) {
          const yy = Math.round(y + slope * (x - w * 0.5));
          if (yy < 1 || yy >= h - 1) continue;
          const idx = yy * w + x;
          const g = Math.abs(gy[idx]);
          if (g > 18 && g > Math.abs(gx[idx]) * 1.15) {
            score += Math.min(mag[idx], 120);
          }
          cnt++;
        }
        const norm = cnt > 0 ? score / cnt : 0;
        if (norm > bestScore) {
          bestScore = norm;
          bestY = y;
          bestSlope = slope;
        }
      }
    }
    if (bestScore < 10) return null;
    const pA = { x: 0, y: (bestY + bestSlope * (0 - w * 0.5)) / h };
    const pB = { x: 1, y: (bestY + bestSlope * (w - w * 0.5)) / h };
    return [pA, pB];
  };

  const fitVertical = (isLeft: boolean): [Point, Point] | null => {
    const xStart = isLeft ? 3 : Math.round(w * 0.52);
    const xEnd = isLeft ? Math.round(w * 0.48) : w - 3;
    const y0 = Math.round(h * 0.14);
    const y1 = Math.round(h * 0.86);
    let bestScore = 0;
    let bestX = isLeft ? 4 : w - 4;
    let bestSlope = 0;
    for (let x = xStart; x < xEnd; x += 2) {
      for (let slopeIdx = -6; slopeIdx <= 6; slopeIdx++) {
        const slope = slopeIdx * 0.04;
        let score = 0;
        let cnt = 0;
        for (let y = y0; y <= y1; y += 3) {
          const xx = Math.round(x + slope * (y - h * 0.5));
          if (xx < 1 || xx >= w - 1) continue;
          const idx = y * w + xx;
          const g = Math.abs(gx[idx]);
          if (g > 18 && g > Math.abs(gy[idx]) * 1.15) {
            score += Math.min(mag[idx], 120);
          }
          cnt++;
        }
        const norm = cnt > 0 ? score / cnt : 0;
        if (norm > bestScore) {
          bestScore = norm;
          bestX = x;
          bestSlope = slope;
        }
      }
    }
    if (bestScore < 10) return null;
    const pA = { x: (bestX + bestSlope * (0 - h * 0.5)) / w, y: 0 };
    const pB = { x: (bestX + bestSlope * (h - h * 0.5)) / w, y: 1 };
    return [pA, pB];
  };

  const top = fitHorizontal(true);
  const bot = fitHorizontal(false);
  const left = fitVertical(true);
  const right = fitVertical(false);
  if (!top || !bot || !left || !right) return null;

  const tl = intersectLines(top[0], top[1], left[0], left[1]);
  const tr = intersectLines(top[0], top[1], right[0], right[1]);
  const br = intersectLines(bot[0], bot[1], right[0], right[1]);
  const bl = intersectLines(bot[0], bot[1], left[0], left[1]);
  if (!tl || !tr || !br || !bl) return null;

  return orderCorners([tl, tr, br, bl]).map((p) => ({
    x: clamp(p.x, 0.005, 0.995),
    y: clamp(p.y, 0.005, 0.995),
  })) as QuadCorners;
}

/**
 * vFlat-style hybrid automatic document corner detector.
 * Combines:
 *  1) Color-aware paper-likelihood segmentation + largest connected component + convex-hull quad fitting
 *  2) Sobel gradient 4-side angled edge-line fitting (handles low-contrast desks & colored covers)
 * Picks the highest edge-aligned valid quadrilateral.
 */
export async function detectDocumentCorners(
  src: string | HTMLImageElement | HTMLCanvasElement
): Promise<QuadCorners> {
  const defaultQuad: QuadCorners = [
    { x: 0.03, y: 0.03 },
    { x: 0.97, y: 0.03 },
    { x: 0.97, y: 0.97 },
    { x: 0.03, y: 0.97 },
  ];
  const img = typeof src === 'string' ? await loadImage(src) : src;
  const srcW = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const srcH = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  if (!srcW || !srcH) return defaultQuad;

  const maxDim = 280;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(48, Math.round(srcW * scale));
  const h = Math.max(48, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return defaultQuad;

  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const total = w * h;

  // Grayscale + paper-likelihood (bright & low-saturation pixels beat warm desks/wood/shadows)
  const grayRaw = new Float32Array(total);
  const paperScore = new Uint8Array(total);
  const hist = new Uint32Array(256);
  for (let i = 0; i < total; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const lum = r * 0.299 + g * 0.587 + b * 0.114;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    grayRaw[i] = lum;
    const score = clamp(Math.round(lum - chroma * 0.55), 0, 255);
    paperScore[i] = score;
    hist[score]++;
  }

  // Smooth grayscale (3x3 box pass) to suppress text lines before Sobel edges
  const gray = new Float32Array(total);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) s += grayRaw[row + x + dx];
      }
      gray[y * w + x] = s / 9;
    }
  }

  // Sobel gradients & magnitude
  const gx = new Float32Array(total);
  const gy = new Float32Array(total);
  const mag = new Float32Array(total);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx =
        -gray[i - w - 1] + gray[i - w + 1] -
        2 * gray[i - 1] + 2 * gray[i + 1] -
        gray[i + w - 1] + gray[i + w + 1];
      const dy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      gx[i] = dx;
      gy[i] = dy;
      mag[i] = Math.hypot(dx, dy);
    }
  }

  const candidates: { quad: QuadCorners; score: number }[] = [];

  // ----- Strategy 1: Connected-component paper contour + convex-hull quad fitting -----
  const thresh = computeOtsu(hist, total);
  const rawMask = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (paperScore[i] >= thresh) rawMask[i] = 1;
  }
  // Morph close (fill dark ink holes) then open (drop thin glare speckles)
  let mask = morphBinary(rawMask, w, h, true, 3);
  mask = morphBinary(mask, w, h, false, 6);
  mask = morphBinary(mask, w, h, false, 6);
  mask = morphBinary(mask, w, h, true, 3);

  // Check if border is already mostly bright paper (already-cropped document)
  let borderBright = 0;
  let borderCount = 0;
  for (let x = 2; x < w - 2; x++) {
    borderCount += 2;
    if (mask[2 * w + x]) borderBright++;
    if (mask[(h - 3) * w + x]) borderBright++;
  }
  for (let y = 2; y < h - 2; y++) {
    borderCount += 2;
    if (mask[y * w + 2]) borderBright++;
    if (mask[y * w + w - 3]) borderBright++;
  }
  if (borderBright / Math.max(1, borderCount) > 0.78) {
    return [
      { x: 0.015, y: 0.015 },
      { x: 0.985, y: 0.015 },
      { x: 0.985, y: 0.985 },
      { x: 0.015, y: 0.985 },
    ];
  }

  // BFS to find the single LARGEST bright connected component
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let bestLabelPts: Point[] = [];
  let bestAreaPx = 0;

  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const start = y * w + x;
      if (!mask[start] || visited[start]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      visited[start] = 1;
      const boundary: Point[] = [];

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        const isEdge =
          cx <= 1 || cx >= w - 2 || cy <= 1 || cy >= h - 2 ||
          !mask[cur - 1] || !mask[cur + 1] || !mask[cur - w] || !mask[cur + w];
        if (isEdge) {
          boundary.push({ x: cx / w, y: cy / h });
        }
        const nbs = [cur - 1, cur + 1, cur - w, cur + w];
        for (let k = 0; k < 4; k++) {
          const nb = nbs[k];
          if (nb >= 0 && nb < total && mask[nb] && !visited[nb]) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }

      if (tail > bestAreaPx) {
        bestAreaPx = tail;
        bestLabelPts = boundary;
      }
    }
  }

  if (bestAreaPx >= total * 0.12 && bestLabelPts.length >= 16) {
    const hull = convexHull(bestLabelPts);
    const quadPts = simplifyHullToQuad(hull);
    if (quadPts) {
      const ordered = orderCorners(quadPts).map((p) => ({
        x: clamp(p.x, 0.005, 0.995),
        y: clamp(p.y, 0.005, 0.995),
      })) as QuadCorners;
      const s = validateAndScoreQuad(ordered, mag, w, h);
      if (s > 0) candidates.push({ quad: ordered, score: s * 1.1 });
    }
  }

  // ----- Strategy 2: Sobel angled 4-side edge line fitting -----
  const lineQuad = detectQuadByEdgeLines(mag, gx, gy, w, h);
  if (lineQuad) {
    const s = validateAndScoreQuad(lineQuad, mag, w, h);
    if (s > 0) candidates.push({ quad: lineQuad, score: s });
  }

  // ----- Strategy 3: Border-color distance (finds cream/yellow/colored pages vs desk) -----
  let brSum = 0, bgSum = 0, bbSum = 0, bCnt = 0;
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y < band || y >= h - band || x < band || x >= w - band) {
        const idx = (y * w + x) * 4;
        brSum += data[idx];
        bgSum += data[idx + 1];
        bbSum += data[idx + 2];
        bCnt++;
      }
    }
  }
  if (bCnt > 0) {
    const avgR = brSum / bCnt;
    const avgG = bgSum / bCnt;
    const avgB = bbSum / bCnt;
    const distHist = new Uint32Array(256);
    const distMap = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const idx = i * 4;
      const d = Math.hypot(data[idx] - avgR, data[idx + 1] - avgG, data[idx + 2] - avgB);
      const q = clamp(Math.round(d * 0.65), 0, 255);
      distMap[i] = q;
      distHist[q]++;
    }
    const dThresh = Math.max(22, computeOtsu(distHist, total));
    let cMask: Uint8Array = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (distMap[i] >= dThresh) cMask[i] = 1;
    }
    cMask = morphBinary(cMask, w, h, true, 3);
    cMask = morphBinary(cMask, w, h, false, 6);
    cMask = morphBinary(cMask, w, h, true, 3);

    const cVisited = new Uint8Array(total);
    let cBestPts: Point[] = [];
    let cBestArea = 0;
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const start = y * w + x;
        if (!cMask[start] || cVisited[start]) continue;
        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        cVisited[start] = 1;
        const boundary: Point[] = [];
        while (head < tail) {
          const cur = queue[head++];
          const cx = cur % w;
          const cy = (cur - cx) / w;
          const isEdge =
            cx <= 1 || cx >= w - 2 || cy <= 1 || cy >= h - 2 ||
            !cMask[cur - 1] || !cMask[cur + 1] || !cMask[cur - w] || !cMask[cur + w];
          if (isEdge) boundary.push({ x: cx / w, y: cy / h });
          const nbs = [cur - 1, cur + 1, cur - w, cur + w];
          for (let k = 0; k < 4; k++) {
            const nb = nbs[k];
            if (nb >= 0 && nb < total && cMask[nb] && !cVisited[nb]) {
              cVisited[nb] = 1;
              queue[tail++] = nb;
            }
          }
        }
        if (tail > cBestArea) {
          cBestArea = tail;
          cBestPts = boundary;
        }
      }
    }
    if (cBestArea >= total * 0.14 && cBestPts.length >= 16) {
      const hull = convexHull(cBestPts);
      const quadPts = simplifyHullToQuad(hull);
      if (quadPts) {
        const ordered = orderCorners(quadPts).map((p) => ({
          x: clamp(p.x, 0.005, 0.995),
          y: clamp(p.y, 0.005, 0.995),
        })) as QuadCorners;
        const s = validateAndScoreQuad(ordered, mag, w, h);
        if (s > 0) candidates.push({ quad: ordered, score: s * 1.15 });
      }
    }
  }

  if (candidates.length === 0) return defaultQuad;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].quad;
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
 * Per-channel RGB background illumination map (morphological max-dilation + separable blur).
 * Removes warm yellow lamp casts, blue shadows, and book-spine shading while preserving true colors.
 */
function estimateBackgroundRgb(
  canvas: HTMLCanvasElement,
  radiusRatio = 0.055
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  const w = canvas.width;
  const h = canvas.height;
  const ds = Math.max(1, Math.round(Math.max(w, h) / 140));
  const sw = Math.max(8, Math.round(w / ds));
  const sh = Math.max(8, Math.round(h / ds));

  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(canvas, 0, 0, sw, sh);
  const sdata = sctx.getImageData(0, 0, sw, sh).data;

  const chR = new Float32Array(sw * sh);
  const chG = new Float32Array(sw * sh);
  const chB = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    chR[i] = sdata[i * 4];
    chG[i] = sdata[i * 4 + 1];
    chB[i] = sdata[i * 4 + 2];
  }

  const dRad = clamp(Math.round(Math.min(sw, sh) * 0.032), 1, 5);
  const bRad = clamp(Math.round(Math.max(sw, sh) * radiusRatio), 2, 14);

  const smoothChannel = (src: Float32Array): Float32Array => {
    // Max-filter dilation so dark ink strokes don't pull down the paper color estimate
    const dil = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      const y0 = Math.max(0, y - dRad);
      const y1 = Math.min(sh - 1, y + dRad);
      for (let x = 0; x < sw; x++) {
        let mx = 0;
        const x0 = Math.max(0, x - dRad);
        const x1 = Math.min(sw - 1, x + dRad);
        for (let yy = y0; yy <= y1; yy++) {
          const row = yy * sw;
          for (let xx = x0; xx <= x1; xx++) {
            const val = src[row + xx];
            if (val > mx) mx = val;
          }
        }
        dil[y * sw + x] = mx;
      }
    }
    const temp = new Float32Array(sw * sh);
    const blur = new Float32Array(sw * sh);
    for (let y = 0; y < sh; y++) {
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        let sum = 0;
        const x0 = Math.max(0, x - bRad);
        const x1 = Math.min(sw - 1, x + bRad);
        for (let xx = x0; xx <= x1; xx++) sum += dil[row + xx];
        temp[row + x] = sum / (x1 - x0 + 1);
      }
    }
    for (let y = 0; y < sh; y++) {
      const y0 = Math.max(0, y - bRad);
      const y1 = Math.min(sh - 1, y + bRad);
      for (let x = 0; x < sw; x++) {
        let sum = 0;
        for (let yy = y0; yy <= y1; yy++) sum += temp[yy * sw + x];
        blur[y * sw + x] = sum / (y1 - y0 + 1);
      }
    }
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
        full[y * w + x] =
          blur[y0 * sw + x0] * (1 - fx) * (1 - fy) +
          blur[y0 * sw + x1] * fx * (1 - fy) +
          blur[y1 * sw + x0] * (1 - fx) * fy +
          blur[y1 * sw + x1] * fx * fy;
      }
    }
    return full;
  };

  return {
    r: smoothChannel(chR),
    g: smoothChannel(chG),
    b: smoothChannel(chB),
  };
}

/**
 * Applies the full vFlat-style enhancement pipeline onto a canvas.
 * Magic mode delivers crisp flatbed-white paper (#FFFFFF), rich black text,
 * and preserved colored stamps/highlights.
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
      ? clamp(config.shadowRemoval / 100, 0.72, 1)
      : config.filter === 'bw'
      ? 0.95
      : clamp(config.shadowRemoval / 100, 0, 1);

  const bgRgb =
    useShadow && shadowMix > 0.05 && config.filter !== 'bw'
      ? estimateBackgroundRgb(srcCanvas)
      : null;

  const brightOffset = config.brightness * 1.4;
  const contrastFactor =
    config.filter === 'magic'
      ? Math.pow((100 + config.contrast + 18) / 100, 1.55)
      : config.filter === 'sharp'
      ? Math.pow((100 + config.contrast + 14) / 100, 1.55)
      : Math.pow((100 + config.contrast) / 100, 1.55);

  if (config.filter === 'bw') {
    // Normalize illumination first for cleaner pure B&W ink even across heavy shadows
    const bgL = estimateBackground(srcCanvas, 0.05);
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      const lum = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
      const v = clamp((lum * 252) / Math.max(bgL[i], 38), 0, 255);
      data[idx] = data[idx + 1] = data[idx + 2] = v;
    }
    applyAdaptiveThreshold(data, w, h, clamp(0.15 - config.brightness * 0.0008, 0.06, 0.26));
  } else {
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];

      if (bgRgb) {
        // Per-channel division removes warm yellow bulbs & cool shadows -> neutral white paper!
        const nr = Math.min(255, (r * 255) / Math.max(bgRgb.r[i], 38));
        const ng = Math.min(255, (g * 255) / Math.max(bgRgb.g[i], 38));
        const nb = Math.min(255, (b * 255) / Math.max(bgRgb.b[i], 38));
        r = r * (1 - shadowMix) + nr * shadowMix;
        g = g * (1 - shadowMix) + ng * shadowMix;
        b = b * (1 - shadowMix) + nb * shadowMix;
      }

      if (config.filter === 'magic') {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const chroma = maxC - minC;
        const lum = r * 0.299 + g * 0.587 + b * 0.114;

        // Scanner white-point snap: near-white low-chroma paper -> crisp #FFFFFF
        if (lum >= 224 && chroma < 38) {
          r = g = b = 255;
        } else if (lum > 188 && chroma < 42) {
          const t = (lum - 188) / (224 - 188);
          const lift = t * t;
          r = r + (255 - r) * lift;
          g = g + (255 - g) * lift;
          b = b + (255 - b) * lift;
        } else {
          // Deepen ink & keep colored stamps/highlights crisp (gamma ~1.35 on darks)
          const invR = clamp(r / 255, 0, 1);
          const invG = clamp(g / 255, 0, 1);
          const invB = clamp(b / 255, 0, 1);
          r = Math.pow(invR, 1.32) * 255;
          g = Math.pow(invG, 1.32) * 255;
          b = Math.pow(invB, 1.32) * 255;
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
        : config.filter === 'magic'
        ? Math.max(0.32, config.sharpness / 100)
        : config.sharpness / 100;
    if (sharpAmt > 0.05) {
      applyUnsharpMask(data, w, h, sharpAmt);
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/**
 * Automatically shaves off thin leftover dark desk/table slivers along the outer 4% border
 * after perspective warp & illumination enhancement (mimics vFlat clean edge-to-edge paper).
 */
function trimOuterBorderSliver(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 120 || h < 120) return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = ctx.getImageData(0, 0, w, h).data;
  const maxTrimX = Math.max(2, Math.round(w * 0.04));
  const maxTrimY = Math.max(2, Math.round(h * 0.04));

  const isDarkRow = (y: number): boolean => {
    let dark = 0;
    let total = 0;
    for (let x = maxTrimX; x < w - maxTrimX; x += 4) {
      const i = (y * w + x) * 4;
      const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (lum < 95) dark++;
      total++;
    }
    return total > 0 && dark / total > 0.65;
  };

  const isDarkCol = (x: number): boolean => {
    let dark = 0;
    let total = 0;
    for (let y = maxTrimY; y < h - maxTrimY; y += 4) {
      const i = (y * w + x) * 4;
      const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (lum < 95) dark++;
      total++;
    }
    return total > 0 && dark / total > 0.65;
  };

  let top = 0;
  let bottom = 0;
  let left = 0;
  let right = 0;
  while (top < maxTrimY && isDarkRow(top)) top++;
  while (bottom < maxTrimY && isDarkRow(h - 1 - bottom)) bottom++;
  while (left < maxTrimX && isDarkCol(left)) left++;
  while (right < maxTrimX && isDarkCol(w - 1 - right)) right++;

  if (top === 0 && bottom === 0 && left === 0 && right === 0) return canvas;
  // Shave 2px extra safety buffer to avoid half-pixel gray fringe
  if (top > 0) top = Math.min(maxTrimY, top + 2);
  if (bottom > 0) bottom = Math.min(maxTrimY, bottom + 2);
  if (left > 0) left = Math.min(maxTrimX, left + 2);
  if (right > 0) right = Math.min(maxTrimX, right + 2);

  const nw = w - left - right;
  const nh = h - top - bottom;
  if (nw < 64 || nh < 64) return canvas;

  const trimmed = document.createElement('canvas');
  trimmed.width = nw;
  trimmed.height = nh;
  trimmed.getContext('2d')!.drawImage(canvas, left, top, nw, nh, 0, 0, nw, nh);
  return trimmed;
}

/**
 * Full pipeline: load original -> perspective warp -> rotate -> book dewarp -> enhance -> sliver trim.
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
  if (enhance.filter !== 'original') {
    canvas = trimOuterBorderSliver(canvas);
  }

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
  const w0 = img.naturalWidth || 1200;
  const h0 = img.naturalHeight || 1600;
  // Upscale low-res scans, cap huge phone photos so Android WebView batch OCR stays fast & low-RAM
  const maxW = 1900;
  const maxH = 2500;
  const targetScale =
    w0 < 1100
      ? Math.min(2.0, 1500 / Math.max(1, w0))
      : Math.min(1, maxW / w0, maxH / h0);
  const w = Math.max(64, Math.min(maxW, Math.round(w0 * targetScale)));
  const h = Math.max(64, Math.min(maxH, Math.round(h0 * targetScale)));

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);

  if (!autoEnhance) return c.toDataURL('image/jpeg', 0.93);

  const bg = estimateBackground(c, 0.05);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    const lum = data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
    const norm = (lum * 252) / Math.max(bg[i], 38);
    // Clean white paper + deep ink while keeping anti-aliased Cyrillic diacritics crisp
    const stretched = clamp((norm - 128) * 1.5 + 134, 0, 255);
    data[idx] = stretched;
    data[idx + 1] = stretched;
    data[idx + 2] = stretched;
    data[idx + 3] = 255;
  }
  applyUnsharpMask(data, w, h, 0.42);
  ctx.putImageData(imgData, 0, 0);
  return c.toDataURL('image/jpeg', 0.93);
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
