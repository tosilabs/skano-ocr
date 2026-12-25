import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraView, type CapturedShot } from './components/CameraView';
import { CropEnhanceModal } from './components/CropEnhanceModal';
import { DocumentWorkspace } from './components/DocumentWorkspace';
import { LibraryView } from './components/LibraryView';
import { SettingsModal } from './components/SettingsModal';
import { TopNav } from './components/TopNav';
import {
  clearAllData,
  deleteDocument,
  deleteFolder,
  deleteMultiplePages,
  deletePage,
  generateId,
  listDocuments,
  listFolders,
  listPages,
  loadSettings,
  moveDocumentToFolder,
  saveDocument,
  saveFolder,
  savePage,
  savePages,
  saveSettings,
  syncDocumentMeta,
} from './db';
import {
  detectDocumentCorners,
  normalizeUploadedFile,
  processPageImage,
  splitSpreadDataUrl,
} from './engine/imageProcessing';
import { runOcr, runUnlimitedOcrMulti } from './engine/ocrEngine';
import { getTranslations } from './i18n';
import {
  DEFAULT_CORNERS,
  DEFAULT_ENHANCE,
  type AppSettings,
  type EnhanceConfig,
  type OcrEngineType,
  type OcrProgress,
  type QuadCorners,
  type ScanDocument,
  type ScanFolder,
  type ScanPage,
  type UiLanguage,
} from './types';
import {
  generateSampleBookSpread,
  generateSampleSinglePage,
} from './utils/samplePage';

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const t = getTranslations(settings.uiLanguage);

  const [folders, setFolders] = useState<ScanFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<ScanDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [wsInitialMode, setWsInitialMode] = useState<'grid' | 'editor'>('grid');

  const [cameraOpen, setCameraOpen] = useState(() => loadSettings().cameraFirstOnLaunch);
  const [cameraTargetDocId, setCameraTargetDocId] = useState<string | null>(null);
  const [editingPage, setEditingPage] = useState<ScanPage | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [ocrErrorIds, setOcrErrorIds] = useState<string[]>([]);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const cancelBatchRef = useRef(false);
  const unlimitedAbortRef = useRef<AbortController | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const textSaveTimerRef = useRef<number | null>(null);
  const pagesRef = useRef<ScanPage[]>(pages);
  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refreshLibrary = useCallback(async () => {
    const [fl, docs] = await Promise.all([listFolders(), listDocuments()]);
    setFolders(fl);
    setDocuments(docs);
  }, []);

  useEffect(() => {
    refreshLibrary();
  }, [refreshLibrary]);

  useEffect(() => {
    document.documentElement.lang = settings.uiLanguage;
  }, [settings.uiLanguage]);

  const activeDoc = documents.find((d) => d.id === activeDocId) || null;

  const openDocument = useCallback(async (docId: string, focusPageId?: string, modeOverride?: 'grid' | 'editor') => {
    const loadedPages = await listPages(docId);
    setWsInitialMode(modeOverride ?? (loadedPages.length > 1 ? 'grid' : 'editor'));
    setActiveDocId(docId);
    setPages(loadedPages);
    setActivePageId(focusPageId || loadedPages[0]?.id || null);
  }, []);

  const handleSaveSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    showToast(getTranslations(next.uiLanguage).settingsSaved);
  };

  const handleChangeUiLang = (lang: UiLanguage) => {
    const next = { ...settings, uiLanguage: lang };
    setSettings(next);
    saveSettings(next);
  };

  // ---------- Folder handlers ----------
  const handleCreateFolder = async (name: string) => {
    const now = Date.now();
    await saveFolder({ id: generateId(), name, createdAt: now, updatedAt: now });
    await refreshLibrary();
  };

  const handleRenameFolder = async (folderId: string, name: string) => {
    const existing = folders.find((f) => f.id === folderId);
    if (!existing) return;
    await saveFolder({ ...existing, name, updatedAt: Date.now() });
    await refreshLibrary();
  };

  const handleDeleteFolder = async (folderId: string) => {
    await deleteFolder(folderId);
    if (activeFolderId === folderId) setActiveFolderId(null);
    await refreshLibrary();
  };

  const handleMoveDocToFolder = async (docId: string, folderId: string | null) => {
    await moveDocumentToFolder(docId, folderId);
    await refreshLibrary();
    showToast(t.movedToFolder);
  };

  // ---------- Page creation with instant Auto-Crop ----------
  const buildPageFromRaw = useCallback(
    async (
      docId: string,
      order: number,
      dataUrl: string,
      autoCrop: boolean,
      presetCorners?: QuadCorners
    ): Promise<ScanPage> => {
      const corners =
        presetCorners ?? (autoCrop ? await detectDocumentCorners(dataUrl) : DEFAULT_CORNERS);
      const enhance: EnhanceConfig = {
        ...DEFAULT_ENHANCE,
        filter: settings.defaultFilter,
      };
      const processed = await processPageImage(dataUrl, corners, enhance, 2000);
      const now = Date.now();
      return {
        id: generateId(),
        docId,
        order,
        originalDataUrl: dataUrl,
        processedDataUrl: processed.processedDataUrl,
        thumbnailDataUrl: processed.thumbnailDataUrl,
        width: processed.width,
        height: processed.height,
        corners,
        enhance,
        ocrText: '',
        ocrConfidence: null,
        ocrWords: [],
        ocrLang: settings.ocrLanguage,
        ocrEngine: null,
        ocrUpdatedAt: null,
        createdAt: now,
        updatedAt: now,
      };
    },
    [settings.defaultFilter, settings.ocrLanguage]
  );

  const createOrAppendRawImages = useCallback(
    async (
      raws: { dataUrl: string; splitBook?: boolean; bookOrder?: 'ltr' | 'rtl'; detectedCorners?: QuadCorners }[],
      targetDocId: string | null,
      titleSuggestion?: string
    ) => {
      if (raws.length === 0) return;

      let docId = targetDocId;
      let startOrder = 0;

      if (!docId) {
        docId = generateId();
        const now = Date.now();
        const newDoc: ScanDocument = {
          id: docId,
          title: titleSuggestion || `${t.newDocDefaultTitle} ${new Date().toLocaleDateString()}`,
          folderId: activeFolderId,
          pageCount: 0,
          coverThumbnail: '',
          ocrCompletedCount: 0,
          defaultLang: settings.ocrLanguage,
          createdAt: now,
          updatedAt: now,
        };
        await saveDocument(newDoc);
      } else {
        const existing = await listPages(docId);
        startOrder = existing.length;
      }

      const created: ScanPage[] = [];
      for (const item of raws) {
        if (item.splitBook) {
          const [left, right] = await splitSpreadDataUrl(item.dataUrl, 0.5, 0.01);
          const order = item.bookOrder || settings.bookScanOrder;
          const ordered = order === 'rtl' ? [right, left] : [left, right];
          created.push(await buildPageFromRaw(docId, startOrder + created.length, ordered[0], true));
          created.push(await buildPageFromRaw(docId, startOrder + created.length, ordered[1], true));
        } else {
          created.push(
            await buildPageFromRaw(docId, startOrder + created.length, item.dataUrl, true, item.detectedCorners)
          );
        }
      }

      await savePages(created);
      await refreshLibrary();
      // Open in small vFlat thumbnail grid when 2+ pages exist, else editor
      const totalPages = startOrder + created.length;
      await openDocument(docId, created[0]?.id, totalPages > 1 ? 'grid' : 'editor');
    },
    [activeFolderId, buildPageFromRaw, openDocument, refreshLibrary, settings.bookScanOrder, settings.ocrLanguage, t.newDocDefaultTitle]
  );

  const handleUploadFiles = async (files: File[], targetDocId: string | null = null) => {
    const raws: { dataUrl: string }[] = [];
    for (const file of files) {
      const normalized = await normalizeUploadedFile(file, 2200);
      raws.push({ dataUrl: normalized.dataUrl });
    }
    const baseName = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : undefined;
    await createOrAppendRawImages(raws, targetDocId, baseName);
  };

  const handleCameraComplete = async (shots: CapturedShot[]) => {
    setCameraOpen(false);
    const raws = shots.map((s) => ({
      dataUrl: s.dataUrl,
      splitBook: s.mode === 'book',
      bookOrder: s.bookOrder,
      detectedCorners: s.detectedCorners,
    }));
    await createOrAppendRawImages(raws, cameraTargetDocId);
    setCameraTargetDocId(null);
  };

  const handleTrySingleSample = async () => {
    const sample = await generateSampleSinglePage();
    await createOrAppendRawImages([{ dataUrl: sample.dataUrl }], null, t.sampleSingleTitle);
  };

  const handleTryBookSample = async () => {
    const sample = await generateSampleBookSpread();
    await createOrAppendRawImages([{ dataUrl: sample.dataUrl, splitBook: true }], null, t.sampleBookTitle);
  };

  const handleDeleteDoc = async (docId: string) => {
    await deleteDocument(docId);
    if (activeDocId === docId) {
      setActiveDocId(null);
      setPages([]);
      setActivePageId(null);
    }
    await refreshLibrary();
  };

  const handleRenameDoc = async (title: string) => {
    if (!activeDoc) return;
    await saveDocument({ ...activeDoc, title, updatedAt: Date.now() });
    await refreshLibrary();
  };

  const handleReorderPage = async (pageId: string, dir: -1 | 1) => {
    const idx = pages.findIndex((p) => p.id === pageId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= pages.length) return;
    const reordered = [...pages];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(target, 0, moved);
    const stamped = reordered.map((p, i) => ({ ...p, order: i }));
    setPages(stamped);
    await savePages(stamped);
    await refreshLibrary();
  };

  const handleDeletePage = async (pageId: string) => {
    if (!activeDocId) return;
    await deletePage(pageId, activeDocId);
    const remaining = (await listPages(activeDocId)).map((p, i) => ({ ...p, order: i }));
    await savePages(remaining);
    setPages(remaining);
    if (activePageId === pageId) setActivePageId(remaining[0]?.id || null);
    await refreshLibrary();
  };

  const handleDeleteMultiplePages = async (pageIds: string[]) => {
    if (!activeDocId || pageIds.length === 0) return;
    await deleteMultiplePages(pageIds, activeDocId);
    const remaining = (await listPages(activeDocId)).map((p, i) => ({ ...p, order: i }));
    await savePages(remaining);
    setPages(remaining);
    if (activePageId && pageIds.includes(activePageId)) {
      setActivePageId(remaining[0]?.id || null);
    }
    await refreshLibrary();
  };

  const handleUpdatePageText = (pageId: string, text: string) => {
    setPages((prev) =>
      prev.map((p) => (p.id === pageId ? { ...p, ocrText: text, updatedAt: Date.now() } : p))
    );
    if (textSaveTimerRef.current) window.clearTimeout(textSaveTimerRef.current);
    textSaveTimerRef.current = window.setTimeout(async () => {
      const current = pagesRef.current.find((p) => p.id === pageId);
      if (current) {
        await savePage({ ...current, ocrText: text, updatedAt: Date.now() });
        await refreshLibrary();
      }
    }, 350);
  };

  const executeOcrOnPage = useCallback(
    async (
      page: ScanPage,
      lang: string,
      engine: OcrEngineType,
      batchMeta?: { index: number; total: number }
    ): Promise<'ok' | 'missing_key' | 'error'> => {
      if (engine === 'google-vision' && !settings.googleVisionApiKey.trim()) {
        showToast(t.missingGoogleVisionKey);
        setSettingsOpen(true);
        return 'missing_key';
      }
      if (engine === 'gemini' && !settings.geminiApiKey.trim()) {
        showToast(t.missingKeyWarning);
        setSettingsOpen(true);
        return 'missing_key';
      }
      if (engine === 'unlimited-ocr' && !settings.unlimitedOcrUrl.trim()) {
        showToast(t.missingUnlimitedUrl);
        setSettingsOpen(true);
        return 'missing_key';
      }
      if (engine === 'openai' && !settings.openaiApiKey.trim()) {
        showToast(t.missingKeyWarning);
        setSettingsOpen(true);
        return 'missing_key';
      }

      setOcrErrorIds((prev) => prev.filter((id) => id !== page.id));
      try {
        const result = await runOcr(
          page.processedDataUrl,
          lang,
          engine,
          settings,
          page.id,
          (prog) => {
            setOcrProgress({
              ...prog,
              currentPageIndex: batchMeta?.index,
              totalPages: batchMeta?.total,
            });
          }
        );

        const updatedPage: ScanPage = {
          ...page,
          ocrText: result.text,
          ocrConfidence: result.confidence,
          ocrWords: result.words,
          ocrLang: result.lang,
          ocrEngine: result.engine,
          ocrUpdatedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await savePage(updatedPage);
        setPages((prev) => prev.map((p) => (p.id === updatedPage.id ? updatedPage : p)));
        await refreshLibrary();
        return 'ok';
      } catch (err) {
        console.error(err);
        setOcrErrorIds((prev) => (prev.includes(page.id) ? prev : [...prev, page.id]));
        const message = err instanceof Error ? err.message : 'OCR error';
        if (message === 'MISSING_GOOGLE_VISION_KEY') {
          showToast(t.missingGoogleVisionKey);
          setSettingsOpen(true);
          return 'missing_key';
        } else if (message === 'MISSING_UNLIMITED_URL') {
          showToast(t.missingUnlimitedUrl);
          setSettingsOpen(true);
          return 'missing_key';
        } else if (message === 'MISSING_GEMINI_KEY' || message === 'MISSING_OPENAI_KEY') {
          showToast(t.missingKeyWarning);
          setSettingsOpen(true);
          return 'missing_key';
        } else if (!batchMeta) {
          showToast(message.slice(0, 90));
        }
        return 'error';
      } finally {
        if (!batchMeta) setOcrProgress(null);
      }
    },
    [refreshLibrary, settings, showToast, t.missingGoogleVisionKey, t.missingKeyWarning, t.missingUnlimitedUrl]
  );

  const handleRunOcrAll = async (lang: string, engine: OcrEngineType, subsetIds?: string[]) => {
    const targetPages =
      subsetIds && subsetIds.length > 0
        ? pagesRef.current.filter((p) => subsetIds.includes(p.id))
        : pagesRef.current;
    if (targetPages.length === 0) return;

    if (engine === 'unlimited-ocr') {
      if (!settings.unlimitedOcrUrl.trim()) {
        showToast(t.missingUnlimitedUrl);
        setSettingsOpen(true);
        return;
      }
      cancelBatchRef.current = false;
      setIsBatchRunning(true);
      const controller = new AbortController();
      unlimitedAbortRef.current = controller;
      try {
        const results = await runUnlimitedOcrMulti(
          targetPages.map((p) => ({
            id: p.id,
            imageDataUrl: p.processedDataUrl,
            width: p.width,
            height: p.height,
          })),
          lang,
          settings,
          (prog) => setOcrProgress(prog),
          controller.signal
        );
        const now = Date.now();
        const mapById = new Map(targetPages.map((p, i) => [p.id, results[i]]));
        const updatedPages = pagesRef.current.map((p) => {
          const r = mapById.get(p.id);
          if (!r) return p;
          return {
            ...p,
            ocrText: r.text,
            ocrConfidence: r.confidence,
            ocrWords: r.words,
            ocrLang: r.lang,
            ocrEngine: r.engine,
            ocrUpdatedAt: now,
            updatedAt: now,
          };
        });
        await savePages(updatedPages);
        setPages(updatedPages);
        setOcrErrorIds((prev) => prev.filter((id) => !mapById.has(id)));
        await refreshLibrary();
        showToast(`${t.ocrDone} (${targetPages.length}/${targetPages.length})`);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          console.error(err);
          showToast((err instanceof Error ? err.message : 'OCR error').slice(0, 90));
        }
      } finally {
        unlimitedAbortRef.current = null;
        setIsBatchRunning(false);
        setOcrProgress(null);
      }
      return;
    }

    cancelBatchRef.current = false;
    setIsBatchRunning(true);
    let okCount = 0;
    let failCount = 0;
    let abortedForKey = false;
    try {
      for (let i = 0; i < targetPages.length; i++) {
        if (cancelBatchRef.current) break;
        const p = targetPages[i];
        setActivePageId(p.id);
        const outcome = await executeOcrOnPage(p, lang, engine, { index: i, total: targetPages.length });
        if (outcome === 'missing_key') {
          abortedForKey = true;
          break;
        }
        if (outcome === 'ok') okCount++;
        else failCount++;
      }
      if (!cancelBatchRef.current && !abortedForKey) {
        if (failCount === 0 && okCount > 0) {
          showToast(`${t.ocrDone} (${okCount}/${targetPages.length})`);
        } else if (okCount > 0) {
          showToast(`OCR: ${okCount}/${targetPages.length} OK · ${failCount} gabim`);
        } else if (failCount > 0) {
          showToast(`OCR dështoi (0/${targetPages.length}). Kontrollo internetin ose Cilësimet.`);
        }
      }
    } finally {
      setIsBatchRunning(false);
      setOcrProgress(null);
    }
  };

  const handleSaveEditedPage = async (
    updated: {
      corners: QuadCorners;
      enhance: EnhanceConfig;
      processedDataUrl: string;
      thumbnailDataUrl: string;
      width: number;
      height: number;
    },
    runOcrAfter: boolean
  ) => {
    if (!editingPage) return;
    const nextPage: ScanPage = {
      ...editingPage,
      ...updated,
      updatedAt: Date.now(),
    };
    setEditingPage(null);
    await savePage(nextPage);
    setPages((prev) => prev.map((p) => (p.id === nextPage.id ? nextPage : p)));
    await refreshLibrary();
    if (runOcrAfter) {
      await executeOcrOnPage(nextPage, settings.ocrLanguage, settings.ocrEngine);
    }
  };

  const handleSplitSpreadPage = async (splitRatio: number) => {
    if (!editingPage || !activeDocId) return;
    const src = editingPage;
    setEditingPage(null);
    const [leftUrl, rightUrl] = await splitSpreadDataUrl(src.originalDataUrl, splitRatio, 0.008);
    const leftPage = await buildPageFromRaw(activeDocId, src.order, leftUrl, false);
    const rightPage = await buildPageFromRaw(activeDocId, src.order + 1, rightUrl, false);

    const idx = pages.findIndex((p) => p.id === src.id);
    const nextList = [...pages];
    nextList.splice(idx, 1, leftPage, rightPage);
    const stamped = nextList.map((p, i) => ({ ...p, order: i }));

    await deletePage(src.id, activeDocId);
    await savePages(stamped);
    await syncDocumentMeta(activeDocId);
    setPages(stamped);
    setActivePageId(leftPage.id);
    await refreshLibrary();
  };

  return (
    <div className="app-shell">
      <TopNav
        t={t}
        settings={settings}
        onGoHome={() => {
          setActiveDocId(null);
          setActiveFolderId(null);
          setPages([]);
          setActivePageId(null);
          refreshLibrary();
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onChangeUiLang={handleChangeUiLang}
      />

      {activeDoc ? (
        <DocumentWorkspace
          key={activeDoc.id}
          t={t}
          doc={activeDoc}
          pages={pages}
          activePageId={activePageId}
          settings={settings}
          ocrProgress={ocrProgress}
          ocrErrorIds={ocrErrorIds}
          isBatchRunning={isBatchRunning}
          initialViewMode={wsInitialMode}
          onBack={() => {
            setActiveDocId(null);
            setPages([]);
            setActivePageId(null);
            setOcrErrorIds([]);
            refreshLibrary();
          }}
          onRenameDoc={handleRenameDoc}
          onSelectPage={setActivePageId}
          onReorderPage={handleReorderPage}
          onDeletePage={handleDeletePage}
          onDeletePages={handleDeleteMultiplePages}
          onAddFromCamera={() => {
            setCameraTargetDocId(activeDoc.id);
            setCameraOpen(true);
          }}
          onAddFiles={(files) => handleUploadFiles(files, activeDoc.id)}
          onEditPage={setEditingPage}
          onUpdatePageText={handleUpdatePageText}
          onRunOcrPage={(p, lang, eng) => executeOcrOnPage(p, lang, eng)}
          onRunOcrAll={handleRunOcrAll}
          onStopBatch={() => {
            cancelBatchRef.current = true;
            unlimitedAbortRef.current?.abort();
          }}
          onToast={showToast}
        />
      ) : (
        <LibraryView
          t={t}
          folders={folders}
          documents={documents}
          activeFolderId={activeFolderId}
          onSelectFolder={setActiveFolderId}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onMoveDocToFolder={handleMoveDocToFolder}
          onOpenDoc={(id) => openDocument(id)}
          onDeleteDoc={handleDeleteDoc}
          onStartCamera={() => {
            setCameraTargetDocId(null);
            setCameraOpen(true);
          }}
          onUploadFiles={(files) => handleUploadFiles(files, null)}
          onTrySingleSample={handleTrySingleSample}
          onTryBookSample={handleTryBookSample}
        />
      )}

      {cameraOpen && (
        <CameraView
          t={t}
          defaultAutoScan={settings.autoScanEnabled}
          defaultBookOrder={settings.bookScanOrder}
          onComplete={handleCameraComplete}
          onImportFiles={(files) => {
            setCameraOpen(false);
            handleUploadFiles(files, cameraTargetDocId);
            setCameraTargetDocId(null);
          }}
          onClose={() => {
            setCameraOpen(false);
            setCameraTargetDocId(null);
          }}
        />
      )}

      {editingPage && (
        <CropEnhanceModal
          t={t}
          page={editingPage}
          onSave={handleSaveEditedPage}
          onSplitSpread={handleSplitSpreadPage}
          onClose={() => setEditingPage(null)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          t={t}
          settings={settings}
          onSave={handleSaveSettings}
          onClearAllData={async () => {
            await clearAllData();
            setActiveDocId(null);
            setActiveFolderId(null);
            setPages([]);
            setActivePageId(null);
            await refreshLibrary();
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
