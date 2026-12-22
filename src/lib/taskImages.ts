import type { TaskRecord } from '../types'

export function getDisplayOutputs(task: TaskRecord): string[] {
  return (task.outputImages || []).map(id => {
    const cleaned = task.cleanedOutputs?.[id]
    return cleaned && !cleaned.showOriginal ? cleaned.imageId : id
  })
}

export function getTaskImageIds(task: TaskRecord): string[] {
  return [
    ...(task.inputImageIds || []),
    ...(task.maskImageId ? [task.maskImageId] : []),
    ...(task.outputImages || []),
    ...Object.values(task.cleanedOutputs ?? {}).map(output => output.imageId),
  ]
}
