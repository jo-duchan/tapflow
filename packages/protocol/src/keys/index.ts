// The key names a `pressKey` (`input:key`) can carry, for both agents to judge a key by the same list (#1126). A name
// outside it is one tapflow does not know, answered `unsupported` by either platform: the request is what to fix. A
// name on it that a device cannot press, or cannot hold with the modifiers asked for, is `device-lacks`: the device is
// what lacks it. iOS presses every name here (`KEY_CODE_MAP` is held to this list); Android presses what its OS version
// can. A subpath rather than the main entry, which must stay free of runtime values (see AGENTS.md).
//
// `KeyboardEvent.code` names, as a browser reports them. Not every real key is here (IntlBackslash, F13 and above,
// NumpadEqual): those are names tapflow does not know yet, not typos. `ImeAction` is no key and is not listed: both
// agents take it before the list is read.

export const KEY_NAMES = [
  'KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM',
  'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT', 'KeyU', 'KeyV', 'KeyW', 'KeyX', 'KeyY', 'KeyZ',
  'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0',
  'Enter', 'Escape', 'Backspace', 'Tab', 'Space',
  'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period',
  'Slash',
  'CapsLock',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp',
  'NumpadDivide', 'NumpadMultiply', 'NumpadSubtract', 'NumpadAdd', 'NumpadEnter',
  'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9', 'Numpad0',
  'NumpadDecimal',
  'Lang1', 'Lang2',
  'ControlLeft', 'ShiftLeft', 'AltLeft', 'MetaLeft', 'ControlRight', 'ShiftRight', 'AltRight', 'MetaRight',
] as const

export type KeyName = (typeof KEY_NAMES)[number]

const KNOWN: ReadonlySet<string> = new Set(KEY_NAMES)

/** Whether tapflow knows the key by this name. A plain set lookup, so `constructor` or `toString` is not a key. */
export function isKeyName(code: string): code is KeyName {
  return KNOWN.has(code)
}
