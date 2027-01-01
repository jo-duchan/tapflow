import { SessionBackend } from '../SessionBackend'

type Handle = 'touchHelper' | 'scrcpySession' | 'emulatorVideo' | 'grpcClient'

/** Puts made-up handles on a session's backend, past the calls a real stream start makes. */
export function serve(backend: unknown, handles: Partial<Record<Handle, unknown>>): void {
  Object.assign((backend as { now: object }).now, handles)
}

/** The backend of a made-up session state, served by `handles` and nothing else. */
export function servedBy(handles: Partial<Record<Handle, unknown>> = {}): SessionBackend {
  const backend = new SessionBackend()
  serve(backend, handles)
  return backend
}
