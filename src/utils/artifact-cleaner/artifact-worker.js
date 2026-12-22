import { processArtifactRgba } from './artifact-cleaner-core.js';

self.onmessage = (event) => {
  const { id, buffer, width, height, method, level } = event.data || {};
  const startedAt = performance.now();
  try {
    const rgba = new Uint8ClampedArray(buffer);
    const result = processArtifactRgba(rgba, width, height, {
      method,
      level,
      onProgress: (percent, message) => {
        self.postMessage({
          type: 'progress',
          id,
          percent: Math.max(0, Math.min(100, Math.round(percent))),
          message,
        });
      },
    });
    const outBuffer = result.rgba.buffer;
    self.postMessage(
      {
        type: 'done',
        id,
        buffer: outBuffer,
        width: result.width,
        height: result.height,
        summary: result.summary,
        elapsedMs: Math.round(performance.now() - startedAt),
      },
      [outBuffer],
    );
  } catch (error) {
    self.postMessage({
      type: 'error',
      id,
      error: error?.message || String(error),
    });
  }
};
