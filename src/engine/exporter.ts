import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  TextRun,
} from 'docx';
import { saveAs } from 'file-saver';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import type { PdfQuality, ScanDocument, ScanPage } from '../types';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function saveBlobFile(blob: Blob, filename: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    saveAs(blob, filename);
    return;
  }

  const base64Data = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path: filename,
    data: base64Data,
    directory: Directory.Cache,
    recursive: true,
  });

  await Share.share({
    title: filename,
    files: [written.uri],
    dialogTitle: filename,
  });
}

function safeFileName(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[^\p{L}\p{N}\-_ ]+/gu, '')
    .replace(/\s+/g, '_');
  return cleaned || 'dokument_skanuar';
}

export function buildMergedText(pages: ScanPage[], includeMarkers = true): string {
  return pages
    .map((p, idx) => {
      const text = p.ocrText.trim();
      if (!includeMarkers) return text;
      const header = `--- Faqja ${idx + 1} ---`;
      return text ? `${header}\n${text}` : `${header}\n[Pa tekst OCR]`;
    })
    .join('\n\n');
}

export async function exportAsTxt(doc: ScanDocument, pages: ScanPage[]): Promise<void> {
  const content = buildMergedText(pages, pages.length > 1);
  // Prepend UTF-8 BOM so Windows Notepad & Excel read ë, ç, and Cyrillic flawlessly
  const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
  await saveBlobFile(blob, `${safeFileName(doc.title)}.txt`);
}

export async function exportSinglePageTxt(
  doc: ScanDocument,
  page: ScanPage,
  pageIndex: number
): Promise<void> {
  const blob = new Blob(['\uFEFF' + page.ocrText.trim()], {
    type: 'text/plain;charset=utf-8',
  });
  await saveBlobFile(blob, `${safeFileName(doc.title)}_faqja_${pageIndex + 1}.txt`);
}

export async function exportAsMarkdown(doc: ScanDocument, pages: ScanPage[]): Promise<void> {
  const parts: string[] = [`# ${doc.title}`, ''];
  pages.forEach((p, idx) => {
    if (pages.length > 1) {
      parts.push(`## Faqja ${idx + 1}`, '');
    }
    parts.push(p.ocrText.trim() || '*[Pa tekst OCR]*', '');
    if (idx < pages.length - 1) parts.push('---', '');
  });
  const blob = new Blob([parts.join('\n')], { type: 'text/markdown;charset=utf-8' });
  await saveBlobFile(blob, `${safeFileName(doc.title)}.md`);
}

export async function exportAsDocx(doc: ScanDocument, pages: ScanPage[]): Promise<void> {
  const children: Paragraph[] = [
    new Paragraph({
      text: doc.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 280 },
    }),
  ];

  pages.forEach((page, pIdx) => {
    if (pages.length > 1) {
      children.push(
        new Paragraph({
          text: `Faqja ${pIdx + 1}`,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 120, after: 160 },
        })
      );
    }

    const blocks = (page.ocrText || '').trim().split(/\n{2,}/);
    if (blocks.length === 1 && !blocks[0]) {
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: '[Pa tekst OCR]',
              italics: true,
              color: '666666',
            }),
          ],
        })
      );
    } else {
      for (const block of blocks) {
        const lines = block.split('\n');
        const runs: TextRun[] = [];
        lines.forEach((line, lIdx) => {
          runs.push(
            new TextRun({
              text: line,
              font: 'Calibri',
              size: 22, // 11pt
              break: lIdx > 0 ? 1 : 0,
            })
          );
        });
        children.push(
          new Paragraph({
            children: runs,
            spacing: { after: 160, line: 276 },
          })
        );
      }
    }

    if (pIdx < pages.length - 1) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }
  });

  const wordDoc = new Document({
    title: doc.title,
    creator: 'SkanoOCR',
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(wordDoc);
  await saveBlobFile(blob, `${safeFileName(doc.title)}.docx`);
}

function isMostlyLatin1(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 255) return false;
  }
  return true;
}

async function recompressDataUrl(
  dataUrl: string,
  quality: PdfQuality
): Promise<{ dataUrl: string; blob: Blob }> {
  const qMap: Record<PdfQuality, { maxW: number; jpeg: number }> = {
    low: { maxW: 960, jpeg: 0.58 },
    medium: { maxW: 1500, jpeg: 0.78 },
    high: { maxW: 2400, jpeg: 0.92 },
  };
  const cfg = qMap[quality];
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = dataUrl;
  });
  const scale = Math.min(1, cfg.maxW / Math.max(1, img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  const outUrl = c.toDataURL('image/jpeg', cfg.jpeg);
  const blob = await new Promise<Blob>((resolve) =>
    c.toBlob((b) => resolve(b || new Blob()), 'image/jpeg', cfg.jpeg)
  );
  return { dataUrl: outUrl, blob };
}

export async function exportSingleJpg(
  doc: ScanDocument,
  page: ScanPage,
  pageNumber: number,
  quality: PdfQuality = 'high'
): Promise<void> {
  const { blob } = await recompressDataUrl(page.processedDataUrl, quality);
  await saveBlobFile(blob, `${safeFileName(doc.title)}_faqja_${pageNumber}.jpg`);
}

export async function exportAsJpgZip(
  doc: ScanDocument,
  pages: ScanPage[],
  quality: PdfQuality = 'high'
): Promise<void> {
  const zip = new JSZip();
  const base = safeFileName(doc.title);
  for (let i = 0; i < pages.length; i++) {
    const { blob } = await recompressDataUrl(pages[i].processedDataUrl, quality);
    const num = String(i + 1).padStart(3, '0');
    zip.file(`${base}_${num}.jpg`, blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  await saveBlobFile(zipBlob, `${base}_jpg.zip`);
}

/**
 * Generates a PDF in one of three modes:
 * - 'searchable': Full-bleed cleaned scan image + invisible positioned OCR text layer (vFlat style)
 * - 'image': Crisp multi-page scanned image PDF
 * - 'text': Clean printable text-only PDF
 */
export async function exportAsPdf(
  doc: ScanDocument,
  pages: ScanPage[],
  mode: 'searchable' | 'image' | 'text',
  quality: PdfQuality = 'medium'
): Promise<{ cyrillicWarning: boolean }> {
  const merged = pages.map((p) => p.ocrText).join(' ');
  const hasNonLatin1 = !isMostlyLatin1(merged);
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  if (mode === 'text') {
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 18;
    const maxW = pageW - margin * 2;
    let y = margin + 4;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(16);
    pdf.text(doc.title, margin, y);
    y += 10;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);

    pages.forEach((p, idx) => {
      if (idx > 0) {
        pdf.addPage();
        y = margin;
      }
      if (pages.length > 1) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.setTextColor(100);
        pdf.text(`Faqja ${idx + 1}`, margin, y);
        pdf.setTextColor(20);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(11);
        y += 7;
      }
      const raw = p.ocrText.trim() || '[Pa tekst OCR]';
      const lines = pdf.splitTextToSize(raw, maxW);
      for (const line of lines) {
        if (y > pageH - margin) {
          pdf.addPage();
          y = margin;
        }
        pdf.text(line, margin, y);
        y += 5.8;
      }
    });

    await saveBlobFile(pdf.output('blob'), `${safeFileName(doc.title)}.pdf`);
    return { cyrillicWarning: hasNonLatin1 };
  }

  // Image or Searchable PDF (image + invisible OCR text layer)
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const isLandscape = page.width > page.height;
    if (i > 0) {
      pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
    } else if (isLandscape) {
      pdf.deletePage(1);
      pdf.addPage('a4', 'landscape');
    }

    const pdfW = pdf.internal.pageSize.getWidth();
    const pdfH = pdf.internal.pageSize.getHeight();
    const imgRatio = page.width / Math.max(1, page.height);
    const pageRatio = pdfW / pdfH;

    let drawW = pdfW;
    let drawH = pdfH;
    let offsetX = 0;
    let offsetY = 0;

    if (imgRatio > pageRatio) {
      drawW = pdfW;
      drawH = pdfW / imgRatio;
      offsetY = (pdfH - drawH) / 2;
    } else {
      drawH = pdfH;
      drawW = pdfH * imgRatio;
      offsetX = (pdfW - drawW) / 2;
    }

    const { dataUrl: compressedUrl } =
      quality === 'high'
        ? { dataUrl: page.processedDataUrl }
        : await recompressDataUrl(page.processedDataUrl, quality);

    pdf.addImage(compressedUrl, 'JPEG', offsetX, offsetY, drawW, drawH, undefined, 'FAST');

    if (mode === 'searchable' && page.ocrText.trim()) {
      const scaleX = drawW / Math.max(1, page.width);
      const scaleY = drawH / Math.max(1, page.height);

      // Invisible text layer (PDF render mode 3 = neither fill nor stroke)
      pdf.setFont('helvetica', 'normal');
      if (page.ocrWords.length > 0 && !hasNonLatin1) {
        for (const w of page.ocrWords) {
          const x = offsetX + w.bbox.x0 * scaleX;
          const hMm = Math.max(1.5, (w.bbox.y1 - w.bbox.y0) * scaleY);
          const y = offsetY + w.bbox.y1 * scaleY;
          const fontSizePt = Math.max(4, Math.min(48, hMm * 2.5));
          pdf.setFontSize(fontSizePt);
          pdf.text(w.text, x, y, { renderingMode: 'invisible' });
        }
      } else if (!hasNonLatin1) {
        pdf.setFontSize(9);
        const lines = pdf.splitTextToSize(page.ocrText.trim(), drawW - 10);
        let ty = offsetY + 8;
        for (const line of lines) {
          if (ty > offsetY + drawH - 4) break;
          pdf.text(line, offsetX + 5, ty, { renderingMode: 'invisible' });
          ty += 4.2;
        }
      }
    }
  }

  const suffix = mode === 'searchable' ? '_searchable' : '_skan';
  await saveBlobFile(pdf.output('blob'), `${safeFileName(doc.title)}${suffix}.pdf`);
  return { cyrillicWarning: mode === 'searchable' && hasNonLatin1 };
}
