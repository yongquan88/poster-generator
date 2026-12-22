import { afterEach, expect, it, vi } from 'vitest'
import { cleanImageSource } from './artifact-cleaner-client.js'

afterEach(() => vi.unstubAllGlobals())

it('continues the serial queue after a pixel limit failure and releases the canvas', async () => {
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width: 2, height: 1, close }))
  const pixels = new Uint8ClampedArray([100, 100, 100, 255, 110, 110, 110, 128])
  const putImageData = vi.fn()
  const canvas = {
    width: 0, height: 0,
    getContext: () => ({ drawImage: vi.fn(), getImageData: () => ({ data: pixels }), putImageData }),
    toBlob: (callback: (blob: Blob) => void, type: string) => callback(new Blob([], { type })),
  }
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('document', { createElement: () => canvas })
  vi.stubGlobal('ImageData', class {
    constructor(public data: Uint8ClampedArray) {}
  })
  vi.stubGlobal('Worker', undefined)

  const source = new Blob()
  const first = cleanImageSource(source, { maxPixels: 1 })
  const next = cleanImageSource(source, { includeDataUrl: false })
  await expect(first).rejects.toThrow('图片像素过大')
  await expect(next).resolves.toMatchObject({ width: 2, height: 1, blob: { type: 'image/png' } })
  expect(close).toHaveBeenCalledTimes(2)
  expect(close.mock.invocationCallOrder[0]).toBeLessThan(decode.mock.invocationCallOrder[1])
  expect(putImageData).toHaveBeenCalledOnce()
  const output = putImageData.mock.calls[0][0].data
  expect([...output]).toEqual([100, 100, 100, 255, 108, 108, 108, 128])
  expect(canvas).toMatchObject({ width: 0, height: 0 })
})
