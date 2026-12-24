export type UiLanguage = 'sq' | 'en';

export type FilterMode = 'original' | 'magic' | 'bw' | 'grayscale' | 'sharp';

export type OcrEngineType = 'tesseract' | 'google-vision' | 'unlimited-ocr' | 'gemini' | 'openai';

export type ScanMode = 'single' | 'book';

export type ReaderTheme = 'light' | 'sepia' | 'green' | 'dark';

export type BookOrder = 'ltr' | 'rtl';

export type PdfQuality = 'low' | 'medium' | 'high';

export interface ScanFolder {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Point {
  x: number; // Normalized 0..1 relative to source image width
  y: number; // Normalized 0..1 relative to source image height
}

export type QuadCorners = [Point, Point, Point, Point]; // TL, TR, BR, BL

export interface EnhanceConfig {
  filter: FilterMode;
  brightness: number; // -100..100
  contrast: number; // -100..100
  shadowRemoval: number; // 0..100
  sharpness: number; // 0..100
  curveDewarp: number; // -60..60 (positive lifts curved book center)
  rotation: 0 | 90 | 180 | 270;
}

export interface OcrWord {
  text: string;
  confidence: number; // 0..100
  bbox: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface ScanPage {
  id: string;
  docId: string;
  order: number;
  originalDataUrl: string; // Raw captured/uploaded photo
  processedDataUrl: string; // Cropped, dewarped, filtered image
  thumbnailDataUrl: string; // Small fast preview
  width: number;
  height: number;
  corners: QuadCorners;
  enhance: EnhanceConfig;
  ocrText: string;
  ocrConfidence: number | null; // 0..100
  ocrWords: OcrWord[];
  ocrLang: string;
  ocrEngine: OcrEngineType | null;
  ocrUpdatedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ScanDocument {
  id: string;
  title: string;
  folderId?: string | null;
  pageCount: number;
  coverThumbnail: string;
  ocrCompletedCount: number;
  defaultLang: string;
  createdAt: number;
  updatedAt: number;
}

export interface AppSettings {
  uiLanguage: UiLanguage;
  ocrLanguage: string; // e.g., 'mkd', 'mkd+sqi', 'sqi', 'sqi+eng'
  ocrEngine: OcrEngineType;
  autoEnhanceForOcr: boolean;
  useBestTessdata: boolean; // Higher-accuracy tessdata_best LSTM models (great for Cyrillic)
  cleanHyphens: boolean;
  normalizeAlbanian: boolean;
  defaultFilter: FilterMode;
  editorFont: 'serif' | 'sans';
  // vFlat workflow options
  cameraFirstOnLaunch: boolean;
  autoScanEnabled: boolean;
  bookScanOrder: BookOrder;
  readerTheme: ReaderTheme;
  ttsRate: number;
  // Google Cloud Vision (same OCR backend vFlat uses)
  googleVisionApiKey: string;
  // Unlimited-OCR 2 (self-hosted SGLang / vLLM server)
  unlimitedOcrUrl: string;
  unlimitedOcrApiKey: string;
  unlimitedOcrModel: string;
  unlimitedOcrCropMode: boolean; // true = gundam (tiles), false = base
  // AI Vision (stored locally in browser only)
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
}

export interface OcrProgress {
  pageId: string;
  status: string;
  progress: number; // 0..100
  currentPageIndex?: number;
  totalPages?: number;
}

export interface OcrLanguageOption {
  code: string;
  labelSq: string;
  labelEn: string;
  short: string;
}

export const OCR_LANGUAGES: OcrLanguageOption[] = [
  { code: 'mkd', labelSq: 'Maqedonisht (cirilik)', labelEn: 'Macedonian (Cyrillic)', short: 'MK' },
  { code: 'mkd+sqi', labelSq: 'Maqedonisht + Shqip', labelEn: 'Macedonian + Albanian', short: 'MK+SQ' },
  { code: 'mkd+eng', labelSq: 'Maqedonisht + Anglisht', labelEn: 'Macedonian + English', short: 'MK+EN' },
  { code: 'sqi', labelSq: 'Shqip (ë, ç)', labelEn: 'Albanian (ë, ç)', short: 'SQ' },
  { code: 'sqi+eng', labelSq: 'Shqip + Anglisht', labelEn: 'Albanian + English', short: 'SQ+EN' },
  { code: 'eng', labelSq: 'Anglisht', labelEn: 'English', short: 'EN' },
  { code: 'srp', labelSq: 'Serbisht (cirilik)', labelEn: 'Serbian (Cyrillic)', short: 'SR' },
  { code: 'bul', labelSq: 'Bullgarisht (cirilik)', labelEn: 'Bulgarian (Cyrillic)', short: 'BG' },
  { code: 'deu', labelSq: 'Gjermanisht', labelEn: 'German', short: 'DE' },
  { code: 'ita', labelSq: 'Italisht', labelEn: 'Italian', short: 'IT' },
  { code: 'fra', labelSq: 'Frëngjisht', labelEn: 'French', short: 'FR' },
  { code: 'tur', labelSq: 'Turqisht', labelEn: 'Turkish', short: 'TR' },
  { code: 'ell', labelSq: 'Greqisht', labelEn: 'Greek', short: 'EL' },
];

export const DEFAULT_ENHANCE: EnhanceConfig = {
  filter: 'magic',
  brightness: 0,
  contrast: 12,
  shadowRemoval: 55,
  sharpness: 25,
  curveDewarp: 0,
  rotation: 0,
};

export const DEFAULT_CORNERS: QuadCorners = [
  { x: 0.03, y: 0.03 },
  { x: 0.97, y: 0.03 },
  { x: 0.97, y: 0.97 },
  { x: 0.03, y: 0.97 },
];

export const DEFAULT_SETTINGS: AppSettings = {
  uiLanguage: 'sq',
  ocrLanguage: 'mkd',
  ocrEngine: 'tesseract',
  autoEnhanceForOcr: true,
  useBestTessdata: true,
  cleanHyphens: true,
  normalizeAlbanian: true,
  defaultFilter: 'magic',
  editorFont: 'serif',
  cameraFirstOnLaunch: false,
  autoScanEnabled: false,
  bookScanOrder: 'ltr',
  readerTheme: 'light',
  ttsRate: 1.0,
  googleVisionApiKey: '',
  unlimitedOcrUrl: 'http://127.0.0.1:10000',
  unlimitedOcrApiKey: '',
  unlimitedOcrModel: 'Unlimited-OCR-2',
  unlimitedOcrCropMode: true,
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'gpt-4o-mini',
};
