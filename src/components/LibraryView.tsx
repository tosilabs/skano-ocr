import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  CheckCircle2,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { searchOcrSnippets } from '../db';
import type { TranslationDict } from '../i18n';
import type { ScanDocument, ScanFolder } from '../types';

interface LibraryViewProps {
  t: TranslationDict;
  folders: ScanFolder[];
  documents: ScanDocument[];
  activeFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: (name: string) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveDocToFolder: (docId: string, folderId: string | null) => void;
  onOpenDoc: (docId: string) => void;
  onDeleteDoc: (docId: string) => void;
  onStartCamera: () => void;
  onUploadFiles: (files: File[]) => void;
  onTrySingleSample: () => void;
  onTryBookSample: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  t,
  folders,
  documents,
  activeFolderId,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDocToFolder,
  onOpenDoc,
  onDeleteDoc,
  onStartCamera,
  onUploadFiles,
  onTrySingleSample,
  onTryBookSample,
}) => {
  const [query, setQuery] = useState('');
  const [textMatches, setTextMatches] = useState<Record<string, { pageOrder: number; snippet: string }>>({});
  const [isDragging, setIsDragging] = useState(false);
  const [moveDocId, setMoveDocId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setTextMatches({});
      return;
    }
    const timer = window.setTimeout(async () => {
      const found = await searchOcrSnippets(q);
      setTextMatches(found);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  const activeFolder = folders.find((f) => f.id === activeFolderId) || null;
  const qLower = query.trim().toLowerCase();

  // When searching globally, search across all folders; otherwise scope to current folder
  const scopedDocs = qLower
    ? documents
    : activeFolderId
    ? documents.filter((d) => d.folderId === activeFolderId)
    : documents.filter((d) => !d.folderId);

  const filteredDocs = scopedDocs.filter(
    (d) => !qLower || d.title.toLowerCase().includes(qLower) || Boolean(textMatches[d.id])
  );

  const handleFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const imgs = Array.from(list).filter((f) => f.type.startsWith('image/'));
    if (imgs.length > 0) {
      onUploadFiles(imgs);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const formatDate = (ts: number) =>
    new Date(ts).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });

  const handleNewFolder = () => {
    const name = window.prompt(t.folderNamePrompt, '');
    if (name && name.trim()) {
      onCreateFolder(name.trim());
    }
  };

  return (
    <main
      className="library-page"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Compact vFlat Top Bar inside active folder OR hero when at root */}
      {activeFolder ? (
        <section className="folder-breadcrumb-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onSelectFolder(null)}
              id="folder-back-btn"
            >
              <ArrowLeft size={15} />
              <span>{t.library}</span>
            </button>
            <h1 className="folder-page-title">
              <Folder size={20} color="#0f766e" />
              <span>{activeFolder.name}</span>
            </h1>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const next = window.prompt(t.renameFolderPrompt, activeFolder.name);
                if (next && next.trim()) onRenameFolder(activeFolder.id, next.trim());
              }}
            >
              <Pencil size={14} />
              <span>{t.rename}</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onStartCamera}
            >
              <Camera size={15} />
              <span>{t.scanCamera}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>{t.uploadPhotos}</span>
            </button>
          </div>
        </section>
      ) : (
        <section className={`library-hero ${isDragging ? 'drag-over' : ''}`}>
          <div className="hero-copy">
            <h1 className="hero-heading-text">{t.heroTitle}</h1>
            <p className="hero-desc-text">{t.heroSubtitle}</p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={onStartCamera}
                id="hero-camera-btn"
              >
                <Camera size={19} />
                {t.scanCamera}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={() => fileInputRef.current?.click()}
                id="hero-upload-btn"
              >
                <Upload size={18} />
                {t.uploadPhotos}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={handleNewFolder}
                id="hero-new-folder-btn"
              >
                <FolderPlus size={18} />
                {t.newFolder}
              </button>
            </div>
            <div className="sample-strip">
              <button
                type="button"
                className="link-chip"
                onClick={onTrySingleSample}
                id="try-sample-single-btn"
              >
                <Sparkles size={13} />
                {t.trySample}
              </button>
              <button
                type="button"
                className="link-chip"
                onClick={onTryBookSample}
                id="try-sample-book-btn"
              >
                <BookOpen size={13} />
                {t.tryBookSample}
              </button>
            </div>
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="mini-sheet-stack">
              <div className="mini-sheet mini-sheet-back">
                <div className="mini-line title" />
                <div className="mini-line" />
                <div className="mini-line" />
                <div className="mini-line short" />
                <div className="mini-line" />
                <div className="mini-line" />
                <div className="mini-line short" />
              </div>
              <div className="mini-sheet mini-sheet-front">
                <div className="mini-scan-beam" />
                <div className="mini-line title" />
                <div className="mini-line" />
                <div className="mini-line short" />
                <div className="mini-line" />
                <div className="mini-line" />
                <div className="mini-line" />
                <div className="mini-line short" />
                <div className="mini-line" />
              </div>
            </div>
          </div>
        </section>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Folders Grid (root level only when not searching) */}
      {!activeFolder && !qLower && folders.length > 0 && (
        <section>
          <div className="section-bar" style={{ marginBottom: 12 }}>
            <h2>{t.foldersTitle}</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleNewFolder}
            >
              <FolderPlus size={15} />
              <span>{t.newFolder}</span>
            </button>
          </div>
          <div className="folder-grid">
            {folders.map((folder) => {
              const docsInFolder = documents.filter((d) => d.folderId === folder.id);
              const totalPages = docsInFolder.reduce((s, d) => s + d.pageCount, 0);
              const cover = docsInFolder.find((d) => d.coverThumbnail)?.coverThumbnail;
              return (
                <article
                  key={folder.id}
                  className="folder-card"
                  onClick={() => onSelectFolder(folder.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSelectFolder(folder.id);
                  }}
                >
                  <div className="folder-card-thumb">
                    {cover ? (
                      <img src={cover} alt="" />
                    ) : (
                      <Folder size={28} color="#0f766e" />
                    )}
                  </div>
                  <div className="folder-card-info">
                    <h3>{folder.name}</h3>
                    <span>
                      {docsInFolder.length} dok · {t.pagesCount(totalPages)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon btn-sm"
                    title={t.delete}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(t.confirmDeleteFolder)) {
                        onDeleteFolder(folder.id);
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Documents Grid */}
      <section>
        <div className="section-bar" style={{ marginBottom: 14 }}>
          <h2>{activeFolder ? activeFolder.name : t.recentDocs}</h2>
          {documents.length > 0 && (
            <div className="search-box">
              <Search size={16} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                id="library-search-input"
              />
            </div>
          )}
        </div>

        {filteredDocs.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <FileText size={26} />
            </div>
            <h3>{activeFolder ? t.folderEmptyTitle : t.emptyTitle}</h3>
            <p>{activeFolder ? t.folderEmptyDesc : t.emptyDesc}</p>
            <div className="empty-actions">
              {!activeFolder && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={onTrySingleSample}
                  id="empty-sample-btn"
                >
                  <Sparkles size={15} />
                  {t.trySample}
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onStartCamera}
              >
                <Camera size={15} />
                {t.scanCamera}
              </button>
            </div>
          </div>
        ) : (
          <div className="doc-grid">
            {filteredDocs.map((doc) => {
              const allDone = doc.pageCount > 0 && doc.ocrCompletedCount === doc.pageCount;
              return (
                <article
                  key={doc.id}
                  className="doc-card"
                  onClick={() => onOpenDoc(doc.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenDoc(doc.id);
                    }
                  }}
                >
                  <div className="doc-thumb-wrap">
                    {doc.coverThumbnail ? (
                      <img src={doc.coverThumbnail} alt={doc.title} loading="lazy" />
                    ) : (
                      <FileText size={32} color="#94a3b8" />
                    )}
                    <span className="doc-thumb-badge">{t.pagesCount(doc.pageCount)}</span>
                  </div>
                  <div className="doc-card-body">
                    <div className="doc-card-title-row">
                      <h3 className="doc-card-title">{doc.title}</h3>
                      <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          title={t.moveToFolder}
                          aria-label={t.moveToFolder}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMoveDocId(doc.id);
                          }}
                        >
                          <FolderInput size={14} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          title={t.delete}
                          aria-label={t.delete}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm(t.confirmDeleteDoc)) {
                              onDeleteDoc(doc.id);
                            }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="doc-card-meta">
                      <span>{formatDate(doc.updatedAt)}</span>
                      <span className={`ocr-pill ${allDone ? 'done' : ''}`}>
                        {allDone && <CheckCircle2 size={11} />}
                        {t.ocrDoneRatio(doc.ocrCompletedCount, doc.pageCount)}
                      </span>
                    </div>
                    {textMatches[doc.id] && (
                      <div className="search-snippet">
                        <strong>{t.matchedPage(textMatches[doc.id].pageOrder)}:</strong>{' '}
                        {textMatches[doc.id].snippet}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Move-to-Folder Modal */}
      {moveDocId && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoveDocId(null);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 380 }}>
            <div className="modal-header">
              <h2>{t.moveToFolder}</h2>
            </div>
            <div className="modal-body" style={{ gap: 8 }}>
              <button
                type="button"
                className="folder-pick-row"
                onClick={() => {
                  onMoveDocToFolder(moveDocId, null);
                  setMoveDocId(null);
                }}
              >
                <FileText size={17} color="#64748b" />
                <span>{t.noFolderOption}</span>
              </button>
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="folder-pick-row"
                  onClick={() => {
                    onMoveDocToFolder(moveDocId, f.id);
                    setMoveDocId(null);
                  }}
                >
                  <Folder size={17} color="#0f766e" />
                  <span>{f.name}</span>
                </button>
              ))}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 6 }}
                onClick={() => {
                  const name = window.prompt(t.folderNamePrompt, '');
                  if (name && name.trim()) {
                    onCreateFolder(name.trim());
                  }
                }}
              >
                <FolderPlus size={15} />
                <span>{t.newFolder}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className="camera-fab"
        onClick={onStartCamera}
        aria-label={t.scanCamera}
        id="library-camera-fab"
      >
        <Camera size={26} />
      </button>
    </main>
  );
};
