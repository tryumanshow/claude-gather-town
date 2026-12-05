/** The map's background picture: kept in IndexedDB so it survives restarts, and handed to the game scene. */

/** Longest side of a stored picture, in pixels; larger uploads are shrunk to this. */
export const MAX_SIDE = 2048;

/** Position and size that make an image cover a `width` x `height` area centred on (width/2, height/2). */
export function coverRect(imageWidth: number, imageHeight: number, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.max(width / imageWidth, height / imageHeight);
  return { x: width / 2, y: height / 2, width: imageWidth * scale, height: imageHeight * scale };
}

/** The size to store a picture at: shrunk so its longest side is at most `max`. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

const DB = 'gather';
const STORE = 'background';
const KEY = 'map';

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = work(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadBackground(): Promise<string | null> {
  const value = await transact<unknown>('readonly', (s) => s.get(KEY));
  return typeof value === 'string' ? value : null;
}

export async function saveBackground(dataUrl: string | null): Promise<void> {
  if (dataUrl) await transact<IDBValidKey>('readwrite', (s) => s.put(dataUrl, KEY));
  else await transact<undefined>('readwrite', (s) => s.delete(KEY));
}

/** A picked image file as a JPEG data URL, shrunk to MAX_SIDE. */
export async function imageFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const size = fitWithin(bitmap.width, bitmap.height, MAX_SIDE);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height);
  return canvas.toDataURL('image/jpeg', 0.88);
}

let current: string | null = null;
const listeners = new Set<(dataUrl: string | null) => void>();

/** Shows `dataUrl` (or the drawn grounds for null) on the map. */
export function publishBackground(dataUrl: string | null): void {
  current = dataUrl;
  for (const listener of listeners) listener(dataUrl);
}

export function subscribeBackground(listener: (dataUrl: string | null) => void): () => void {
  listeners.add(listener);
  listener(current);
  return () => listeners.delete(listener);
}

/** What surrounds the office when no picture is uploaded. */
export type MapTheme = 'office' | 'garden';
export const MAP_THEMES: ReadonlyArray<{ id: MapTheme; label: string }> = [
  { id: 'office', label: 'Office floor' },
  { id: 'garden', label: 'Night garden' },
];
const THEME_KEY = 'gather.mapTheme';

export function savedTheme(): MapTheme {
  return localStorage.getItem(THEME_KEY) === 'garden' ? 'garden' : 'office';
}

let theme: MapTheme | null = null;
const themeListeners = new Set<(theme: MapTheme) => void>();

export function publishTheme(next: MapTheme): void {
  theme = next;
  localStorage.setItem(THEME_KEY, next);
  for (const listener of themeListeners) listener(next);
}

export function subscribeTheme(listener: (theme: MapTheme) => void): () => void {
  themeListeners.add(listener);
  listener(theme ?? savedTheme());
  return () => themeListeners.delete(listener);
}
