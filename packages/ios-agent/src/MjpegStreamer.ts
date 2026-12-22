import type { SimctlWrapper } from './SimctlWrapper.js'
import type { StreamFrame } from './ScreenCaptureStreamer.js'

type Screenshottable = Pick<SimctlWrapper, 'screenshot'>

export class MjpegStreamer {
  constructor(
    private readonly simctl: Screenshottable,
    private readonly udid: string,
    private readonly intervalMs: number = 100,
    private readonly display?: () => number | undefined,
  ) {}

  start(): ReadableStream<StreamFrame> {
    let timer: ReturnType<typeof setInterval> | null = null
    let capturing = false

    return new ReadableStream<StreamFrame>({
      start: (controller) => {
        const capture = async () => {
          if (capturing) return
          capturing = true
          try {
            // `'jpeg'` explicitly. The default is PNG, so this streamer produced PNG bytes while
            // `IOSAgent` stamped CODEC_JPEG on every frame of it — the same lie #508 fixed on the
            // screenshot path, in the one place that names its codec in the class name.
            //
            // No in-repo entrypoint reaches this: `intervalMs` selects it and nothing but tests passes
            // one. It is not *unreachable*, though — `IOSAgent`, `IOSAgentOptions` and this class are
            // all public exports of a published package, so a consumer setting `intervalMs` was
            // receiving the mislabelled frames and now receives JPEG.
            const display = this.display?.()
            // On a multi-panel device, wait until the active panel is known rather than invoking
            // `simctl io screenshot` without `--display`.
            if (this.display && display === undefined) return
            const frame = display === undefined
              ? await this.simctl.screenshot(this.udid, 'jpeg')
              : await this.simctl.screenshot(this.udid, 'jpeg', display)
            controller.enqueue({ payload: frame, keyframe: false })
          } catch (err) {
            // An errored stream is never cancelled, so the interval would outlive it and keep taking
            // screenshots for good — one more leaked timer per restart.
            if (timer !== null) { clearInterval(timer); timer = null }
            controller.error(err)
          } finally {
            capturing = false
          }
        }

        void capture()
        // periodic: ios-mjpeg
        timer = setInterval(capture, this.intervalMs)
      },
      cancel: () => {
        if (timer !== null) {
          clearInterval(timer)
          timer = null
        }
      },
    })
  }
}
