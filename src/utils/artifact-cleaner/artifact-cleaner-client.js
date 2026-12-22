/**
 * High-level browser client for artifact-cleaner-core.js + artifact-worker.js.
 * Designed for drop-in use inside Vite / React / Vue / Vanilla static sites
 * (including GitHub Pages subpath deployments such as /poster-generator/).
 *
 * Key guarantees:
 *   - Serialized queue (concurrency = 1): safe for batch-generated 4K posters,
 *     prevents browser tab OOM crashes on desktop & mobile PWA.
 *   - Accepts Blob, File, data URL, blob URL, or CORS-enabled image URL.
 *   - Returns lossless PNG Blob + dataUrl + metadata without mutating source.
 */

import { processArtifactRgba } from './artifact-cleaner-core.js';

const MAX_SAFE_PIXELS_DESKTOP = 64_000_000;
const MAX_SAFE_PIXELS_MOBILE = 16_000_000;

let sharedWorker = null;
let jobSeq = 0;
let queueTail = Promise.resolve();

function isMobileBrowser() {
  return typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
}

function getWorker() {
  if (sharedWorker) return sharedWorker;
  if (typeof Worker === 'undefined') return null;
  try {
    sharedWorker = new Worker(new URL('./artifact-worker.js', import.meta.url), { type: 'module' });
    return sharedWorker;
  } catch {
    return null;
  }
}

export function disposeArtifactWorker() {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
}

async function resolveInputBlob(input) {
  if (input instanceof Blob) return input;
  if (typeof input === 'string' && input.trim()) {
    const resp = await fetch(input);
    if (!resp.ok) throw new Error(`读取原图失败（HTTP ${resp.status}）`);
    return resp.blob();
  }
  throw new Error('不支持的图片输入类型，请传入 Blob / File / Data URL / 图片链接');
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('PNG 编码为 Data URL 失败'));
    reader.readAsDataURL(blob);
  });
}

function runWorkerJob(rgba, width, height, { method, level, onProgress }) {
  const worker = getWorker();
  if (!worker) {
    const t0 = performance.now();
    const res = processArtifactRgba(rgba, width, height, { method, level, onProgress });
    return Promise.resolve({
      rgba: res.rgba,
      width: res.width,
      height: res.height,
      summary: res.summary,
      elapsedMs: Math.round(performance.now() - t0),
    });
  }

  return new Promise((resolve, reject) => {
    const id = ++jobSeq;
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };
    const onMessage = (event) => {
      const msg = event.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.percent, msg.message);
      } else if (msg.type === 'done') {
        cleanup();
        resolve({
          rgba: new Uint8ClampedArray(msg.buffer),
          width: msg.width,
          height: msg.height,
          summary: msg.summary,
          elapsedMs: msg.elapsedMs,
        });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.error || '去伪影处理失败'));
      }
    };
    const onError = (err) => {
      cleanup();
      disposeArtifactWorker();
      reject(new Error(err?.message || 'Web Worker 运行异常'));
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    // getImageData owns this buffer; transfer it without a second full-size copy.
    try {
      worker.postMessage({ id, buffer: rgba.buffer, width, height, method, level }, [rgba.buffer]);
    } catch (error) {
      onError(error);
    }
  });
}

async function cleanSingleImage(input, options = {}) {
  const method = options.method || 'edge';
  const level = options.level || 'standard';
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const includeDataUrl = options.includeDataUrl !== false;

  onProgress?.(1, '正在解码图片');
  const blob = await resolveInputBlob(input);
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;

  const limit = options.maxPixels || (isMobileBrowser() ? MAX_SAFE_PIXELS_MOBILE : MAX_SAFE_PIXELS_DESKTOP);
  if (width * height > limit) {
    bitmap.close();
    throw new Error(`图片像素过大（${width}×${height}），超过当前设备安全上限（${Math.round(limit / 1e6)}MP）`);
  }

  const canvas = document.createElement('canvas');
  let processed, outBlob;
  try {
    let ctx;
    try {
      canvas.width = width;
      canvas.height = height;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('无法分配画布，请减小图片尺寸');
      ctx.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    const srcRgba = ctx.getImageData(0, 0, width, height).data;
    processed = await runWorkerJob(srcRgba, width, height, { method, level, onProgress });
    ctx.putImageData(new ImageData(processed.rgba, processed.width, processed.height), 0, 0);
    outBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('导出 PNG 失败'))), 'image/png');
    });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  const dataUrl = includeDataUrl ? await blobToDataUrl(outBlob) : '';
  return {
    blob: outBlob,
    dataUrl,
    width: processed.width,
    height: processed.height,
    summary: processed.summary,
    elapsedMs: processed.elapsedMs,
  };
}

/**
 * Clean a generated poster image in a serialized background queue.
 *
 * @param {Blob|File|string} input - Blob, File, data:image/... URL, blob: URL, or CORS image URL
 * @param {{
 *   method?: 'edge'|'vertical'|'horizontal',
 *   level?: 'gentle'|'standard'|'strong',
 *   includeDataUrl?: boolean,
 *   maxPixels?: number,
 *   onProgress?: (percent: number, message: string) => void,
 * }} options
 * @returns {Promise<{ blob: Blob, dataUrl: string, width: number, height: number, summary: object, elapsedMs: number }>}
 */
export function cleanImageSource(input, options = {}) {
  const run = queueTail.then(() => cleanSingleImage(input, options));
  queueTail = run.catch(() => {});
  return run;
}
