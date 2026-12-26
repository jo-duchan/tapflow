const BASE = import.meta.env.VITE_API_BASE ?? ''

export interface ApiResult<T> {
  data: T | null
  status: number
  error?: string
  /** The parsed error body, for refusals that carry fields beyond `error` (a build's 409 blockers). */
  errorBody?: unknown
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  headers?: Record<string, string>
): Promise<ApiResult<T>> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body != null ? JSON.stringify(body) : undefined,
  })

  if (res.status === 204) return { data: null, status: 204 }

  const json: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const error = typeof json === 'object' && json !== null && 'error' in json && typeof json.error === 'string'
      ? json.error
      : 'Request failed'
    return { data: null, status: res.status, error, errorBody: json ?? null }
  }
  return { data: json as T, status: res.status }
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),

  upload: async <T>(path: string, formData: FormData): Promise<{ data: T | null; status: number; error?: string }> => {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    })
    if (res.status === 204) return { data: null, status: 204 }
    const json = await res.json().catch(() => null)
    if (!res.ok) return { data: null, status: res.status, error: json?.error ?? 'Upload failed' }
    return { data: json as T, status: res.status }
  },

  uploadPatch: async <T>(path: string, formData: FormData): Promise<{ data: T | null; status: number; error?: string }> => {
    const res = await fetch(`${BASE}${path}`, {
      method: 'PATCH',
      credentials: 'include',
      body: formData,
    })
    if (res.status === 204) return { data: null, status: 204 }
    const json = await res.json().catch(() => null)
    if (!res.ok) return { data: null, status: res.status, error: json?.error ?? 'Upload failed' }
    return { data: json as T, status: res.status }
  },
}
