import type { ArtifactSettings } from '../../types'

export function cleanImageSource(input: Blob | string, options?: Partial<ArtifactSettings> & {
  onProgress?: (percent: number, message: string) => void
  includeDataUrl?: boolean
  maxPixels?: number
}): Promise<{
  blob: Blob
  dataUrl: string
  width: number
  height: number
  summary: object
  elapsedMs: number
}>

export function disposeArtifactWorker(): void
