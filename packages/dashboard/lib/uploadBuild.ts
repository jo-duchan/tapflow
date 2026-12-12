export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled')
    this.name = 'UploadCancelledError'
  }
}

export interface UploadProgress {
  loaded: number
  total: number
  percent: number | null
}

export interface UploadBuildCallbacks {
  onProgress?: (progress: UploadProgress) => void
  onProcessing?: () => void
}

export interface UploadBuildHandle {
  promise: Promise<void>
  abort: () => void
}

export function formatUploadBytes(bytes: number): string {
  const safe = Math.max(0, bytes)
  if (safe < 1024) return `${Math.round(safe)} B`
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function parseErrorMessage(responseText: string): string | null {
  if (!responseText) return null
  try {
    const parsed = JSON.parse(responseText) as { error?: unknown }
    return typeof parsed?.error === 'string' && parsed.error.length > 0 ? parsed.error : null
  } catch {
    return null
  }
}

/**
 * Upload a build FormData to `/api/v1/builds` with byte-level progress and cancellation.
 *
 * Uses `XMLHttpRequest` rather than `fetch`: `fetch` does not expose upload progress events,
 * so a slow upload up to the 500 MB limit looks frozen and invites retry storms. `xhr.abort()`
 * closes the request stream cleanly so the relay cleans up any partial file on disk.
 */
export function uploadBuild(form: FormData, callbacks?: UploadBuildCallbacks): UploadBuildHandle {
  const xhr = new XMLHttpRequest()
  let settled = false

  const promise = new Promise<void>((resolve, reject) => {
    xhr.upload.addEventListener('progress', (event) => {
      if (settled) return
      const percent =
        event.lengthComputable && event.total > 0
          ? Math.min(100, Math.round((event.loaded / event.total) * 100))
          : null
      callbacks?.onProgress?.({ loaded: event.loaded, total: event.total, percent })
    })

    xhr.upload.addEventListener('load', () => {
      if (settled) return
      callbacks?.onProcessing?.()
    })

    xhr.addEventListener('load', () => {
      if (settled) return
      settled = true
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }
      const message = parseErrorMessage(xhr.responseText) ?? 'Upload failed. Check the file format.'
      reject(new Error(message))
    })

    xhr.addEventListener('error', () => {
      if (settled) return
      settled = true
      reject(new Error('Failed to upload build'))
    })

    xhr.addEventListener('abort', () => {
      if (settled) return
      settled = true
      reject(new UploadCancelledError())
    })

    xhr.open('POST', '/api/v1/builds')
    xhr.withCredentials = true
    xhr.send(form)
  })

  return {
    promise,
    abort: () => {
      if (!settled) xhr.abort()
    },
  }
}
