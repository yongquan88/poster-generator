import { create } from 'zustand'
import { storeImage } from './lib/db'
import { ensureImageCached, removeUnusedImages, updateTaskInStore, useStore } from './store'
import type { ArtifactSettings } from './types'

export const defaultArtifactSettings: ArtifactSettings = { method: 'edge', level: 'standard' }

// Keep frequent worker progress updates out of the persisted app store.
type Job = ArtifactSettings & { percent: number }
const jobs = create<Record<string, Job | undefined>>(() => ({}))

export function useArtifactJob(taskId: string, originalId: string) {
  return jobs(state => state[`${taskId}:${originalId}`])
}

function findOutputTask(taskId: string, originalId: string) {
  return useStore.getState().tasks.find(t => t.id === taskId && t.status === 'done' && t.outputImages.includes(originalId))
}

export function selectOutputVersion(taskId: string, originalId: string, showOriginal: boolean) {
  const task = findOutputTask(taskId, originalId)
  const output = task?.cleanedOutputs?.[originalId]
  if (!task || !output || Boolean(output.showOriginal) === showOriginal) return
  return updateTaskInStore(taskId, {
    cleanedOutputs: { ...task.cleanedOutputs, [originalId]: { ...output, showOriginal } },
  })?.catch(() => useStore.getState().showToast('未能保存版本选择，请检查浏览器存储空间', 'error'))
}

export async function cleanOutput(taskId: string, originalId: string, settings = defaultArtifactSettings) {
  const key = `${taskId}:${originalId}`
  if (jobs.getState()[key] || !findOutputTask(taskId, originalId)) return
  const onProgress = (percent: number) => jobs.setState({ [key]: { ...settings, percent: Math.round(percent) } })
  onProgress(0)
  try {
    const { cleanImageSource } = await import('./utils/artifact-cleaner/artifact-cleaner-client.js')
    const src = await ensureImageCached(originalId)
    if (!src) throw new Error('未找到原图，请重新生成')
    const result = await cleanImageSource(src, { ...settings, onProgress })
    if (!findOutputTask(taskId, originalId)) return
    const imageId = await storeImage(result.dataUrl, 'generated')
    // The user may have deleted the task or processed a sibling while we were saving.
    const task = findOutputTask(taskId, originalId)
    if (!task) return await removeUnusedImages([imageId])
    const previous = task.cleanedOutputs?.[originalId]
    await updateTaskInStore(taskId, {
      cleanedOutputs: { ...task.cleanedOutputs, [originalId]: { imageId, ...settings } },
    })
    if (previous && previous.imageId !== imageId) await removeUnusedImages([previous.imageId])
  } catch (err) {
    if (!findOutputTask(taskId, originalId)) return
    const reason = err instanceof Error && err.message.startsWith('图片像素过大')
      ? `${err.message}，请换用较小的图片`
      : '请检查图片访问权限和本地存储空间后重试'
    useStore.getState().showToast(`去伪影失败，已保留原图。${reason}`, 'error')
  } finally {
    const remaining = { ...jobs.getState() }
    delete remaining[key]
    jobs.setState(remaining, true)
  }
}
