import React, { useState } from 'react';
import {
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Loader2,
  ScanText,
  Share2,
  X,
} from 'lucide-react';
import {
  buildMergedText,
  exportAsDocx,
  exportAsJpgZip,
  exportAsMarkdown,
  exportAsPdf,
  exportAsTxt,
  exportSingleJpg,
} from '../engine/exporter';
import type { TranslationDict } from '../i18n';
import type { PdfQuality, ScanDocument, ScanPage } from '../types';

interface ExportModalProps {
  t: TranslationDict;
  doc: ScanDocument;
  pages: ScanPage[]; // Either selected pages or all pages
  isSelection: boolean;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  t,
  doc,
  pages,
  isSelection,
  onToast,
  onClose,
}) => {
  const [quality, setQuality] = useState<PdfQuality>('medium');
  const [busy, setBusy] = useState<string | null>(null);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      onClose();
    } catch (err) {
      console.error(err);
      onToast(err instanceof Error ? err.message.slice(0, 80) : 'Export error');
    } finally {
      setBusy(null);
    }
  };

  const handleShareText = async () => {
    const text = buildMergedText(pages, pages.length > 1);
    if (navigator.share) {
      try {
        await navigator.share({ title: doc.title, text });
      } catch {
        // canceled
      }
    } else {
      await navigator.clipboard.writeText(text).catch(() => {});
      onToast(t.copied);
    }
    onClose();
  };

  const qualities: { id: PdfQuality; label: string }[] = [
    { id: 'low', label: t.qualityLow },
    { id: 'medium', label: t.qualityMedium },
    { id: 'high', label: t.qualityHigh },
  ];

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="modal-card export-modal" role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h2>{t.exportSheetTitle}</h2>
            <p>
              {isSelection ? t.exportScopeSelected(pages.length) : t.exportScopeAll(pages.length)}
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} disabled={Boolean(busy)}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ gap: 14 }}>
          <div className="field-group">
            <label>{t.pdfQualityLabel}</label>
            <div className="quality-pills" role="group">
              {qualities.map((q) => (
                <button
                  key={q.id}
                  type="button"
                  className={`quality-pill ${quality === q.id ? 'active' : ''}`}
                  onClick={() => setQuality(q.id)}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          <div className="export-grid">
            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              id="export-modal-pdf-image"
              onClick={() =>
                runAction('pdf-img', async () => {
                  await exportAsPdf(doc, pages, 'image', quality);
                })
              }
            >
              <span className="export-tile-icon red">
                {busy === 'pdf-img' ? <Loader2 size={20} className="spin" /> : <FileText size={20} />}
              </span>
              <strong>PDF</strong>
              <span>{t.exportPdfImage}</span>
            </button>

            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              id="export-modal-pdf-searchable"
              onClick={() =>
                runAction('pdf-search', async () => {
                  const { cyrillicWarning } = await exportAsPdf(doc, pages, 'searchable', quality);
                  if (cyrillicWarning) onToast(t.cyrillicPdfNotice);
                })
              }
            >
              <span className="export-tile-icon teal">
                {busy === 'pdf-search' ? <Loader2 size={20} className="spin" /> : <ScanText size={20} />}
              </span>
              <strong>PDF + OCR</strong>
              <span>{t.exportPdfSearchable}</span>
            </button>

            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              id="export-modal-jpg-zip"
              onClick={() =>
                runAction('jpg', async () => {
                  if (pages.length === 1) {
                    await exportSingleJpg(doc, pages[0], pages[0].order + 1, quality);
                  } else {
                    await exportAsJpgZip(doc, pages, quality);
                  }
                })
              }
            >
              <span className="export-tile-icon amber">
                {busy === 'jpg' ? (
                  <Loader2 size={20} className="spin" />
                ) : pages.length === 1 ? (
                  <FileImage size={20} />
                ) : (
                  <FileArchive size={20} />
                )}
              </span>
              <strong>{pages.length === 1 ? 'JPG' : 'ZIP (JPG)'}</strong>
              <span>{pages.length === 1 ? t.exportJpgSingle : t.exportJpgZip}</span>
            </button>

            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              id="export-modal-docx"
              onClick={() =>
                runAction('docx', async () => {
                  await exportAsDocx(doc, pages);
                })
              }
            >
              <span className="export-tile-icon blue">
                {busy === 'docx' ? <Loader2 size={20} className="spin" /> : <FileText size={20} />}
              </span>
              <strong>Word</strong>
              <span>.DOCX</span>
            </button>

            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              id="export-modal-txt"
              onClick={() =>
                runAction('txt', async () => {
                  await exportAsTxt(doc, pages);
                })
              }
            >
              <span className="export-tile-icon slate">
                {busy === 'txt' ? <Loader2 size={20} className="spin" /> : <FileText size={20} />}
              </span>
              <strong>TXT</strong>
              <span>UTF-8 (.TXT)</span>
            </button>

            <button
              type="button"
              className="export-tile"
              disabled={Boolean(busy)}
              onClick={() =>
                runAction('md', async () => {
                  await exportAsMarkdown(doc, pages);
                })
              }
            >
              <span className="export-tile-icon slate">
                {busy === 'md' ? <Loader2 size={20} className="spin" /> : <FileCode size={20} />}
              </span>
              <strong>Markdown</strong>
              <span>.MD</span>
            </button>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            style={{ width: '100%' }}
            onClick={handleShareText}
          >
            <Share2 size={16} />
            {t.shareText}
          </button>
        </div>
      </div>
    </div>
  );
};
