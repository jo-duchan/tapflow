import '@testing-library/jest-dom'

// Radix UI(Select 등)가 쓰는 포인터/스크롤 API — jsdom에 없어서 폴리필
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.setPointerCapture ??= () => {}
Element.prototype.releasePointerCapture ??= () => {}

// Radix's slider measures its thumb with ResizeObserver, which jsdom does not have. Inert: nothing in a test
// depends on a size it would report.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

// Node 25+ puts its own `localStorage`/`sessionStorage` on the global, and vitest's jsdom environment does not replace a
// global that already exists, so tests and components got Node's — `undefined` without `--localstorage-file`. Measured
// on the Node 26 CI leg: 36 dashboard tests failed reading `.clear` of undefined. Point both back at jsdom's.
const { jsdom } = globalThis as unknown as { jsdom?: { window: Window } }
if (jsdom) {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, { value: jsdom.window[key], configurable: true, writable: true })
  }
}
