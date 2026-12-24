import type { OcrWord } from '../types';

export interface ParsedUnlimitedPage {
  text: string;
  words: OcrWord[];
}

function stripHtmlTable(html: string): string {
  // Convert HTML tables cleanly to readable tab/pipe-separated rows
  return html
    .replace(/<tr[^>]*>/gi, '\n')
    .replace(/<\/tr>/gi, '')
    .replace(/<t[hd][^>]*>/gi, '')
    .replace(/<\/t[hd]>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/ \| \n/g, '\n')
    .replace(/ \| $/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseBbox(rawBbox: string, imgW: number, imgH: number): OcrWord['bbox'] | null {
  const m = rawBbox.match(/\[\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]/);
  if (!m) return null;
  const x0 = Math.max(0, Math.min(1000, Number(m[1]))) / 1000;
  const y0 = Math.max(0, Math.min(1000, Number(m[2]))) / 1000;
  const x1 = Math.max(0, Math.min(1000, Number(m[3]))) / 1000;
  const y1 = Math.max(0, Math.min(1000, Number(m[4]))) / 1000;
  if (x1 <= x0 || y1 <= y0) return null;
  return {
    x0: Math.round(x0 * imgW),
    y0: Math.round(y0 * imgH),
    x1: Math.round(x1 * imgW),
    y1: Math.round(y1 * imgH),
  };
}

/**
 * Parses raw Baidu Unlimited-OCR 2 layout stream format:
 *   <PAGE><BLOCK>title<LEVEL1>[x1,y1,x2,y2]<FORK>Chapter Title
 *   <BLOCK>text[x1,y1,x2,y2]<FORK>Body text...
 *   <BLOCK>cross_table[bbox]<FORK><table>...</table>
 * Falls back cleanly to plain text if the server already returned plain text/Markdown.
 */
export function parseUnlimitedOcrOutput(
  raw: string,
  pageSizes: { width: number; height: number }[]
): ParsedUnlimitedPage[] {
  const hasStructuredTags = /<PAGE>|<BLOCK>|<FORK>/i.test(raw);
  if (!hasStructuredTags) {
    const plain = raw.trim();
    return pageSizes.map((_, i) => ({
      text: i === 0 ? plain : '',
      words: [],
    }));
  }

  // Split on <PAGE>, dropping only the leading empty chunk before the first <PAGE>
  let chunks = raw.split(/<PAGE>/i);
  if (chunks.length > 1 && chunks[0].trim() === '') {
    chunks = chunks.slice(1);
  }

  return pageSizes.map((size, pageIdx) => {
    const chunk = chunks[pageIdx] ?? '';
    if (!chunk.trim()) return { text: '', words: [] };

    const blockParts = chunk.split(/<BLOCK>/i).filter((p) => p.trim().length > 0);
    const lines: string[] = [];
    const words: OcrWord[] = [];

    for (const part of blockParts) {
      const forkIdx = part.search(/<FORK>/i);
      const header = forkIdx >= 0 ? part.slice(0, forkIdx) : '';
      let content = forkIdx >= 0 ? part.slice(forkIdx + 6) : part;

      // Remove stray internal tokens
      content = content
        .replace(/<MERGE>/gi, ' ')
        .replace(/<LEVEL\d+>/gi, '')
        .replace(/<\|.*?\|>/g, '')
        .replace(/<\/?eos>/gi, '')
        .trim();

      const blockTypeMatch = header.match(/^\s*([a-z_]+)/i);
      const blockType = (blockTypeMatch?.[1] || 'text').toLowerCase();

      // Skip pure non-text visual placeholders unless they have text
      if (['image', 'figure', 'chart', 'seal'].includes(blockType) && !content) {
        continue;
      }

      if (/<table/i.test(content)) {
        content = stripHtmlTable(content);
      }

      const bbox = parseBbox(header, size.width, size.height);
      if (content) {
        // Clean stray standalone bbox lines if emitted
        content = content.replace(/^\[\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\]\s*$/gm, '').trim();
      }
      if (!content) continue;

      lines.push(content);
      if (bbox) {
        words.push({
          text: content.slice(0, 60) + (content.length > 60 ? '…' : ''),
          confidence: 98,
          bbox,
        });
      }
    }

    return {
      text: lines.join('\n\n').replace(/\n{3,}/g, '\n\n').trim(),
      words,
    };
  });
}

/**
 * Tests connectivity against an OpenAI-compatible Unlimited-OCR 2 SGLang / vLLM server.
 */
export async function testUnlimitedOcrServer(
  serverUrl: string,
  apiKey?: string
): Promise<{ ok: boolean; status?: number; models?: string[]; error?: string }> {
  const base = serverUrl.trim().replace(/\/+$/, '');
  if (!base) return { ok: false, error: 'Missing URL' };
  const headers: Record<string, string> = {};
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  try {
    const res = await fetch(`${base}/v1/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
    const json = await res.json().catch(() => null);
    const models: string[] = Array.isArray(json?.data)
      ? json.data.map((m: { id?: string }) => m.id).filter(Boolean)
      : [];
    return { ok: true, status: res.status, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}
