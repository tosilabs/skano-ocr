import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import type { AppSettings, OcrEngineType, OcrProgress, OcrWord } from '../types';
import { prepareImageForOcr } from './imageProcessing';
import { parseUnlimitedOcrOutput } from './unlimitedOcrParser';

let cachedWorker: Worker | null = null;
let cachedWorkerKey: string | null = null;

export interface OcrResult {
  text: string;
  confidence: number;
  words: OcrWord[];
  engine: OcrEngineType;
  lang: string;
}

/**
 * Rejoins hyphenated words broken across line endings (e.g., "shqi-\nptare" -> "shqiptare").
 */
export function rejoinHyphenatedWords(text: string): string {
  return text.replace(/(\p{L})[-‐‑]\s*\r?\n\s*(\p{L})/gu, '$1$2');
}

/**
 * Normalizes spacing, punctuation gaps, and common OCR artifacts while preserving paragraphs.
 */
export function normalizeSpacesAndPunctuation(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ +\n/g, '\n')
    .replace(/\n +/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ ([,.;:!?)])/g, '$1')
    .replace(/([(]) /g, '$1')
    .replace(/(\(\.)\s+([A-Z0-9]{2,6}\))/g, '$1$2')
    .trim();
}

/**
 * Joins soft OCR line breaks inside paragraphs while preserving intentional paragraph gaps.
 * Also heals mid-sentence double-newline splits (common in Tesseract on justified book pages).
 */
export function reflowParagraphs(text: string): string {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.replace(/\n+/g, ' ').replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  const merged: string[] = [];
  for (const block of blocks) {
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const prevEndsOpen = !/[.!?:;»"”)\]]$/.test(prev);
      const nextStartsLower = /^\p{Ll}/u.test(block);
      if (prevEndsOpen && nextStartsLower && prev.length > 24) {
        merged[merged.length - 1] = `${prev} ${block}`;
        continue;
      }
    }
    merged.push(block);
  }
  return merged.join('\n\n');
}

/**
 * Smart cleanup tailored for Macedonian Cyrillic (ѓ, ќ, љ, њ, џ, ѕ), Albanian (ë, ç), and clean prose.
 * Skips Latin-only character substitutions when Cyrillic script is present.
 */
export function cleanOcrText(
  raw: string,
  options: { cleanHyphens?: boolean; normalizeAlbanian?: boolean; lang?: string }
): string {
  let out = raw.replace(/\u0000/g, '').trim();
  if (options.cleanHyphens) {
    out = rejoinHyphenatedWords(out);
  }
  if (options.normalizeAlbanian) {
    const langStr = (options.lang || '').toLowerCase();
    const isCyrillic =
      /\b(mkd|srp|bul|rus|ukr)\b/.test(langStr) || /\p{Script=Cyrillic}/u.test(out);

    out = out
      .replace(/[“”„‟]/g, '"')
      .replace(/[‘’`]/g, "'");

    if (!isCyrillic) {
      out = out
        .replace(/[|¦](?=\p{L})/gu, 'I')
        .replace(/(\s)l(?=\s|$)/g, '$1I');
    }

    out = normalizeSpacesAndPunctuation(out);
  }
  return out;
}

async function getTesseractWorker(
  lang: string,
  useBestTessdata: boolean,
  onProgress: (p: OcrProgress) => void,
  pageId: string
): Promise<Worker> {
  const key = `${lang}:${useBestTessdata ? 'best' : 'fast'}`;
  if (cachedWorker && cachedWorkerKey === key) {
    return cachedWorker;
  }
  if (cachedWorker) {
    try {
      await cachedWorker.terminate();
    } catch {
      // ignore termination failure
    }
    cachedWorker = null;
    cachedWorkerKey = null;
  }

  onProgress({ pageId, status: 'init', progress: 5 });

  const CORE_SIMD_LSTM =
    'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js';
  const CORE_LSTM =
    'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js';

  const tryCreate = async (best: boolean, corePath: string): Promise<Worker> => {
    const w = await createWorker(lang, OEM.LSTM_ONLY, {
      corePath,
      ...(best
        ? { langPath: 'https://tessdata.projectnaptha.com/4.0.0_best' }
        : {}),
      logger: (m) => {
        if (m.status === 'loading language traineddata') {
          onProgress({
            pageId,
            status: 'loading_lang',
            progress: 10 + Math.round((m.progress || 0) * 35),
          });
        } else if (m.status === 'recognizing text') {
          onProgress({
            pageId,
            status: 'recognizing',
            progress: 45 + Math.round((m.progress || 0) * 53),
          });
        }
      },
    });
    await w.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    return w;
  };

  let worker: Worker;
  try {
    worker = await tryCreate(useBestTessdata, CORE_SIMD_LSTM);
  } catch (err) {
    console.warn('Tesseract simd/best failed, retrying fallback core/model:', err);
    try {
      worker = await tryCreate(useBestTessdata, CORE_LSTM);
    } catch (err2) {
      if (useBestTessdata) {
        console.warn('tessdata_best failed, falling back to standard model:', err2);
        worker = await tryCreate(false, CORE_LSTM);
      } else {
        throw err2;
      }
    }
  }

  cachedWorker = worker;
  cachedWorkerKey = key;
  return worker;
}

export async function terminateOcrWorker(): Promise<void> {
  if (cachedWorker) {
    try {
      await cachedWorker.terminate();
    } catch {
      // ignore
    }
    cachedWorker = null;
    cachedWorkerKey = null;
  }
}

function measureImageDims(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1, height: img.naturalHeight || 1 });
    img.onerror = () => resolve({ width: 1, height: 1 });
    img.src = src;
  });
}

async function runTesseractOcr(
  imageDataUrl: string,
  lang: string,
  settings: AppSettings,
  pageId: string,
  onProgress: (p: OcrProgress) => void
): Promise<OcrResult> {
  const preparedUrl = await prepareImageForOcr(imageDataUrl, settings.autoEnhanceForOcr);
  let data;
  try {
    const worker = await getTesseractWorker(lang, settings.useBestTessdata, onProgress, pageId);
    const res = await worker.recognize(
      preparedUrl,
      {},
      { text: true, blocks: true }
    );
    data = res.data;
  } catch (err) {
    // Reset poisoned worker so subsequent pages in batch OCR can still succeed
    await terminateOcrWorker();
    throw err;
  }

  // Measure scale ratio between prepared image and displayed processed image
  const [prepDims, dispDims] = await Promise.all([
    measureImageDims(preparedUrl),
    measureImageDims(imageDataUrl),
  ]);
  const sx = dispDims.width / Math.max(1, prepDims.width);
  const sy = dispDims.height / Math.max(1, prepDims.height);

  const words: OcrWord[] = [];
  if (data.blocks) {
    for (const block of data.blocks) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          for (const w of line.words) {
            if (!w.text.trim()) continue;
            words.push({
              text: w.text,
              confidence: Math.round(w.confidence),
              bbox: {
                x0: Math.round(w.bbox.x0 * sx),
                y0: Math.round(w.bbox.y0 * sy),
                x1: Math.round(w.bbox.x1 * sx),
                y1: Math.round(w.bbox.y1 * sy),
              },
            });
          }
        }
      }
    }
  }

  const cleaned = cleanOcrText(data.text || '', {
    cleanHyphens: settings.cleanHyphens,
    normalizeAlbanian: settings.normalizeAlbanian,
    lang,
  });

  onProgress({ pageId, status: 'done', progress: 100 });
  return {
    text: cleaned,
    confidence: Math.round(data.confidence || 0),
    words,
    engine: 'tesseract',
    lang,
  };
}

function dataUrlToBase64(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error('Invalid image data URL');
  return { mimeType: match[1], base64: match[2] };
}

function buildAiPrompt(lang: string): string {
  return `You are an expert high-precision OCR transcription engine (similar to vFlat Pro).
Transcribe ALL visible text from this scanned document image accurately.
Rules:
1. Preserve exact diacritics and special characters — especially Albanian "ë", "Ë", "ç", "Ç", Macedonian/Cyrillic, German umlauts, etc. Expected language(s): ${lang}.
2. Preserve paragraph breaks, headings, lists, and reading order naturally.
3. Rejoin words broken with a hyphen across line endings when clearly part of one word.
4. Do NOT summarize, translate, comment, or wrap the output in markdown code fences.
5. Output ONLY the transcribed document text.`;
}

async function runGeminiOcr(
  imageDataUrl: string,
  lang: string,
  settings: AppSettings,
  pageId: string,
  onProgress: (p: OcrProgress) => void
): Promise<OcrResult> {
  if (!settings.geminiApiKey.trim()) {
    throw new Error('MISSING_GEMINI_KEY');
  }
  onProgress({ pageId, status: 'ai_sending', progress: 25 });
  const { mimeType, base64 } = dataUrlToBase64(imageDataUrl);
  const model = settings.geminiModel.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: buildAiPrompt(lang) },
            { inline_data: { mime_type: mimeType, data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.05,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini API (${res.status}): ${errText.slice(0, 180)}`);
  }
  onProgress({ pageId, status: 'recognizing', progress: 85 });
  const json = await res.json();
  const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = cleanOcrText(raw, {
    cleanHyphens: settings.cleanHyphens,
    normalizeAlbanian: settings.normalizeAlbanian,
    lang,
  });

  onProgress({ pageId, status: 'done', progress: 100 });
  return {
    text: cleaned,
    confidence: cleaned.length > 0 ? 98 : 0,
    words: [],
    engine: 'gemini',
    lang,
  };
}

async function runOpenAiOcr(
  imageDataUrl: string,
  lang: string,
  settings: AppSettings,
  pageId: string,
  onProgress: (p: OcrProgress) => void
): Promise<OcrResult> {
  if (!settings.openaiApiKey.trim()) {
    throw new Error('MISSING_OPENAI_KEY');
  }
  onProgress({ pageId, status: 'ai_sending', progress: 25 });
  const baseUrl = (settings.openaiBaseUrl.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = settings.openaiModel.trim() || 'gpt-4o-mini';

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.openaiApiKey.trim()}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.05,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: buildAiPrompt(lang) },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI API (${res.status}): ${errText.slice(0, 180)}`);
  }
  onProgress({ pageId, status: 'recognizing', progress: 85 });
  const json = await res.json();
  const raw = json?.choices?.[0]?.message?.content || '';
  const cleaned = cleanOcrText(raw, {
    cleanHyphens: settings.cleanHyphens,
    normalizeAlbanian: settings.normalizeAlbanian,
    lang,
  });

  onProgress({ pageId, status: 'done', progress: 100 });
  return {
    text: cleaned,
    confidence: cleaned.length > 0 ? 97 : 0,
    words: [],
    engine: 'openai',
    lang,
  };
}

/**
 * Runs Baidu Unlimited-OCR 2 via its OpenAI-compatible SGLang / vLLM endpoint.
 * Supports BOTH single-page (dynamic gundam tiling) and multi-page cross-context parsing
 * in a single HTTP request ("<PAGE><image>" * N + "Multi page parsing.").
 */
export async function runUnlimitedOcrMulti(
  pages: { id: string; imageDataUrl: string; width: number; height: number }[],
  lang: string,
  settings: AppSettings,
  onProgress: (p: OcrProgress) => void,
  signal?: AbortSignal
): Promise<OcrResult[]> {
  const baseUrl = settings.unlimitedOcrUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('MISSING_UNLIMITED_URL');
  }
  const model = settings.unlimitedOcrModel.trim() || 'Unlimited-OCR-2';
  const prompt = '<PAGE><image>'.repeat(pages.length) + 'Multi page parsing.';
  const isMulti = pages.length > 1;
  const cropMode = isMulti ? false : settings.unlimitedOcrCropMode;
  const tokensPerPage = 8000;

  const content = [
    ...pages.map((p) => ({
      type: 'image_url',
      image_url: { url: p.imageDataUrl },
    })),
    { type: 'text', text: prompt },
  ];

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (settings.unlimitedOcrApiKey.trim()) {
    headers.Authorization = `Bearer ${settings.unlimitedOcrApiKey.trim()}`;
  }

  onProgress({
    pageId: pages[0].id,
    status: 'unlimited_sending',
    progress: 12,
    currentPageIndex: 0,
    totalPages: pages.length,
  });

  const payload = {
    model,
    messages: [{ role: 'user', content }],
    max_tokens: tokensPerPage * pages.length,
    temperature: 0,
    skip_special_tokens: false,
    images_config: { crop_mode: cropMode },
    custom_params: {
      ngram_size: 35,
      window_size: isMulti ? 1024 : 128,
      page_token_id: 128827,
      eos_token_id: 1,
      max_page_tokens: 20000,
    },
    stream: true,
  };

  const res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Unlimited-OCR 2 (${res.status}): ${errText.slice(0, 180)}`);
  }

  let raw = '';
  const contentType = res.headers.get('content-type') || '';

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let seenPages = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        try {
          const event = JSON.parse(data);
          const delta = event?.choices?.[0]?.delta?.content || '';
          if (delta) {
            raw += delta;
            const pageMarkers = (raw.match(/<PAGE>/gi) || []).length;
            seenPages = Math.min(pages.length, Math.max(seenPages, pageMarkers));
            const pct = Math.min(
              95,
              15 + Math.round((Math.max(1, seenPages) / pages.length) * 75)
            );
            onProgress({
              pageId: pages[Math.max(0, seenPages - 1)].id,
              status: 'recognizing',
              progress: pct,
              currentPageIndex: Math.max(0, seenPages - 1),
              totalPages: pages.length,
            });
          }
        } catch {
          // skip malformed SSE chunk
        }
      }
    }
  } else {
    const json = await res.json();
    raw = json?.choices?.[0]?.message?.content || '';
  }

  const parsedPages = parseUnlimitedOcrOutput(
    raw,
    pages.map((p) => ({ width: p.width, height: p.height }))
  );

  onProgress({
    pageId: pages[pages.length - 1].id,
    status: 'done',
    progress: 100,
    currentPageIndex: pages.length - 1,
    totalPages: pages.length,
  });

  return parsedPages.map((pp) => {
    const cleaned = cleanOcrText(pp.text, {
      cleanHyphens: settings.cleanHyphens,
      normalizeAlbanian: settings.normalizeAlbanian,
      lang,
    });
    return {
      text: cleaned,
      confidence: cleaned.length > 0 ? 98 : 0,
      words: pp.words,
      engine: 'unlimited-ocr' as const,
      lang,
    };
  });
}

function mapLangToGoogleHints(lang: string): string[] {
  const map: Record<string, string> = {
    mkd: 'mk',
    sqi: 'sq',
    eng: 'en',
    srp: 'sr',
    bul: 'bg',
    deu: 'de',
    ita: 'it',
    fra: 'fr',
    tur: 'tr',
    ell: 'el',
  };
  const hints = lang
    .split('+')
    .map((part) => map[part.trim().toLowerCase()])
    .filter((v): v is string => Boolean(v));
  return hints.length > 0 ? hints : ['mk'];
}

interface VisionVertex {
  x?: number;
  y?: number;
}

interface VisionWord {
  symbols?: { text?: string; property?: { detectedBreak?: { type?: string } } }[];
  boundingBox?: { vertices?: VisionVertex[] };
  confidence?: number;
}

interface VisionResponse {
  responses?: Array<{
    error?: { message?: string; code?: number };
    fullTextAnnotation?: {
      text?: string;
      pages?: Array<{
        confidence?: number;
        blocks?: Array<{
          paragraphs?: Array<{
            words?: VisionWord[];
          }>;
        }>;
      }>;
    };
  }>;
}

/**
 * Runs Google Cloud Vision DOCUMENT_TEXT_DETECTION (the same OCR backend vFlat uses).
 * Excels on Macedonian Cyrillic (mk) and Albanian (sq) with word-level bounding boxes.
 */
async function runGoogleCloudVisionOcr(
  imageDataUrl: string,
  lang: string,
  settings: AppSettings,
  pageId: string,
  onProgress: (p: OcrProgress) => void
): Promise<OcrResult> {
  const apiKey = settings.googleVisionApiKey.trim();
  if (!apiKey) {
    throw new Error('MISSING_GOOGLE_VISION_KEY');
  }
  onProgress({ pageId, status: 'google_sending', progress: 25 });
  const { base64 } = dataUrlToBase64(imageDataUrl);
  const languageHints = mapLangToGoogleHints(lang);
  const endpoint = `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: [
        {
          image: { content: base64 },
          features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
          imageContext: { languageHints },
        },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Vision API (${res.status}): ${errText.slice(0, 180)}`);
  }

  onProgress({ pageId, status: 'recognizing', progress: 82 });
  const json = (await res.json()) as VisionResponse;
  const first = json.responses?.[0];
  if (first?.error?.message) {
    throw new Error(`Google Vision: ${first.error.message}`);
  }

  const annotation = first?.fullTextAnnotation;
  const rawText = annotation?.text || '';
  const words: OcrWord[] = [];
  let confSum = 0;
  let confCount = 0;

  for (const page of annotation?.pages || []) {
    for (const block of page.blocks || []) {
      for (const para of block.paragraphs || []) {
        for (const w of para.words || []) {
          const text = (w.symbols || []).map((s) => s.text || '').join('').trim();
          if (!text) continue;
          const verts = w.boundingBox?.vertices || [];
          const xs = verts.map((v) => v.x ?? 0);
          const ys = verts.map((v) => v.y ?? 0);
          const conf = typeof w.confidence === 'number' ? Math.round(w.confidence * 100) : 95;
          confSum += conf;
          confCount += 1;
          words.push({
            text,
            confidence: conf,
            bbox: {
              x0: xs.length ? Math.min(...xs) : 0,
              y0: ys.length ? Math.min(...ys) : 0,
              x1: xs.length ? Math.max(...xs) : 0,
              y1: ys.length ? Math.max(...ys) : 0,
            },
          });
        }
      }
    }
  }

  const cleaned = cleanOcrText(rawText, {
    cleanHyphens: settings.cleanHyphens,
    normalizeAlbanian: settings.normalizeAlbanian,
    lang,
  });

  const confidence =
    confCount > 0 ? Math.round(confSum / confCount) : cleaned.length > 0 ? 96 : 0;

  onProgress({ pageId, status: 'done', progress: 100 });
  return {
    text: cleaned,
    confidence,
    words,
    engine: 'google-vision',
    lang,
  };
}

export async function runOcr(
  imageDataUrl: string,
  lang: string,
  engine: OcrEngineType,
  settings: AppSettings,
  pageId: string,
  onProgress: (p: OcrProgress) => void
): Promise<OcrResult> {
  if (engine === 'google-vision') {
    return runGoogleCloudVisionOcr(imageDataUrl, lang, settings, pageId, onProgress);
  }
  if (engine === 'unlimited-ocr') {
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.onerror = res; img.src = imageDataUrl; });
    const [result] = await runUnlimitedOcrMulti(
      [{ id: pageId, imageDataUrl, width: img.naturalWidth || 1000, height: img.naturalHeight || 1400 }],
      lang,
      settings,
      onProgress
    );
    return result;
  }
  if (engine === 'gemini') {
    return runGeminiOcr(imageDataUrl, lang, settings, pageId, onProgress);
  }
  if (engine === 'openai') {
    return runOpenAiOcr(imageDataUrl, lang, settings, pageId, onProgress);
  }
  return runTesseractOcr(imageDataUrl, lang, settings, pageId, onProgress);
}
