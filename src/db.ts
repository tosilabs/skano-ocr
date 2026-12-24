import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type ScanDocument,
  type ScanFolder,
  type ScanPage,
} from './types';

interface SkanoDbSchema extends DBSchema {
  folders: {
    key: string;
    value: ScanFolder;
    indexes: { 'by-updated': number };
  };
  documents: {
    key: string;
    value: ScanDocument;
    indexes: { 'by-updated': number };
  };
  pages: {
    key: string;
    value: ScanPage;
    indexes: { 'by-doc': string };
  };
}

const DB_NAME = 'skano-ocr-db';
const DB_VERSION = 2;
const SETTINGS_KEY = 'skano-ocr-settings-v1';

let dbPromise: Promise<IDBPDatabase<SkanoDbSchema>> | null = null;

function getDb(): Promise<IDBPDatabase<SkanoDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SkanoDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('folders')) {
          const folderStore = db.createObjectStore('folders', { keyPath: 'id' });
          folderStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('documents')) {
          const docStore = db.createObjectStore('documents', { keyPath: 'id' });
          docStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('pages')) {
          const pageStore = db.createObjectStore('pages', { keyPath: 'id' });
          pageStore.createIndex('by-doc', 'docId');
        }
      },
    });
  }
  return dbPromise;
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ---------- Folders ----------
export async function listFolders(): Promise<ScanFolder[]> {
  const db = await getDb();
  const folders = await db.getAllFromIndex('folders', 'by-updated');
  return folders.reverse();
}

export async function saveFolder(folder: ScanFolder): Promise<void> {
  const db = await getDb();
  await db.put('folders', folder);
}

/**
 * Deletes a folder while keeping all documents inside it safely at root level.
 */
export async function deleteFolder(folderId: string): Promise<void> {
  const db = await getDb();
  const docs = await db.getAll('documents');
  const tx = db.transaction(['folders', 'documents'], 'readwrite');
  for (const d of docs) {
    if (d.folderId === folderId) {
      await tx.objectStore('documents').put({ ...d, folderId: null, updatedAt: Date.now() });
    }
  }
  await tx.objectStore('folders').delete(folderId);
  await tx.done;
}

export async function moveDocumentToFolder(docId: string, folderId: string | null): Promise<void> {
  const db = await getDb();
  const doc = await db.get('documents', docId);
  if (!doc) return;
  await db.put('documents', { ...doc, folderId, updatedAt: Date.now() });
}

// ---------- Documents ----------
export async function listDocuments(): Promise<ScanDocument[]> {
  const db = await getDb();
  const docs = await db.getAllFromIndex('documents', 'by-updated');
  return docs.reverse();
}

export async function getDocument(docId: string): Promise<ScanDocument | undefined> {
  const db = await getDb();
  return db.get('documents', docId);
}

export async function saveDocument(doc: ScanDocument): Promise<void> {
  const db = await getDb();
  await db.put('documents', doc);
}

export async function deleteDocument(docId: string): Promise<void> {
  const db = await getDb();
  const pages = await db.getAllFromIndex('pages', 'by-doc', docId);
  const tx = db.transaction(['documents', 'pages'], 'readwrite');
  for (const p of pages) {
    await tx.objectStore('pages').delete(p.id);
  }
  await tx.objectStore('documents').delete(docId);
  await tx.done;
}

// ---------- Pages ----------
export async function listPages(docId: string): Promise<ScanPage[]> {
  const db = await getDb();
  const pages = await db.getAllFromIndex('pages', 'by-doc', docId);
  return pages.sort((a, b) => a.order - b.order);
}

export async function savePage(page: ScanPage): Promise<void> {
  const db = await getDb();
  await db.put('pages', page);
  await syncDocumentMeta(page.docId);
}

export async function savePages(pages: ScanPage[]): Promise<void> {
  if (pages.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('pages', 'readwrite');
  for (const p of pages) {
    await tx.store.put(p);
  }
  await tx.done;
  const uniqueDocIds = Array.from(new Set(pages.map((p) => p.docId)));
  for (const id of uniqueDocIds) {
    await syncDocumentMeta(id);
  }
}

export async function deletePage(pageId: string, docId: string): Promise<void> {
  const db = await getDb();
  await db.delete('pages', pageId);
  await syncDocumentMeta(docId);
}

export async function deleteMultiplePages(pageIds: string[], docId: string): Promise<void> {
  if (pageIds.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('pages', 'readwrite');
  for (const id of pageIds) {
    await tx.store.delete(id);
  }
  await tx.done;
  await syncDocumentMeta(docId);
}

export async function syncDocumentMeta(docId: string): Promise<ScanDocument | undefined> {
  const db = await getDb();
  const doc = await db.get('documents', docId);
  if (!doc) return undefined;
  const pages = (await db.getAllFromIndex('pages', 'by-doc', docId)).sort(
    (a, b) => a.order - b.order
  );
  const updated: ScanDocument = {
    ...doc,
    pageCount: pages.length,
    coverThumbnail: pages[0]?.thumbnailDataUrl || '',
    ocrCompletedCount: pages.filter((p) => p.ocrText.trim().length > 0).length,
    updatedAt: Date.now(),
  };
  await db.put('documents', updated);
  return updated;
}

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['folders', 'documents', 'pages'], 'readwrite');
  await tx.objectStore('folders').clear();
  await tx.objectStore('pages').clear();
  await tx.objectStore('documents').clear();
  await tx.done;
}

/**
 * Searches extracted OCR text across ALL scanned pages in IndexedDB (vFlat global search).
 */
export async function searchOcrSnippets(
  query: string
): Promise<Record<string, { pageOrder: number; snippet: string }>> {
  const q = query.trim().toLowerCase();
  if (!q) return {};
  const db = await getDb();
  const allPages = await db.getAll('pages');
  const results: Record<string, { pageOrder: number; snippet: string }> = {};

  for (const p of allPages) {
    if (results[p.docId]) continue;
    const text = p.ocrText || '';
    const idx = text.toLowerCase().indexOf(q);
    if (idx >= 0) {
      const start = Math.max(0, idx - 32);
      const end = Math.min(text.length, idx + q.length + 52);
      const snippet =
        (start > 0 ? '…' : '') +
        text.slice(start, end).replace(/\s+/g, ' ').trim() +
        (end < text.length ? '…' : '');
      results[p.docId] = { pageOrder: p.order + 1, snippet };
    }
  }
  return results;
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota failure
  }
}
