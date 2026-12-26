import http from 'http'

export type MultipartPart = { name: string; filename?: string; contentType?: string; data: Buffer | string }

export function multipartBody(boundary: string, parts: readonly MultipartPart[]): Buffer {
  const chunks: Buffer[] = []
  for (const p of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    let disp = `Content-Disposition: form-data; name="${p.name}"`
    if (p.filename) disp += `; filename="${p.filename}"`
    chunks.push(Buffer.from(disp + '\r\n'))
    if (p.contentType) chunks.push(Buffer.from(`Content-Type: ${p.contentType}\r\n`))
    chunks.push(Buffer.from('\r\n'))
    chunks.push(Buffer.isBuffer(p.data) ? p.data : Buffer.from(p.data))
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return Buffer.concat(chunks)
}

/** POSTs a multipart form to the relay on 127.0.0.1 and reads a JSON answer (`{}` when the body is empty). */
export function postMultipart<T>(
  port: number,
  urlPath: string,
  parts: readonly MultipartPart[],
  cookie: string,
  boundary = 'TAPFLOWTEST',
): Promise<{ status: number; body: T }> {
  const body = multipartBody(boundary, parts)
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1', port, path: urlPath, method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length, Cookie: cookie },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString() || '{}') as T }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}
