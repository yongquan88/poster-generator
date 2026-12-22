/**
 * Pure JavaScript port of clarity_artifacts.py (zero dependencies).
 * Works in Browser Main Thread, Browser Web Worker, and Node.js ESM.
 *
 * Modes:
 *   - 'edge': Separable alpha-aware bilateral filter (preserves crisp text/line edges)
 *   - 'vertical': FFT coherent vertical stripe detector & remover
 *   - 'horizontal': FFT coherent horizontal stripe detector & remover
 *
 * Levels:
 *   - 'gentle'   (sigma=31.0, blend=0.65)
 *   - 'standard' (sigma=44.0, blend=0.88)
 *   - 'strong'   (sigma=62.0, blend=1.00)
 */

export const LEVELS = Object.freeze({
  gentle: Object.freeze({ sigma: 31.0, blend: 0.65 }),
  standard: Object.freeze({ sigma: 44.0, blend: 0.88 }),
  strong: Object.freeze({ sigma: 62.0, blend: 1.0 }),
});

const BILATERAL_OFFSETS = Int32Array.from([
  0, -1, 1,
  -22, -20, -18, -16, -14, -12, -10, -8, -6, -4, -2,
  2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22,
]);

function shiftedIndex(index, offset, length) {
  if (length <= 1) return 0;
  const span = 2 * length - 2;
  let position = (index + offset) % span;
  if (position < 0) position += span;
  return position < span - position ? position : span - position;
}

function roundHalfToEven(value) {
  const f = Math.floor(value);
  const diff = value - f;
  if (diff < 0.5) return f;
  if (diff > 0.5) return f + 1;
  return (f & 1) === 0 ? f : f + 1;
}

function clampByte(value) {
  const r = roundHalfToEven(value);
  return r < 0 ? 0 : r > 255 ? 255 : r;
}

function buildBilateralTables(sigma) {
  const colorDivisor = 2 * sigma * sigma;
  const colorLut = new Float32Array(766);
  for (let d = 0; d <= 765; d += 1) {
    colorLut[d] = Math.exp(-(d * d) / colorDivisor);
  }
  const spatialLut = new Float32Array(BILATERAL_OFFSETS.length);
  for (let i = 0; i < BILATERAL_OFFSETS.length; i += 1) {
    const off = BILATERAL_OFFSETS[i];
    spatialLut[i] = Math.exp(-(off * off) / (2 * 15.0 * 15.0));
  }
  return { colorLut, spatialLut };
}

function bilateralPassHorizontal(source, guide, width, height, colorLut, spatialLut, onProgress, progressBase, progressSpan) {
  const output = new Uint8ClampedArray(source.length);
  const offsetCount = BILATERAL_OFFSETS.length;

  // Precompute shifted column indices for every (offset, x)
  const colMaps = new Array(offsetCount);
  for (let k = 0; k < offsetCount; k += 1) {
    const off = BILATERAL_OFFSETS[k];
    const map = new Int32Array(width);
    for (let x = 0; x < width; x += 1) {
      map[x] = shiftedIndex(x, off, width) * 4;
    }
    colMaps[k] = map;
  }

  const accR = new Float32Array(width);
  const accG = new Float32Array(width);
  const accB = new Float32Array(width);
  const accW = new Float32Array(width);
  const alphaInv = 1.0 / 255.0;

  for (let y = 0; y < height; y += 1) {
    const rowBase = y * width * 4;
    accR.fill(0);
    accG.fill(0);
    accB.fill(0);
    accW.fill(0);

    for (let k = 0; k < offsetCount; k += 1) {
      const spW = spatialLut[k];
      const map = colMaps[k];
      for (let x = 0; x < width; x += 1) {
        const cIdx = rowBase + x * 4;
        const nIdx = rowBase + map[x];
        const na = guide[nIdx + 3];
        if (na === 0) continue;
        let dr = guide[nIdx] - guide[cIdx];
        if (dr < 0) dr = -dr;
        let dg = guide[nIdx + 1] - guide[cIdx + 1];
        if (dg < 0) dg = -dg;
        let db = guide[nIdx + 2] - guide[cIdx + 2];
        if (db < 0) db = -db;
        const w = colorLut[dr + dg + db] * spW * (na * alphaInv);
        accW[x] += w;
        accR[x] += source[nIdx] * w;
        accG[x] += source[nIdx + 1] * w;
        accB[x] += source[nIdx + 2] * w;
      }
    }

    for (let x = 0; x < width; x += 1) {
      const idx = rowBase + x * 4;
      const ga = guide[idx + 3];
      output[idx + 3] = ga;
      if (ga > 0) {
        const denom = accW[x] > 1e-9 ? accW[x] : 1e-9;
        output[idx] = clampByte(accR[x] / denom);
        output[idx + 1] = clampByte(accG[x] / denom);
        output[idx + 2] = clampByte(accB[x] / denom);
      } else {
        output[idx] = source[idx];
        output[idx + 1] = source[idx + 1];
        output[idx + 2] = source[idx + 2];
      }
    }

    if (onProgress && (y === 0 || (y & 63) === 63 || y === height - 1)) {
      onProgress(progressBase + ((y + 1) / height) * progressSpan, '正在处理横向邻域并保留边缘');
    }
  }
  return output;
}

function bilateralPassVertical(source, guide, width, height, colorLut, spatialLut, onProgress, progressBase, progressSpan) {
  const output = new Uint8ClampedArray(source.length);
  const offsetCount = BILATERAL_OFFSETS.length;
  const rowStride = width * 4;
  const accR = new Float32Array(width);
  const accG = new Float32Array(width);
  const accB = new Float32Array(width);
  const accW = new Float32Array(width);
  const alphaInv = 1.0 / 255.0;

  for (let y = 0; y < height; y += 1) {
    const rowBase = y * rowStride;
    accR.fill(0);
    accG.fill(0);
    accB.fill(0);
    accW.fill(0);

    for (let k = 0; k < offsetCount; k += 1) {
      const spW = spatialLut[k];
      const ny = shiftedIndex(y, BILATERAL_OFFSETS[k], height);
      const nRowBase = ny * rowStride;
      for (let x = 0; x < width; x += 1) {
        const off4 = x * 4;
        const cIdx = rowBase + off4;
        const nIdx = nRowBase + off4;
        const na = guide[nIdx + 3];
        if (na === 0) continue;
        let dr = guide[nIdx] - guide[cIdx];
        if (dr < 0) dr = -dr;
        let dg = guide[nIdx + 1] - guide[cIdx + 1];
        if (dg < 0) dg = -dg;
        let db = guide[nIdx + 2] - guide[cIdx + 2];
        if (db < 0) db = -db;
        const w = colorLut[dr + dg + db] * spW * (na * alphaInv);
        accW[x] += w;
        accR[x] += source[nIdx] * w;
        accG[x] += source[nIdx + 1] * w;
        accB[x] += source[nIdx + 2] * w;
      }
    }

    for (let x = 0; x < width; x += 1) {
      const idx = rowBase + x * 4;
      const ga = guide[idx + 3];
      output[idx + 3] = ga;
      if (ga > 0) {
        const denom = accW[x] > 1e-9 ? accW[x] : 1e-9;
        output[idx] = clampByte(accR[x] / denom);
        output[idx + 1] = clampByte(accG[x] / denom);
        output[idx + 2] = clampByte(accB[x] / denom);
      } else {
        output[idx] = source[idx];
        output[idx + 1] = source[idx + 1];
        output[idx + 2] = source[idx + 2];
      }
    }

    if (onProgress && (y === 0 || (y & 63) === 63 || y === height - 1)) {
      onProgress(progressBase + ((y + 1) / height) * progressSpan, '正在处理纵向邻域并保留边缘');
    }
  }
  return output;
}

// --- Arbitrary-length 1D FFT (Cooley-Tukey radix-2 + Bluestein chirp-Z) ---

function fftRadix2(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (sign * 2 * Math.PI) / len;
    const wLenR = Math.cos(ang);
    const wLenI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      for (let j = 0; j < half; j += 1) {
        const uR = re[i + j];
        const uI = im[i + j];
        const vR = re[i + j + half] * wR - im[i + j + half] * wI;
        const vI = re[i + j + half] * wI + im[i + j + half] * wR;
        re[i + j] = uR + vR;
        im[i + j] = uI + vI;
        re[i + j + half] = uR - vR;
        im[i + j + half] = uI - vI;
        const nextWR = wR * wLenR - wI * wLenI;
        wI = wR * wLenI + wI * wLenR;
        wR = nextWR;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i += 1) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

function fftArbitrary(reIn, imIn, inverse = false) {
  const n = reIn.length;
  if (n === 0) return { re: new Float64Array(0), im: new Float64Array(0) };
  if ((n & (n - 1)) === 0) {
    const re = Float64Array.from(reIn);
    const im = Float64Array.from(imIn);
    fftRadix2(re, im, inverse);
    return { re, im };
  }
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  const sign = inverse ? 1 : -1;
  const cosTable = new Float64Array(n);
  const sinTable = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const angle = (sign * Math.PI * ((i * i) % (2 * n))) / n;
    cosTable[i] = Math.cos(angle);
    sinTable[i] = Math.sin(angle);
  }
  const aR = new Float64Array(m);
  const aI = new Float64Array(m);
  const bR = new Float64Array(m);
  const bI = new Float64Array(m);
  for (let i = 0; i < n; i += 1) {
    aR[i] = reIn[i] * cosTable[i] - imIn[i] * sinTable[i];
    aI[i] = reIn[i] * sinTable[i] + imIn[i] * cosTable[i];
  }
  bR[0] = cosTable[0];
  bI[0] = -sinTable[0];
  for (let i = 1; i < n; i += 1) {
    bR[i] = cosTable[i];
    bI[i] = -sinTable[i];
    bR[m - i] = cosTable[i];
    bI[m - i] = -sinTable[i];
  }
  fftRadix2(aR, aI, false);
  fftRadix2(bR, bI, false);
  for (let i = 0; i < m; i += 1) {
    const r = aR[i] * bR[i] - aI[i] * bI[i];
    const im = aR[i] * bI[i] + aI[i] * bR[i];
    aR[i] = r;
    aI[i] = im;
  }
  fftRadix2(aR, aI, true);
  const outR = new Float64Array(n);
  const outI = new Float64Array(n);
  const invScale = inverse ? 1 / n : 1;
  for (let i = 0; i < n; i += 1) {
    outR[i] = (aR[i] * cosTable[i] - aI[i] * sinTable[i]) * invScale;
    outI[i] = (aR[i] * sinTable[i] + aI[i] * cosTable[i]) * invScale;
  }
  return { re: outR, im: outI };
}

function rfft1D(realValues) {
  const n = realValues.length;
  const zeroIm = new Float64Array(n);
  const { re, im } = fftArbitrary(realValues, zeroIm, false);
  const bins = Math.floor(n / 2) + 1;
  return { re: re.subarray(0, bins), im: im.subarray(0, bins) };
}

function irfft1D(specRe, specIm, n) {
  const fullRe = new Float64Array(n);
  const fullIm = new Float64Array(n);
  const bins = Math.floor(n / 2) + 1;
  for (let k = 0; k < bins; k += 1) {
    fullRe[k] = specRe[k];
    fullIm[k] = specIm[k];
  }
  for (let k = 1; k < n - bins + 1; k += 1) {
    fullRe[n - k] = specRe[k];
    fullIm[n - k] = -specIm[k];
  }
  return fftArbitrary(fullRe, fullIm, true).re;
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const sorted = Float64Array.from(arr).sort();
  const mid = sorted.length >> 1;
  return (sorted.length & 1) === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

function rollingMeanReflect(values, radius) {
  const n = values.length;
  const width = 2 * radius + 1;
  const padded = new Float64Array(n + 2 * radius);
  for (let i = 0; i < padded.length; i += 1) {
    const srcIdx = shiftedIndex(i - radius, 0, n);
    padded[i] = values[srcIdx];
  }
  const prefix = new Float64Array(padded.length + 1);
  for (let i = 0; i < padded.length; i += 1) {
    prefix[i + 1] = prefix[i] + padded[i];
  }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = (prefix[i + width] - prefix[i]) / width;
  }
  return out;
}

function coherentStripSignal(source, width, height, direction, scale) {
  // Align so we sample along the stripe axis and analyze profiles across the perpendicular axis
  const alignedH = direction === 'vertical' ? height : width;
  const alignedW = direction === 'vertical' ? width : height;
  if (alignedW < 12 || alignedH < 4) return { pattern: null, periods: [] };

  const step = Math.max(1, Math.ceil(alignedH / 104));
  const sampledRows = [];
  for (let r = 0; r < alignedH; r += step) sampledRows.push(r);
  const sampleCount = sampledRows.length;
  const minGoodSamples = Math.max(2, Math.floor(sampleCount / 5));

  const est = [new Float64Array(alignedW), new Float64Array(alignedW), new Float64Array(alignedW)];
  const good = new Uint8Array(alignedW);
  let goodTotal = 0;

  for (let c = 0; c < alignedW; c += 1) {
    const valsR = [];
    const valsG = [];
    const valsB = [];
    for (let s = 0; s < sampleCount; s += 1) {
      const r = sampledRows[s];
      const px = direction === 'vertical' ? c : r;
      const py = direction === 'vertical' ? r : c;
      const idx = (py * width + px) * 4;
      if (source[idx + 3] >= 220) {
        valsR.push(source[idx]);
        valsG.push(source[idx + 1]);
        valsB.push(source[idx + 2]);
      }
    }
    if (valsR.length >= minGoodSamples) {
      good[c] = 1;
      goodTotal += 1;
      est[0][c] = medianOf(valsR);
      est[1][c] = medianOf(valsG);
      est[2][c] = medianOf(valsB);
    }
  }

  if (goodTotal / alignedW < 0.6) return { pattern: null, periods: [] };

  // Linear interpolation over !good columns (matches np.interp)
  const goodIdx = [];
  for (let c = 0; c < alignedW; c += 1) if (good[c]) goodIdx.push(c);
  for (let ch = 0; ch < 3; ch += 1) {
    const arr = est[ch];
    let p = 0;
    for (let c = 0; c < alignedW; c += 1) {
      if (good[c]) continue;
      if (c <= goodIdx[0]) {
        arr[c] = arr[goodIdx[0]];
      } else if (c >= goodIdx[goodIdx.length - 1]) {
        arr[c] = arr[goodIdx[goodIdx.length - 1]];
      } else {
        while (p + 1 < goodIdx.length && goodIdx[p + 1] < c) p += 1;
        const x0 = goodIdx[p];
        const x1 = goodIdx[p + 1];
        const t = (c - x0) / (x1 - x0);
        arr[c] = arr[x0] + t * (arr[x1] - arr[x0]);
      }
    }
  }

  const radius = Math.min(48, Math.max(2, Math.floor(alignedW / 5)));
  const profiles = [new Float64Array(alignedW), new Float64Array(alignedW), new Float64Array(alignedW)];
  for (let ch = 0; ch < 3; ch += 1) {
    const mean = rollingMeanReflect(est[ch], radius);
    for (let c = 0; c < alignedW; c += 1) {
      profiles[ch][c] = est[ch][c] - mean[c];
    }
  }

  const hanning = new Float64Array(alignedW);
  let winSum = 0;
  for (let c = 0; c < alignedW; c += 1) {
    const w = alignedW > 1 ? 0.5 - 0.5 * Math.cos((2 * Math.PI * c) / (alignedW - 1)) : 1;
    hanning[c] = w;
    winSum += w;
  }
  const magScale = 2 / Math.max(1, winSum);
  const bins = Math.floor(alignedW / 2) + 1;
  const magnitudes = new Float64Array(bins);

  for (let ch = 0; ch < 3; ch += 1) {
    const windowed = new Float64Array(alignedW);
    for (let c = 0; c < alignedW; c += 1) windowed[c] = profiles[ch][c] * hanning[c];
    const spec = rfft1D(windowed);
    for (let k = 0; k < bins; k += 1) {
      const m = Math.hypot(spec.re[k], spec.im[k]) * magScale;
      if (m > magnitudes[k]) magnitudes[k] = m;
    }
  }

  const minimum = Math.max(4, Math.ceil(alignedW / 75));
  const maximum = Math.floor(alignedW / 2);
  if (minimum > maximum) return { pattern: null, periods: [] };

  const candidates = [];
  for (let k = minimum; k <= maximum; k += 1) candidates.push(magnitudes[k]);
  const floor = medianOf(candidates);

  const selected = [];
  for (let k = minimum; k <= maximum; k += 1) {
    const peak = magnitudes[k];
    const left = magnitudes[k - 1];
    const right = k + 1 < bins ? magnitudes[k + 1] : 0;
    const nbStart = Math.max(minimum, k - 9);
    const nbEnd = Math.min(maximum, k + 9);
    const neighbors = [];
    for (let j = nbStart; j <= nbEnd; j += 1) neighbors.push(magnitudes[j]);
    const baseline = Math.max(floor, medianOf(neighbors));
    if (peak >= left && peak > right && peak >= Math.max(0.85, 4.2 * baseline)) {
      selected.push(k);
    }
  }
  selected.sort((a, b) => magnitudes[b] - magnitudes[a]);
  const topSelected = selected.slice(0, 4);
  if (!topSelected.length) return { pattern: null, periods: [] };

  const keep = new Float64Array(bins);
  for (const idx of topSelected) {
    keep[idx] = 1;
    for (const nb of [idx - 1, idx + 1]) {
      if (nb >= minimum && nb <= maximum && magnitudes[nb] > magnitudes[idx] * 0.19) {
        keep[nb] = Math.max(keep[nb], 0.85);
      }
    }
  }

  const pattern = [new Float32Array(alignedW), new Float32Array(alignedW), new Float32Array(alignedW)];
  for (let ch = 0; ch < 3; ch += 1) {
    const raw = rfft1D(profiles[ch]);
    const filtRe = new Float64Array(bins);
    const filtIm = new Float64Array(bins);
    for (let k = 0; k < bins; k += 1) {
      filtRe[k] = raw.re[k] * keep[k];
      filtIm[k] = raw.im[k] * keep[k];
    }
    const corr = irfft1D(filtRe, filtIm, alignedW);
    for (let c = 0; c < alignedW; c += 1) {
      const v = corr[c] * scale;
      pattern[ch][c] = v < -36 ? -36 : v > 36 ? 36 : v;
    }
  }

  const periods = topSelected.map((k) => Math.round((alignedW / k) * 10) / 10);
  return { pattern, periods };
}

function removeStripes(source, width, height, direction, strength, onProgress) {
  if (onProgress) onProgress(15, '正在检测重复条纹的周期');
  const { pattern, periods } = coherentStripSignal(source, width, height, direction, strength);
  if (!pattern) {
    return { fixed: new Uint8ClampedArray(source), periods: [] };
  }
  if (onProgress) onProgress(50, '正在减弱已检测到的重复条纹');
  const output = new Uint8ClampedArray(source.length);
  const pR = pattern[0];
  const pG = pattern[1];
  const pB = pattern[2];
  for (let y = 0; y < height; y += 1) {
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowBase + x * 4;
      const a = source[idx + 3];
      output[idx + 3] = a;
      if (a > 0) {
        const pIdx = direction === 'vertical' ? x : y;
        output[idx] = clampByte(source[idx] - pR[pIdx]);
        output[idx + 1] = clampByte(source[idx + 1] - pG[pIdx]);
        output[idx + 2] = clampByte(source[idx + 2] - pB[pIdx]);
      } else {
        output[idx] = source[idx];
        output[idx + 1] = source[idx + 1];
        output[idx + 2] = source[idx + 2];
      }
    }
    if (onProgress && ((y & 127) === 127 || y === height - 1)) {
      onProgress(50 + ((y + 1) / height) * 45, '正在减弱已检测到的重复条纹');
    }
  }
  return { fixed: output, periods };
}

/**
 * Process an RGBA pixel buffer in-place-safe fashion (returns a new Uint8ClampedArray).
 *
 * @param {Uint8ClampedArray} rgba - length === width * height * 4
 * @param {number} width
 * @param {number} height
 * @param {{ method?: 'edge'|'vertical'|'horizontal', level?: 'gentle'|'standard'|'strong', onProgress?: (percent: number, message: string) => void }} options
 */
export function processArtifactRgba(rgba, width, height, options = {}) {
  const method = options.method || 'edge';
  const level = options.level || 'standard';
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  if (!['edge', 'vertical', 'horizontal'].includes(method)) {
    throw new Error('请选择有效的去伪影模式（edge / vertical / horizontal）。');
  }
  const spec = LEVELS[level];
  if (!spec) {
    throw new Error('请选择有效的去伪影强度（gentle / standard / strong）。');
  }
  if (!rgba || rgba.length !== width * height * 4) {
    throw new Error('输入像素缓冲区尺寸不匹配。');
  }

  let fixed;
  let periods = [];
  let blend = spec.blend;

  if (method === 'edge') {
    const { colorLut, spatialLut } = buildBilateralTables(spec.sigma);
    const first = bilateralPassHorizontal(rgba, rgba, width, height, colorLut, spatialLut, onProgress, 0, 48);
    fixed = bilateralPassVertical(first, rgba, width, height, colorLut, spatialLut, onProgress, 48, 48);
  } else {
    const res = removeStripes(rgba, width, height, method, blend, onProgress);
    fixed = res.fixed;
    periods = res.periods;
    blend = 1.0;
  }

  if (blend < 1.0) {
    for (let i = 0; i < rgba.length; i += 4) {
      fixed[i] = clampByte(rgba[i] + (fixed[i] - rgba[i]) * blend);
      fixed[i + 1] = clampByte(rgba[i + 1] + (fixed[i + 1] - rgba[i + 1]) * blend);
      fixed[i + 2] = clampByte(rgba[i + 2] + (fixed[i + 2] - rgba[i + 2]) * blend);
      fixed[i + 3] = rgba[i + 3];
    }
  }

  if (onProgress) onProgress(100, '处理完成');
  return {
    rgba: fixed,
    width,
    height,
    summary: { method, level, periods },
  };
}
