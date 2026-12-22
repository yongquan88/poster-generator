import { useState } from 'react'
import { cleanOutput, defaultArtifactSettings, selectOutputVersion, useArtifactJob } from '../artifactCleaner'
import type { TaskRecord } from '../types'
import { DownloadIcon } from './icons'
import Select from './Select'

const methods = [
  { value: 'edge', label: '保边' },
  { value: 'vertical', label: '去竖纹' },
  { value: 'horizontal', label: '去横纹' },
]
const levels = [
  { value: 'gentle', label: '轻柔' },
  { value: 'standard', label: '标准' },
  { value: 'strong', label: '强力' },
]
const selectStyle = 'h-9 rounded-lg bg-gray-100 px-2.5 text-gray-700 dark:bg-white/[0.06] dark:text-gray-200'

export default function ArtifactControls({ task, originalId, src }: { task: TaskRecord; originalId: string; src: string }) {
  const job = useArtifactJob(task.id, originalId)
  const output = task.cleanedOutputs?.[originalId]
  const initial = job ?? output ?? defaultArtifactSettings
  const [method, setMethod] = useState(initial.method)
  const [level, setLevel] = useState(initial.level)
  const cleaned = output && !output.showOriginal
  const status = job && (job.percent === 0 ? '排队中' : job.percent >= 100 ? '保存中' : `处理中 ${job.percent}%`)

  return (
    <section aria-label="去伪影" className="mb-4 border-b border-gray-100 pb-4 text-xs dark:border-white/[0.08]">
      <div className="mb-2 flex h-7 items-center gap-2 md:pr-7">
        <h3 className="font-medium text-gray-500 dark:text-gray-400">图像后处理</h3>
        {output && (
          <div role="group" aria-label="图片版本" className="ml-auto flex rounded-lg bg-gray-100 p-0.5 dark:bg-white/[0.06]">
            {['原图', '去伪影后'].map((label, i) => {
              const selected = i === 0 ? !cleaned : cleaned
              return (
                <button key={label} type="button" aria-pressed={selected}
                  onClick={() => selectOutputVersion(task.id, originalId, i === 0)}
                  className={`rounded-md px-2 py-1 transition ${selected ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-700 dark:text-blue-300' : 'text-gray-500 dark:text-gray-400'}`}>
                  {label}
                </button>
              )
            })}
          </div>
        )}
        {src && (
          <a href={src} download={`poster-${Date.now()}.${src.match(/^data:image\/(\w+)/)?.[1] ?? 'png'}`}
            title={cleaned ? '下载去伪影 PNG' : '下载原图'} aria-label={cleaned ? '下载去伪影 PNG' : '下载原图'}
            className={`${output ? '' : 'ml-auto'} rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-blue-600 dark:text-gray-400 dark:hover:bg-white/[0.06]`}>
            <DownloadIcon className="h-4 w-4" />
          </a>
        )}
      </div>
      <div className="grid grid-cols-[1fr_1fr_1.15fr] items-center gap-2">
        <Select value={method} options={methods} onChange={setMethod} disabled={!!job} className={selectStyle} />
        <Select value={level} options={levels} onChange={setLevel} disabled={!!job} className={selectStyle} />
        <button type="button" disabled={!!job || !src} aria-live="polite"
          onClick={() => cleanOutput(task.id, originalId, { method, level })}
          className="h-9 whitespace-nowrap rounded-lg bg-blue-600 font-medium tabular-nums text-white transition hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60">
          {status || (output ? '重新去伪影' : '去伪影')}
        </button>
      </div>
    </section>
  )
}
