/**
 * Media storage — `project-media` bucket (public read).
 */

import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from './supabase.js';
import { buildStorageObjectPath } from '../utils/media-files.js';

const BUCKET = 'project-media';

// Media storage intentionally uses the legacy NavMe 2.0 project, while all
// database/access/POI data continues to use NavMe 2.1's Supabase project.
const STORAGE_URL = String(import.meta.env.VITE_STORAGE_SUPABASE_URL ?? '').trim();
const STORAGE_KEY = String(import.meta.env.VITE_STORAGE_SUPABASE_ANON_KEY ?? '').trim();
function storageUrl() { return STORAGE_URL || getSupabaseUrl(); }
function storageKey() { return STORAGE_KEY || getSupabaseAnonKey(); }

function ensureConfig() {
  if (!storageUrl() || !storageKey() || (!isSupabaseConfigured() && !STORAGE_URL)) {
    throw new Error('Database connection is not configured.');
  }
}

function storageHeaders(contentType) {
  const key = storageKey();
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': contentType,
  };
}

/**
 * @param {string} objectPath
 */
export function getPublicMediaUrl(objectPath) {
  const base = storageUrl().replace(/\/$/, '');
  const encoded = objectPath.split('/').map((s) => encodeURIComponent(s)).join('/');
  return `${base}/storage/v1/object/public/${BUCKET}/${encoded}`;
}

/**
 * @param {File} file
 * @param {string} poiType
 * @param {'image'|'video'|'model'|'splat'|'navmesh'} mediaType
 * @param {{ onProgress?: (pct: number) => void }} [opts]
 */
export async function uploadProjectMedia(file, poiType, mediaType, opts = {}) {
  ensureConfig();
  const objectPath = buildStorageObjectPath(poiType, mediaType, file.name);
  const url = `${storageUrl().replace(/\/$/, '')}/storage/v1/object/${BUCKET}/${objectPath}`;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  // XHR gives upload progress for large .ply batches (fetch body progress is limited).
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    const headers = storageHeaders(file.type || 'application/octet-stream');
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.setRequestHeader('x-upsert', 'true');

    xhr.upload.onprogress = (ev) => {
      if (!onProgress || !ev.lengthComputable || ev.total <= 0) return;
      onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
        return;
      }
      let detail = xhr.responseText || xhr.statusText;
      if (xhr.status === 400 && /bucket not found/i.test(detail)) {
        reject(new Error('Supabase Storage bucket "project-media" is missing. Create that bucket in the configured Supabase project, then retry.'));
        return;
      }
      try {
        const parsed = JSON.parse(xhr.responseText);
        detail = parsed?.message || parsed?.error || detail;
        if (String(parsed?.statusCode) === '413' || /too large|EntityTooLarge/i.test(detail)) {
          const sizeMb = file?.size ? (file.size / (1024 * 1024)).toFixed(1) : '?';
          reject(
            new Error(
              `File too large (${sizeMb} MB). Storage limit is now raised — retry upload. If it still fails, use a smaller .ply or split the cloud.`,
            ),
          );
          return;
        }
      } catch {
        /* keep detail */
      }
      reject(new Error(`Storage upload ${xhr.status}: ${detail}`));
    };

    xhr.onerror = () => reject(new Error('Storage upload network error'));
    xhr.onabort = () => reject(new Error('Storage upload aborted'));
    xhr.send(file);
  });

  return {
    objectPath,
    publicUrl: getPublicMediaUrl(objectPath),
  };
}

/**
 * Gzip a Recast navmesh before storage when the browser supports the native
 * CompressionStream API. The returned File keeps the original .navmesh name;
 * callers persist `metadata.compression = "gzip"` so loaders can transparently
 * decompress it. Older browsers simply receive the original file.
 */
export async function compressNavmeshFile(file) {
  if (!file || typeof CompressionStream !== 'function') {
    return { file, compressed: false };
  }
  try {
    const source = await file.arrayBuffer();
    const stream = new Blob([source]).stream().pipeThrough(new CompressionStream('gzip'));
    const compressed = await new Response(stream).blob();
    if (!compressed.size || compressed.size >= file.size) return { file, compressed: false };
    return {
      file: new File([compressed], file.name, { type: 'application/gzip', lastModified: file.lastModified }),
      compressed: true,
      originalBytes: file.size,
      compressedBytes: compressed.size,
    };
  } catch (_) {
    return { file, compressed: false };
  }
}

/**
 * @param {string} objectPath
 */
export async function deleteProjectMediaFile(objectPath) {
  if (!objectPath) return;
  ensureConfig();
  const base = storageUrl().replace(/\/$/, '');
  const encoded = objectPath.split('/').map((s) => encodeURIComponent(s)).join('/');
  const url = `${base}/storage/v1/object/${BUCKET}/${encoded}`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      apikey: storageKey(),
      Authorization: `Bearer ${storageKey()}`,
    },
  });

  if (!res.ok) {
    throw new Error(`Could not delete file from storage (${res.status})`);
  }
}
