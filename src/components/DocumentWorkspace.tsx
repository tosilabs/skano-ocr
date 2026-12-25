import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  CheckSquare,
  Copy,
  Crop,
  Download,
  LayoutGrid,
  Loader2,
  Pause,
  Play,
  Plus,
  Replace,
  ScanText,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  normalizeSpacesAndPunctuation,
  reflowParagraphs,
  rejoinHyphenatedWords,
} from '../engine/ocrEngine';
import type { TranslationDict } from '../i18n';
import {
  OCR_LANGUAGES,
  type AppSettings,
  type OcrEngineType,
  type OcrProgress,
  type ReaderTheme,
  type ScanDocument,
  type ScanPage,
} from '../types';
import { ExportModal } from './ExportModal';

interface DocumentWorkspaceProps {
  t: TranslationDict;
  doc: ScanDocument;
  pages: ScanPage[];
  activePageId: string | null;
  settings: AppSettings;
  ocrProgress: OcrProgress | null;
  ocrErrorIds?: string[];
  isBatchRunning: boolean;
  initialViewMode?: 'grid' | 'editor';
  onBack: () => void;
  onRenameDoc: (title: string) => void;
  onSelectPage: (pageId: string) => void;
  onReorderPage: (pageId: string, dir: -1 | 1) => void;
  onDeletePage: (pageId: string) => void;
  onDeletePages: (pageIds: string[]) => void;
  onAddFromCamera: () => void;
  onAddFiles: (files: File[]) => void;
  onEditPage: (page: ScanPage) => void;
  onUpdatePageText: (pageId: string, text: string) => void;
  onRunOcrPage: (page: ScanPage, lang: string, engine: OcrEngineType) => void;
  onRunOcrAll: (lang: string, engine: OcrEngineType, subsetIds?: string[]) => void;
  onStopBatch: () => void;
  onToast: (msg: string) => void;
}

export const DocumentWorkspace: React.FC<DocumentWorkspaceProps> = ({
  t,
  doc,
  pages,
  activePageId,
  settings,
  ocrProgress,
  ocrErrorIds = [],
  isBatchRunning,
  initialViewMode = 'grid',
  onBack,
  onRenameDoc,
  onSelectPage,
  onReorderPage,
  onDeletePage,
  onDeletePages,
  onAddFromCamera,
  onAddFiles,
  onEditPage,
  onUpdatePageText,
  onRunOcrPage,
  onRunOcrAll,
  onStopBatch,
  onToast,
}) => {
  const activeIndex = Math.max(0, pages.findIndex((p) => p.id === activePageId));
  const activePage = pages[activeIndex] || null;

  const [viewMode, setViewMode] = useState<'grid' | 'editor'>(initialViewMode);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [titleDraft, setTitleDraft] = useState(doc.title);
  const [ocrLang, setOcrLang] = useState(doc.defaultLang || settings.ocrLanguage);
  const [ocrEngine, setOcrEngine] = useState<OcrEngineType>(settings.ocrEngine);
  const [zoom, setZoom] = useState(1);
  const [showBoxes, setShowBoxes] = useState(false);
  const [textMode, setTextMode] = useState<'edit' | 'audit'>('edit');
  const [showFind, setShowFind] = useState(false);
  const [findStr, setFindStr] = useState('');
  const [replaceStr, setReplaceStr] = useState('');
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportSubsetIds, setExportSubsetIds] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(settings.readerTheme || 'light');
  const [ttsOpen, setTtsOpen] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsRate, setTtsRate] = useState(settings.ttsRate || 1.0);
  const [ttsIndex, setTtsIndex] = useState(0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const stopTts = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setTtsPlaying(false);
  };

  useEffect(() => () => stopTts(), []);

  useEffect(() => {
    stopTts();
    setTtsIndex(0);
  }, [activePageId]);

  useEffect(() => {
    setTitleDraft(doc.title);
  }, [doc.title]);

  useEffect(() => {
    setOcrEngine(settings.ocrEngine);
  }, [settings.ocrEngine]);

  useEffect(() => {
    // Clean up deleted page IDs from selection
    setSelectedIds((prev) => prev.filter((id) => pages.some((p) => p.id === id)));
  }, [pages]);

  const getSentences = (text: string): string[] =>
    text
      .split(/(?<=[.!?])\s+|\n{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);

  const speakSentenceAt = (idx: number, rateOverride?: number) => {
    if (!activePage?.ocrText.trim()) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onToast(t.ttsUnsupported);
      return;
    }
    const sentences = getSentences(activePage.ocrText);
    if (sentences.length === 0) return;
    const safeIdx = Math.max(0, Math.min(sentences.length - 1, idx));
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(sentences[safeIdx]);
    utter.rate = rateOverride ?? ttsRate;
    const langMap: Record<string, string> = {
      sqi: 'sq-AL',
      eng: 'en-US',
      mkd: 'mk-MK',
      deu: 'de-DE',
      ita: 'it-IT',
      fra: 'fr-FR',
      tur: 'tr-TR',
      srp: 'sr-RS',
      bul: 'bg-BG',
      ell: 'el-GR',
    };
    utter.lang = langMap[ocrLang.split('+')[0]] || 'sq-AL';
    utter.onend = () => {
      if (safeIdx + 1 < sentences.length) {
        setTtsIndex(safeIdx + 1);
        speakSentenceAt(safeIdx + 1, rateOverride);
      } else {
        setTtsPlaying(false);
        setTtsIndex(0);
      }
    };
    utter.onerror = () => setTtsPlaying(false);

    setTtsIndex(safeIdx);
    setTtsPlaying(true);
    window.speechSynthesis.speak(utter);
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const isRunningThisPage = ocrProgress?.pageId === activePage?.id;
  const anyOcrRunning = Boolean(ocrProgress);

  const wordCount = activePage?.ocrText.trim()
    ? activePage.ocrText.trim().split(/\s+/).length
    : 0;
  const charCount = activePage?.ocrText.length || 0;

  const handleCopy = async () => {
    if (!activePage) return;
    try {
      await navigator.clipboard.writeText(activePage.ocrText);
      setCopied(true);
      onToast(t.copied);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast('Clipboard unavailable');
    }
  };

  const handleReplaceAll = () => {
    if (!activePage || !findStr) return;
    const parts = activePage.ocrText.split(findStr);
    const count = parts.length - 1;
    if (count > 0) {
      onUpdatePageText(activePage.id, parts.join(replaceStr));
      onToast(t.replacedCount(count));
    } else {
      onToast(t.replacedCount(0));
    }
  };

  const progressStatusText = (status?: string) => {
    switch (status) {
      case 'init': return t.ocrInit;
      case 'loading_lang': return t.ocrLoadingLang;
      case 'recognizing': return t.ocrRecognizing;
      case 'google_sending': return t.ocrGoogleSending;
      case 'ai_sending': return t.ocrAiSending;
      case 'unlimited_sending': return t.ocrUnlimitedSending;
      case 'done': return t.ocrDone;
      default: return t.ocrRecognizing;
    }
  };

  const confClass = (c: number | null) => {
    if (c === null) return '';
    if (c >= 82) return '';
    if (c >= 65) return 'mid';
    return 'low';
  };

  const confDotClass = (p: ScanPage) => {
    if (!p.ocrText.trim()) return '';
    if ((p.ocrConfidence ?? 0) >= 82) return 'good';
    if ((p.ocrConfidence ?? 0) >= 65) return 'mid';
    return 'low';
  };

  const pagesForExport =
    exportSubsetIds && exportSubsetIds.length > 0
      ? pages.filter((p) => exportSubsetIds.includes(p.id))
      : pages;

  return (
    <div className="workspace">
      <div className="workspace-bar">
        <div className="workspace-bar-left">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onBack}
            id="ws-back-btn"
          >
            <ArrowLeft size={16} />
            <span>{t.library}</span>
          </button>
          <input
            type="text"
            className="doc-title-input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => {
              const trimmed = titleDraft.trim() || t.newDocDefaultTitle;
              setTitleDraft(trimmed);
              if (trimmed !== doc.title) onRenameDoc(trimmed);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            aria-label={t.rename}
            id="ws-title-input"
          />
        </div>

        <div className="workspace-bar-right">
          {/* vFlat Grid / Editor Switch */}
          <div className="segmented-control" role="group">
            <button
              type="button"
              className={viewMode === 'grid' ? 'active' : ''}
              onClick={() => setViewMode('grid')}
              id="ws-view-grid-btn"
            >
              <LayoutGrid size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
              {t.viewGrid}
            </button>
            <button
              type="button"
              className={viewMode === 'editor' ? 'active' : ''}
              onClick={() => setViewMode('editor')}
              id="ws-view-editor-btn"
            >
              <ScanText size={13} style={{ marginRight: 4, verticalAlign: -2 }} />
              {t.viewEditor}
            </button>
          </div>

          {viewMode === 'grid' && pages.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${selectMode ? 'btn-primary' : 'btn-secondary'}`}
              id="ws-select-toggle-btn"
              onClick={() => {
                setSelectMode((s) => {
                  if (s) setSelectedIds([]);
                  return !s;
                });
              }}
            >
              <CheckSquare size={14} />
              <span>{selectMode ? t.doneSelecting : t.selectPages}</span>
            </button>
          )}

          {isBatchRunning ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={onStopBatch}
              id="ws-stop-ocr-btn"
            >
              <Square size={13} fill="currentColor" />
              {t.stopOcr}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={anyOcrRunning || pages.length === 0}
              onClick={() => onRunOcrAll(ocrLang, ocrEngine)}
              id="ws-batch-ocr-btn"
            >
              <Sparkles size={14} />
              {t.runOcrAll}
            </button>
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={pages.length === 0}
            onClick={() => {
              setExportSubsetIds(selectMode && selectedIds.length > 0 ? selectedIds : null);
              setExportModalOpen(true);
            }}
            id="ws-export-btn"
          >
            <Download size={14} />
            {t.exportBtn}
          </button>
        </div>
      </div>

      {ocrProgress && (
        <div className="ocr-progress-banner">
          <Loader2 size={16} className="spin" />
          <span>
            {ocrProgress.totalPages && ocrProgress.totalPages > 1
              ? `[${(ocrProgress.currentPageIndex ?? 0) + 1}/${ocrProgress.totalPages}] `
              : ''}
            {progressStatusText(ocrProgress.status)}
          </span>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${ocrProgress.progress}%` }} />
          </div>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.78rem' }}>
            {ocrProgress.progress}%
          </span>
        </div>
      )}

      {/* Hidden shared file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length > 0) onAddFiles(files);
        }}
      />

      {viewMode === 'grid' ? (
        /* ---------- vFlat Small Scanned Pages Thumbnail Grid ---------- */
        <div className="pages-grid-container">
          {/* Quick OCR Language & Engine bar right inside Grid view */}
          <div className="grid-ocr-bar">
            <select
              className="select-input"
              value={ocrLang}
              onChange={(e) => setOcrLang(e.target.value)}
              aria-label={t.ocrLang}
              id="grid-ocr-lang-select"
            >
              {OCR_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {settings.uiLanguage === 'sq' ? l.labelSq : l.labelEn}
                </option>
              ))}
            </select>
            <select
              className="select-input"
              value={ocrEngine}
              onChange={(e) => setOcrEngine(e.target.value as OcrEngineType)}
              aria-label={t.ocrEngine}
              id="grid-ocr-engine-select"
            >
              <option value="tesseract">{t.engineTesseract}</option>
              <option value="google-vision">{t.engineGoogleVision}</option>
              <option value="unlimited-ocr">{t.engineUnlimited}</option>
              <option value="gemini">{t.engineGemini}</option>
              <option value="openai">{t.engineOpenai}</option>
            </select>
          </div>

          {/* Instant Page Selection Strip — always visible so user can pick pages for OCR or Export immediately */}
          {pages.length > 0 && (() => {
            const unOcrIds = pages.filter((p) => !p.ocrText.trim()).map((p) => p.id);
            const allSelected = selectedIds.length === pages.length && pages.length > 0;
            return (
              <div className="grid-select-header" id="grid-quick-select-strip">
                <span className="grid-select-count">
                  {selectedIds.length > 0
                    ? t.selectedCount(selectedIds.length)
                    : `${pages.length} ${pages.length === 1 ? 'faqe' : 'faqe'} · Zgjidh për OCR/Eksport`}
                </span>
                <div className="grid-select-chips">
                  {unOcrIds.length > 0 && (
                    <button
                      type="button"
                      className="select-chip"
                      id="quick-select-unocr-btn"
                      onClick={() => {
                        setSelectedIds(unOcrIds);
                        setSelectMode(true);
                      }}
                    >
                      Pa OCR ({unOcrIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className={`select-chip ${allSelected ? 'active' : ''}`}
                    id="quick-select-all-btn"
                    onClick={() => {
                      if (allSelected) {
                        setSelectedIds([]);
                        setSelectMode(false);
                      } else {
                        setSelectedIds(pages.map((p) => p.id));
                        setSelectMode(true);
                      }
                    }}
                  >
                    {allSelected ? t.deselectAll : t.selectAll}
                  </button>
                  {selectedIds.length > 0 && !allSelected && (
                    <button
                      type="button"
                      className="select-chip"
                      id="quick-select-clear-btn"
                      onClick={() => {
                        setSelectedIds([]);
                        setSelectMode(false);
                      }}
                    >
                      {t.deselectAll}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="vflat-pages-grid">
            {pages.map((p, idx) => {
              const isSelected = selectedIds.includes(p.id);
              const hasOcr = p.ocrText.trim().length > 0;
              const isProcessingTile = ocrProgress?.pageId === p.id;
              const isErrorTile = ocrErrorIds.includes(p.id);
              return (
                <article
                  key={p.id}
                  className={`vflat-page-tile ${isSelected ? 'selected' : ''} ${isErrorTile ? 'ocr-error' : ''}`}
                  onClick={() => {
                    if (selectMode || selectedIds.length > 0) {
                      toggleSelectId(p.id);
                    } else {
                      onSelectPage(p.id);
                      setViewMode('editor');
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      if (selectMode || selectedIds.length > 0) toggleSelectId(p.id);
                      else {
                        onSelectPage(p.id);
                        setViewMode('editor');
                      }
                    }
                  }}
                >
                  <div className="vflat-tile-img-wrap">
                    <img src={p.thumbnailDataUrl} alt={`Page ${idx + 1}`} loading="lazy" />
                    <span className="vflat-tile-num">{idx + 1}</span>
                    {isProcessingTile && (
                      <div className="vflat-tile-spinner-overlay">
                        <Loader2 size={22} className="spin" color="#ffffff" />
                        <span>{ocrProgress?.progress ?? 0}%</span>
                      </div>
                    )}
                    {!isProcessingTile && isErrorTile && (
                      <span className="vflat-tile-ocr-badge error">Gabim</span>
                    )}
                    {!isProcessingTile && !isErrorTile && hasOcr && (
                      <span className="vflat-tile-ocr-badge">
                        OCR {p.ocrConfidence != null ? `${p.ocrConfidence}%` : '✓'}
                      </span>
                    )}
                    {/* Always-visible corner checkbox for 1-tap page selection */}
                    <button
                      type="button"
                      className={`vflat-tile-check ${isSelected ? 'checked' : ''}`}
                      aria-label={`Select page ${idx + 1}`}
                      aria-pressed={isSelected}
                      id={`page-check-${idx + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectId(p.id);
                      }}
                    >
                      {isSelected && <Check size={13} strokeWidth={3} />}
                    </button>
                  </div>
                </article>
              );
            })}

            {/* Quick Add tiles right inside the grid (exact vFlat pattern) */}
            {selectedIds.length === 0 && (
              <>
                <button
                  type="button"
                  className="vflat-add-tile"
                  onClick={onAddFromCamera}
                  id="grid-add-camera-btn"
                >
                  <Camera size={24} color="#0f766e" />
                  <span>{t.scanCamera}</span>
                </button>
                <button
                  type="button"
                  className="vflat-add-tile"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Plus size={24} color="#475569" />
                  <span>{t.addPageFile}</span>
                </button>
              </>
            )}
          </div>

          {selectedIds.length > 0 ? (
            <div className="selection-action-bar">
              <button
                type="button"
                className="btn btn-studio btn-sm"
                disabled={anyOcrRunning}
                onClick={() => {
                  const chosen = [...selectedIds];
                  setSelectedIds([]);
                  setSelectMode(false);
                  onToast(`OCR po nis për ${chosen.length} faqe...`);
                  onRunOcrAll(ocrLang, ocrEngine, chosen);
                }}
                id="sel-bar-ocr-btn"
              >
                <ScanText size={15} />
                <span>OCR ({selectedIds.length})</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setExportSubsetIds(selectedIds);
                  setExportModalOpen(true);
                }}
                id="sel-bar-export-btn"
              >
                <Download size={15} />
                <span>{t.exportBtn} ({selectedIds.length})</span>
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => {
                  if (window.confirm(t.confirmDeleteSelected(selectedIds.length))) {
                    onDeletePages(selectedIds);
                    setSelectedIds([]);
                    setSelectMode(false);
                  }
                }}
                id="sel-bar-delete-btn"
              >
                <Trash2 size={15} />
                <span>{t.delete}</span>
              </button>
            </div>
          ) : (
            <div className="mobile-grid-bottombar">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onAddFromCamera}
              >
                <Camera size={16} />
                <span>+ Skano</span>
              </button>
              {isBatchRunning ? (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={onStopBatch}
                >
                  <Square size={14} fill="currentColor" />
                  <span>{t.stopOcr}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={anyOcrRunning || pages.length === 0}
                  onClick={() => {
                    onToast(`OCR po nis për ${pages.length} faqe...`);
                    onRunOcrAll(ocrLang, ocrEngine);
                  }}
                >
                  <Sparkles size={15} />
                  <span>{t.runOcrAll}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={pages.length === 0}
                onClick={() => {
                  setExportSubsetIds(null);
                  setExportModalOpen(true);
                }}
              >
                <Download size={15} />
                <span>{t.exportBtn}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        /* ---------- Side-by-Side OCR Studio Editor ---------- */
        <div className="workspace-grid">
          <aside className="pages-rail">
            <div className="rail-header">
              <span>{t.pagesRail}</span>
              <span>{pages.length}</span>
            </div>
            <div className="rail-list">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  className={`rail-page-item ${p.id === activePage?.id ? 'active' : ''}`}
                  onClick={() => onSelectPage(p.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSelectPage(p.id);
                  }}
                >
                  <img src={p.thumbnailDataUrl} alt={`Page ${idx + 1}`} />
                  <div className="rail-page-meta">
                    <span>{idx + 1}</span>
                    <span className={`conf-dot ${confDotClass(p)}`} title={p.ocrConfidence != null ? `${p.ocrConfidence}%` : 'No OCR'} />
                  </div>
                  <div className="rail-page-actions">
                    <button
                      type="button"
                      disabled={idx === 0}
                      title={t.moveUp}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReorderPage(p.id, -1);
                      }}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={idx === pages.length - 1}
                      title={t.moveDown}
                      onClick={(e) => {
                        e.stopPropagation();
                        onReorderPage(p.id, 1);
                      }}
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      type="button"
                      title={t.delete}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(t.confirmDeletePage)) {
                          onDeletePage(p.id);
                        }
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="rail-add-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ padding: 0 }}
                onClick={onAddFromCamera}
                title={t.addPageCamera}
                aria-label={t.addPageCamera}
              >
                <Camera size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ padding: 0 }}
                onClick={() => fileInputRef.current?.click()}
                title={t.addPageFile}
                aria-label={t.addPageFile}
              >
                <Plus size={16} />
              </button>
            </div>
          </aside>

          <section className="viewer-pane">
            <div className="pane-toolbar">
              <div className="pane-toolbar-group">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!activePage}
                  onClick={() => activePage && onEditPage(activePage)}
                  id="ws-edit-crop-btn"
                >
                  <Crop size={14} />
                  <span>{t.editCrop}</span>
                </button>
                {activePage && activePage.ocrWords.length > 0 && (
                  <button
                    type="button"
                    className={`btn btn-sm ${showBoxes ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => setShowBoxes((b) => !b)}
                  >
                    {t.overlayBoxes}
                  </button>
                )}
              </div>

              <div className="pane-toolbar-group">
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                  title={t.zoomOut}
                >
                  <ZoomOut size={15} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontFamily: 'var(--font-mono)', minWidth: 52, padding: '0 6px' }}
                  onClick={() => setZoom(1)}
                  title={t.zoomFit}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
                  title={t.zoomIn}
                >
                  <ZoomIn size={15} />
                </button>
              </div>
            </div>

            <div className="viewer-canvas-wrap">
              {activePage && (
                <div
                  className="viewer-img-container"
                  style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: zoom === 1 ? 660 : 'none' }}
                >
                  <img
                    src={activePage.processedDataUrl}
                    alt={`Scanned page ${activeIndex + 1}`}
                    style={{ width: '100%' }}
                  />
                  {showBoxes &&
                    activePage.ocrWords.map((w, i) => {
                      const left = (w.bbox.x0 / Math.max(1, activePage.width)) * 100;
                      const top = (w.bbox.y0 / Math.max(1, activePage.height)) * 100;
                      const width = ((w.bbox.x1 - w.bbox.x0) / Math.max(1, activePage.width)) * 100;
                      const height = ((w.bbox.y1 - w.bbox.y0) / Math.max(1, activePage.height)) * 100;
                      const cls = w.confidence < 65 ? 'low' : w.confidence < 82 ? 'mid' : '';
                      return (
                        <div
                          key={i}
                          className={`word-box ${cls}`}
                          title={`${w.text} (${w.confidence}%)`}
                          style={{
                            left: `${left}%`,
                            top: `${top}%`,
                            width: `${width}%`,
                            height: `${height}%`,
                          }}
                        />
                      );
                    })}
                </div>
              )}
            </div>
          </section>

          <section className="editor-pane">
            <div className="ocr-controls-strip">
              <select
                className="select-input"
                value={ocrLang}
                onChange={(e) => setOcrLang(e.target.value)}
                aria-label={t.ocrLang}
                id="ws-ocr-lang-select"
              >
                {OCR_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {settings.uiLanguage === 'sq' ? l.labelSq : l.labelEn}
                  </option>
                ))}
              </select>

              <select
                className="select-input"
                value={ocrEngine}
                onChange={(e) => setOcrEngine(e.target.value as OcrEngineType)}
                aria-label={t.ocrEngine}
                id="ws-ocr-engine-select"
              >
                <option value="tesseract">{t.engineTesseract}</option>
                <option value="google-vision">{t.engineGoogleVision}</option>
                <option value="unlimited-ocr">{t.engineUnlimited}</option>
                <option value="gemini">{t.engineGemini}</option>
                <option value="openai">{t.engineOpenai}</option>
              </select>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!activePage || anyOcrRunning}
                onClick={() => activePage && onRunOcrPage(activePage, ocrLang, ocrEngine)}
                id="ws-run-ocr-btn"
              >
                {isRunningThisPage ? <Loader2 size={14} className="spin" /> : <ScanText size={14} />}
                {t.runOcrPage}
              </button>

              {activePage && activePage.ocrConfidence !== null && activePage.ocrText.trim() && (
                <span className={`conf-badge ${confClass(activePage.ocrConfidence)}`}>
                  {activePage.ocrConfidence}%
                </span>
              )}
            </div>

            <div className="pane-toolbar">
              <div className="pane-toolbar-group">
                <div className="segmented-control">
                  <button
                    type="button"
                    className={textMode === 'edit' ? 'active' : ''}
                    onClick={() => setTextMode('edit')}
                  >
                    {t.textViewEdit}
                  </button>
                  <button
                    type="button"
                    className={textMode === 'audit' ? 'active' : ''}
                    disabled={!activePage || activePage.ocrWords.length === 0}
                    onClick={() => setTextMode('audit')}
                  >
                    {t.textViewAudit}
                  </button>
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${showFind ? 'btn-secondary' : 'btn-ghost'}`}
                  onClick={() => setShowFind((f) => !f)}
                  title={t.findReplace}
                >
                  <Replace size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!activePage?.ocrText}
                  onClick={() => {
                    if (!activePage) return;
                    const cleaned = reflowParagraphs(
                      normalizeSpacesAndPunctuation(
                        rejoinHyphenatedWords(activePage.ocrText)
                      )
                    );
                    onUpdatePageText(activePage.id, cleaned);
                    onToast(t.cleanText);
                  }}
                  title={t.cleanText}
                >
                  <Wand2 size={14} />
                  <span>{t.cleanText}</span>
                </button>
              </div>

              <div className="pane-toolbar-group">
                <button
                  type="button"
                  className={`btn btn-sm ${ttsOpen ? 'btn-secondary' : 'btn-ghost'}`}
                  disabled={!activePage?.ocrText.trim()}
                  onClick={() => {
                    const next = !ttsOpen;
                    setTtsOpen(next);
                    if (!next) stopTts();
                  }}
                  title={t.ttsListen}
                  id="ws-tts-toggle-btn"
                >
                  <Volume2 size={14} />
                  <span>{t.ttsListen}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!activePage?.ocrText}
                  onClick={handleCopy}
                  id="ws-copy-btn"
                >
                  {copied ? <Check size={14} color="#047857" /> : <Copy size={14} />}
                  <span>{copied ? t.copied : t.copyText}</span>
                </button>
              </div>
            </div>

            {ttsOpen && activePage?.ocrText.trim() && (
              <div className="tts-bar">
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => speakSentenceAt(ttsIndex - 1)}
                  title="Prev"
                >
                  <SkipBack size={14} />
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => (ttsPlaying ? stopTts() : speakSentenceAt(ttsIndex))}
                  id="ws-tts-play-btn"
                >
                  {ttsPlaying ? <Pause size={14} /> : <Play size={14} />}
                  <span>{ttsPlaying ? t.ttsPause : t.ttsListen}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  onClick={() => speakSentenceAt(ttsIndex + 1)}
                  title="Next"
                >
                  <SkipForward size={14} />
                </button>
                <select
                  className="select-input"
                  style={{ height: 28, fontSize: '0.75rem', padding: '0 6px' }}
                  value={ttsRate}
                  aria-label={t.ttsSpeed}
                  onChange={(e) => {
                    const r = Number(e.target.value);
                    setTtsRate(r);
                    if (ttsPlaying) speakSentenceAt(ttsIndex, r);
                  }}
                >
                  <option value={0.75}>0.75×</option>
                  <option value={1}>1×</option>
                  <option value={1.25}>1.25×</option>
                  <option value={1.5}>1.5×</option>
                  <option value={2}>2×</option>
                </select>
                <div className="reader-theme-dots" role="group" aria-label="Reader theme">
                  {(['light', 'sepia', 'green', 'dark'] as ReaderTheme[]).map((th) => (
                    <button
                      key={th}
                      type="button"
                      className={`theme-dot theme-dot-${th} ${readerTheme === th ? 'active' : ''}`}
                      onClick={() => setReaderTheme(th)}
                    />
                  ))}
                </div>
              </div>
            )}

            {showFind && (
              <div className="find-replace-bar">
                <input
                  type="text"
                  placeholder={t.findPlaceholder}
                  value={findStr}
                  onChange={(e) => setFindStr(e.target.value)}
                />
                <input
                  type="text"
                  placeholder={t.replacePlaceholder}
                  value={replaceStr}
                  onChange={(e) => setReplaceStr(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!findStr}
                  onClick={handleReplaceAll}
                >
                  {t.replaceAll}
                </button>
              </div>
            )}

            <div className={`editor-body reader-theme-${readerTheme}`}>
              {activePage && textMode === 'edit' && (
                <textarea
                  id="ws-ocr-textarea"
                  className={`ocr-textarea reader-theme-${readerTheme} ${settings.editorFont === 'serif' ? 'font-serif' : ''}`}
                  value={activePage.ocrText}
                  onChange={(e) => onUpdatePageText(activePage.id, e.target.value)}
                  placeholder={t.noOcrDesc}
                  spellCheck={false}
                />
              )}

              {activePage && textMode === 'audit' && (
                <div className={`audit-view reader-theme-${readerTheme} ${settings.editorFont === 'serif' ? 'font-serif' : ''}`}>
                  <p style={{ fontFamily: 'var(--font-sans)', fontSize: '0.8rem', opacity: 0.72, marginTop: 0 }}>
                    {t.lowConfHint}
                  </p>
                  {activePage.ocrWords.map((w, idx) => {
                    const cls = w.confidence < 65 ? 'low' : w.confidence < 82 ? 'mid' : '';
                    return (
                      <span
                        key={idx}
                        className={`audit-word ${cls}`}
                        title={`${t.confidence}: ${w.confidence}%`}
                      >
                        {w.text}
                      </span>
                    );
                  })}
                </div>
              )}

              {activePage && !activePage.ocrText.trim() && !isRunningThisPage && textMode === 'edit' && (
                <div className="editor-empty-overlay">
                  <ScanText size={32} color="#0f766e" />
                  <h3>{t.noOcrYet}</h3>
                  <p>{t.noOcrDesc}</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={anyOcrRunning}
                    onClick={() => onRunOcrPage(activePage, ocrLang, ocrEngine)}
                    id="ws-empty-run-ocr-btn"
                  >
                    <ScanText size={16} />
                    {t.runOcrPage}
                  </button>
                </div>
              )}
            </div>

            <div className="editor-footer">
              <span>
                {t.wordsCount(wordCount)} · {t.charsCount(charCount)}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {!ttsOpen && (
                  <div className="reader-theme-dots" role="group" aria-label="Reader theme">
                    {(['light', 'sepia', 'green', 'dark'] as ReaderTheme[]).map((th) => (
                      <button
                        key={th}
                        type="button"
                        className={`theme-dot theme-dot-${th} ${readerTheme === th ? 'active' : ''}`}
                        onClick={() => setReaderTheme(th)}
                      />
                    ))}
                  </div>
                )}
                <span style={{ fontFamily: 'var(--font-mono)' }}>
                  {activePage?.ocrEngine ? `${activePage.ocrEngine.toUpperCase()} · ${activePage.ocrLang}` : ocrLang.toUpperCase()}
                </span>
              </div>
            </div>
          </section>
        </div>
      )}

      {exportModalOpen && (
        <ExportModal
          t={t}
          doc={doc}
          pages={pagesForExport}
          isSelection={Boolean(exportSubsetIds && exportSubsetIds.length > 0)}
          onToast={onToast}
          onClose={() => {
            setExportModalOpen(false);
            setExportSubsetIds(null);
          }}
        />
      )}
    </div>
  );
};
