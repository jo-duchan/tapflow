import { createLogger, PlatformError } from '@tapflowio/agent-core'
import type { InputTypeDone, InputTypeError } from '@tapflowio/protocol'
import type { AdbWrapper } from './AdbWrapper.js'

const logger = createLogger('android-agent')

export interface TextTyperDeps {
  adb: Pick<AdbWrapper, 'getSerial' | 'setFocusedText' | 'inputText'>
  send(reply: InputTypeDone | InputTypeError): void
}

/** Types text into the focused field of an emulator's app (`input:type`). It keeps nothing between requests. */
export class TextTyper {
  constructor(private readonly deps: TextTyperDeps) {}

  type(deviceId: string | undefined, { sessionId, requestId, payload }: { sessionId: string; requestId: string; payload?: unknown }): void {
    const serial = deviceId === undefined ? undefined : this.deps.adb.getSerial(deviceId)
    const { text } = (payload ?? {}) as { text?: string }
    if (!serial) {
      this.deps.send({ type: 'input:type-error', sessionId, requestId, message: 'No booted device' })
      return
    }
    // Empty text is a successful no-op, not a failure: the caller asked for nothing and nothing
    // was needed, so there is no claim to be false about. iOS answers the same way, and both the
    // flow schema and the MCP `type_text` tool accept `""`. (What an ack must not be is
    // "dispatched nothing while claiming otherwise" — not "dispatched nothing".)
    // Ack on completion so a following input step (e.g. pressKey Enter) is
    // only sent after the text has actually landed.
    Promise.resolve(text ? this.typeText(serial, text) : undefined)
      .then(() => this.deps.send({ type: 'input:type-done', sessionId, requestId }))
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e)
        logger.error('input:type failed:', e)
        this.deps.send({ type: 'input:type-error', sessionId, requestId, message })
      })
  }

  /**
   * The text is set at the focused field's caret (#1135), so it lands as written whatever the keyboard's
   * language — `input text` went through Gboard, which composed `dkssud` into `안녕` on a Korean keyboard. A field that
   * changed the text as it took it (a mask, maxLength) passed: a person's typing would have met it too. One that kept
   * what it had refused it. Only where the jar cannot set anything — no field it can see has focus (an input that
   * exposes no accessibility node), or the jar cannot run — ASCII still goes through `input text`, which the keyboard
   * composes in its language. Never for a password the jar declined to append to: `input text` would put it in argv.
   * Never names the text: it can be a secret.
   */
  private async typeText(serial: string, text: string): Promise<void> {
    const result = await this.deps.adb.setFocusedText(serial, text)
    if (result === 'ok') return
    if (result === 'transformed') {
      logger.info('input:type: the field changed the text as it took it (a mask, a filter or a length limit)')
      return
    }
    if (result === 'refused' || result === 'rejected') throw new PlatformError('The focused text field did not take the text')
    if (result === 'cannot-append-secure') throw new PlatformError('Text cannot be added to a password field that already holds some: clear it, or replace what it holds')
    if (result === 'failed') throw new PlatformError('The focused text field could not be read or set')
    if (/^[\x20-\x7e]*$/.test(text)) {
      logger.info(`input:type: typed with adb input text (${result})`)
      return this.deps.adb.inputText(serial, text)
    }
    throw new PlatformError(result === 'no-focus'
      ? 'No text field has focus, and text other than ASCII cannot be typed without one'
      : 'Text other than ASCII could not be set on this device')
  }
}
