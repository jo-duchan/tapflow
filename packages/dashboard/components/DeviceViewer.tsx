'use client';

import { skeletonSize } from '@/lib/deviceSkeleton';
import { framelessChrome } from '@/lib/framelessChrome';

import type { BootRefusalReason, BrowserToRelay, FormFactor, SessionTerminatedReason } from '@tapflowio/protocol'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRelay } from '@/hooks/useRelay';
import { usePerfMode } from '@/hooks/usePerfMode';
import { IOSViewer } from './device/IOSViewer';
import { AndroidViewer } from './device/AndroidViewer';
import { SimulatorInfoCard } from './device/shared/SimulatorInfoCard';
import { AppLogFeed, appLogMarkText, emptiesWatchedLog, endsShownLaunch } from '@/lib/appLogs';
import type { AndroidChrome, ChromeData, BrowserInbound, PosturesPayload } from '@/lib/types';
import type { FrameTiming, PerfHook } from './perf/types';
import { parseEnvelopeHeader, HEADER_SIZE, CODEC_H264, CODEC_AUDIO, type BinaryFrameHandler } from '@/lib/envelope';
import { useAudioPlayback } from '@/hooks/useAudioPlayback';
import type { ClipboardMessageHandler } from '@/hooks/useClipboardBridge';
import type { NetworkMessageHandler } from '@/hooks/useNetworkControl';
import { useDeviceReboot, type RebootMessageHandler } from '@/hooks/useDeviceReboot';
import { canDecodeH264 } from '@/lib/decoders/pickDecoder';
import { resolveInputError } from '@/lib/inputErrorNotice';
import { newRequestId } from '@/lib/requestId';
import { StatsOverlay } from './perf/StatsOverlay';
import { MetricsPanel } from './perf/MetricsPanel';
import { toast } from 'sonner';
import { dropCaptureSnapshot, viewerCaptureTap, type ViewerCaptureState } from '@/lib/flowCapture/viewerTap';
import type { CaptureTap } from '@/lib/flowCapture/tap';
import { ThumbnailRecorder } from '@/lib/flowCapture/thumbnails';

// Its own chunk: the dialog brings flow-runner's engine and `yaml` with it, which a QA session that never captures does
// not need (#1125).
const FlowCaptureDialog = lazy(() => import('./flow-capture/FlowCaptureDialog'));

interface Props {
  sessionId: string;
  deviceId: string;
  /** From the device list; the iOS viewer reads it for an iPad's volume tooltips, and the boot
   *  skeleton for its shape. */
  formFactor?: FormFactor;
  /** The platform being tested, known before the chrome is — the skeleton turns a tablet by it. */
  platform?: string;
  buildId?: number;
  resetMode?: 'app-only' | 'full-erase';
  /** This mount is the tester coming back to their own session (#1087): keep the installed app from the first install
   *  on, rather than only after one of its own has landed. Read once, at mount. */
  resume?: boolean;
  onRecordingUploaded?: () => void;
  /** Why this viewer stopped. The viewer cannot recover from any of these on its own — it holds a
   *  socket it can make no further progress on — so it reports upward and the parent decides where to go.
   *
   *  A **superset** of why the *relay* terminated the session. `busy-elsewhere` is the dashboard's own:
   *  the session is alive and another socket holds it, so no protocol reason describes it, and widening
   *  `SessionTerminatedReason` would let `session:terminated` carry a reason it can never mean. */
  onSessionEnded?: (reason: SessionTerminatedReason | 'busy-elsewhere' | 'mac-overloaded') => void;
  /** See `SimulatorInfoCard.capturingSteps`. */
  capturingSteps?: boolean;
}

export function DeviceViewer({ sessionId, deviceId, formFactor, platform = 'ios', buildId, resetMode, resume = false, onRecordingUploaded, onSessionEnded, capturingSteps }: Props) {
  const sendRef = useRef<(msg: BrowserToRelay) => boolean>(() => false);
  // Flow Capture's dialog (#1125). Its listeners see every message for this session before this viewer's handling,
  // which returns early on the lifecycle frames a replay most needs to hear about (terminated, agent away, rebound).
  // The dialog's view of this viewer, made when the button is pressed (an object reading refs, made during render, is
  // what the React Compiler refuses); open exactly while it exists.
  const [captureTap, setCaptureTap] = useState<CaptureTap | null>(null);
  const captureOpen = captureTap !== null;
  // The copy of the steps a Capture flow dialog takes belongs to this opening, so it goes when the opening ends, however
  // it ends: closed, taken down with the device, or with this viewer. Not in the dialog: StrictMode mounts that twice,
  // and the copy outlives that. A cleanup that deletes, not a read, so not a query.
  useEffect(() => {
    if (!captureTap) return;
    return () => dropCaptureSnapshot(captureTap.sessionId);
  }, [captureTap]);
  const captureListenersRef = useRef(new Set<(msg: BrowserInbound) => void>());
  const captureCloseListenersRef = useRef(new Set<() => void>());
  const captureButtonRef = useRef<HTMLButtonElement | null>(null);
  const captureSurfaceRef = useRef<(() => CanvasImageSource | null) | null>(null);
  const capturingRef = useRef(false);
  const captureOpenRef = useRef(false);
  const thumbnailsRef = useRef<ThumbnailRecorder | null>(null);
  useEffect(() => {
    thumbnailsRef.current = new ThumbnailRecorder({
      sessionId,
      surface: () => captureSurfaceRef.current?.() ?? null,
      recording: () => capturingRef.current && !captureOpenRef.current,
    });
    return () => { thumbnailsRef.current = null; };
  }, [sessionId]);
  const captureStateRef = useRef<ViewerCaptureState>({
    sessionId, platform, buildId: buildId ?? 0, connected: false, chrome: null, postures: { postures: [], currentId: null },
  });
  // One reset per mount; see the boot handler below.
  const resetSentRef = useRef(false);
  // How many rebind re-boots are still waiting for their `device:ready`, and whether the app was
  // actually on the device when the first of them started.
  //
  // A counter, not a flag: a crash-looping agent produces several rebinds, each with its own boot
  // and its own ready. A boolean is cleared by the first ready, and the second then reinstalls —
  // destroying the app state this exists to preserve.
  //
  // `appInstalled` is captured because a rebind can land *during* an install, which is if anything
  // the likelier moment for an agent to die. Then the app is genuinely absent and the re-boot has
  // to install it after all; assuming otherwise leaves a Launch button for an app that is not
  // there. It cannot be read from `installed` at ready-time either — `device:booting` clears that
  // flag and the agent sends it on every boot, so it is always false by then.
  const rebindRef = useRef<{ pending: number; appInstalled: boolean }>({ pending: 0, appInstalled: false });
  // Whether this mount has seen its own install land. From then on every install asks the relay to keep a build
  // already there (#1087): an install clears the app's data first, and a reconnect sends one per `device:ready` it
  // gets, which is two. The relay decides, because only it saw what happened to the device in between.
  //
  // A resumed mount starts true. Otherwise set on the first done, not on the first send. A device someone left
  // running answers the first join with a
  // replayed ready and then the real one, and the second install must not be folded into the first, which is still
  // running while the device boots.
  const keepInstalledRef = useRef(resume);
  const { perfMode, visible: perfVisible } = usePerfMode();

  // statsRef is set by StatsOverlay; perfMetricsPushRef is set by MetricsPanel
  const statsRef = useRef<PerfHook | null>(null);
  const perfMetricsPushRef = useRef<((t: FrameTiming) => void) | null>(null);
  // FIFO queue: one entry pushed per incoming frame, shifted on paint completion.
  // Prevents mis-attribution when multiple frames are in-flight through async decoders.
  const envelopeQueueRef = useRef<Array<{ capturedAt: number; relayedAt: number } | null>>([]);

  // Viewers call these; both are no-ops when overlays are not mounted
  const perfHookRef = useRef<PerfHook>({
    onFrameBegin: () => statsRef.current?.onFrameBegin(),
    onFrameEnd: (t) => {
      const env = envelopeQueueRef.current.shift() ?? null;
      const timing: FrameTiming = env ? { ...t, capturedAt: env.capturedAt, relayedAt: env.relayedAt } : t;
      statsRef.current?.onFrameEnd(timing);
      perfMetricsPushRef.current?.(timing);
    },
  });

  const [joined, setJoined] = useState(false);
  // The relay told us it is holding this session while its agent is gone (#426). Cleared by
  // whichever answer follows — `session:rebound` if it came back, and `session:terminated` takes
  // the viewer away entirely.
  const [agentAway, setAgentAway] = useState(false);
  const [deviceReady, setDeviceReady] = useState(false);
  const [chrome, setChrome] = useState<ChromeData | AndroidChrome | null>(null);
  // The size the stream actually arrives at, reported by the iOS viewer. Only read when the agent sent
  // no chrome, to give the frameless viewer the device's real aspect. Not cleared on a re-boot: a session
  // is one device, and its screen does not change size.
  const [streamSize, setStreamSize] = useState<{ width: number; height: number } | null>(null);
  const onStreamSize = (size: { width: number; height: number }) => {
    setStreamSize((prev) => (prev && prev.width === size.width && prev.height === size.height ? prev : size));
  };
  // Postures the device offers, ordered most closed → most open by the protocol's contract, so the
  // control renders in that order without knowing any platform's vocabulary. Empty for a device
  // with one fixed screen, which is how the control knows to stay hidden.
  const [postures, setPostures] = useState<PosturesPayload>({ postures: [], currentId: null });
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  // Held here, not by the box: the device's view is taken down while it boots, and a watched app's log carries on.
  const [appLogFeed] = useState(() => new AppLogFeed());
  const [bootError, setBootError] = useState<string | null>(null);
  // Set while the relay holds this viewer's boot behind another on the same Mac; cleared by anything that
  // ends the wait — the boot starting, finishing or failing.
  const [bootWaiting, setBootWaiting] = useState<BootRefusalReason | null>(null);
  // The tier the device came up with, from `device:ready`: a person who picks a device a run left slim is told how to
  // get its services back (a restart boots it on the agent's own tier).
  const [servicesOff, setServicesOff] = useState(false);
  const [launching, setLaunching] = useState(false);
  // What the agent on the other end implements. Absent ⇒ an agent predating the capability,
  // so the viewer degrades on purpose rather than inferring anything from a timeout.
  const [agentCapabilities, setAgentCapabilities] = useState<string[]>([]);
  // In-flight `device:boot` ids for this mount. A Set, for the same reason `rebindRef.pending` is a
  // counter: a crash-looping agent issues several boots and each gets its own reply. Cleared on
  // `session:joined` and nowhere else — see the `device:booting` branch for why not there.
  const bootIdsRef = useRef<Set<string>>(new Set());
  // The **most recent** boot this mount sent, which is a different question from `bootIdsRef`'s. The set
  // answers "did I ask for this?"; this answers "is this still the one I am waiting for?" — and only the
  // second can suppress the failure of a boot this viewer replaced itself, now that both agents answer a
  // superseded boot instead of going silent (#526). Membership cannot: `session:joined` clears the set on
  // every reconnect, so after a Wi-Fi blip the id of a boot that is still running is no longer in it.
  const latestBootIdRef = useRef<string | null>(null);
  // Deeplinks this viewer asked for. A reply does not go to whoever asked — the relay forwards it to
  // whichever socket holds the session now — so before `open-url` carried a `requestId` this viewer
  // toasted "Deeplink opened" for an `mcp-server` deeplink it knew nothing about.
  const openUrlIdsRef = useRef<Set<string>>(new Set());
  // Same for the app commands. The install id is minted here; the launch id is minted by whichever viewer
  // holds the button, through `launchApp` below — both land in this viewer's records because this viewer
  // is what consumes the replies.
  const appInstallIdsRef = useRef<Set<string>>(new Set());
  const appLaunchIdsRef = useRef<Set<string>>(new Set());
  const appLogLaunchIdRef = useRef<string | null>(null);
  /** The agent watches the app (`app-log-watch`): its output comes however the app was opened, runs are marked in one
   *  log, and only Install and Clear state empty it. Otherwise the box follows this viewer's own Launch, as before. */
  const appLogWatchRef = useRef(false);
  /** Emptied by an install or a clear state: the app's output still in flight from before is not shown, until the
   *  next run starts. */
  const appLogQuietRef = useRef(false);
  const [swKeyboardVisible, setSwKeyboardVisible] = useState(false);
  /** The same length `useNetworkControl` gives its own request, and for the same reason: an
   *  uncorrelated request whose only answer may never come. */
  const KEYBOARD_REQUEST_DEADLINE_MS = 8_000;
  const [swKeyboardPending, setSwKeyboardPending] = useState(false);
  const kbdDeadlineRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (kbdDeadlineRef.current) clearTimeout(kbdDeadlineRef.current); }, []);

  // Active viewer registers its binary frame decoder here.
  // SimulatorViewer routes incoming binary frames to whichever viewer is mounted.
  const binaryFrameHandlerRef = useRef<BinaryFrameHandler | undefined>(undefined);

  // The mounted viewer's clipboard bridge registers here; replies are correlated by
  // requestId on its side, so this only has to hand the message over.
  const clipboardHandlerRef = useRef<ClipboardMessageHandler | undefined>(undefined);
  // Same shape, one message family over: the network control registers here and the routing below
  // hands it `network:state` and `network:error` (#607).
  const networkHandlerRef = useRef<NetworkMessageHandler | undefined>(undefined);
  // And one over again: the reboot control registers here and the routing below hands it the two
  // shutdown replies (#628). Kept apart from the network one because they answer different requests —
  // routing both families through a single handler is what `inboundDisposition`'s check exists to stop.
  const rebootHandlerRef = useRef<RebootMessageHandler | undefined>(undefined);

  /**
   * **The only place a `device:boot` is sent, and that is the point rather than tidying.**
   *
   * Three things have to happen together for a boot to be answerable: the id goes in `bootIdsRef` so
   * its reply is recognised as this mount's, it goes in `latestBootIdRef` so a superseded boot's
   * failure can be told from the current one's, and it goes on the wire. Two copies of that already
   * existed — the join and the agent-restart rebind — and #628 would have made a third. Half-copying
   * it fails quietly in the direction that looks healthy: `device:ready` still clears the spinner
   * while the app is never installed, which is the failure the `device:booting` branch is annotated
   * with at length.
   *
   * `resetMode` stays a parameter because it is the one thing the callers genuinely disagree on, and
   * the disagreement is load-bearing: only the first boot of a mount may carry a reset (#439).
   */
  const sendBoot = useCallback((reset: 'app-only' | 'full-erase' | undefined) => {
    const bootId = newRequestId();
    bootIdsRef.current.add(bootId);
    latestBootIdRef.current = bootId;
    sendRef.current({
      type: 'device:boot', sessionId, requestId: bootId,
      payload: { deviceId, resetMode: reset, acceptH264: canDecodeH264(), secureContext: window.isSecureContext },
    });
  }, [sessionId, deviceId]);

  // Opt-in audio output (Android emulator first). Audio frames are codec-tagged and routed
  // straight to Web Audio — they never enter the video FIFO/decoder path. Always-on playback;
  // muting is delegated to the emulator's own volume keys.
  const { pushFrame: pushAudioFrame } = useAudioPlayback();

  const handleMessage = useCallback((msg: BrowserInbound) => {
    // Anything addressed to another session is not ours to act on. Before #445 an
    // `app:install-error` arrived unattributed and was applied to whichever viewer was mounted.
    //
    // The union now declares `sessionId` on every message that carries one, so this reads as a normal
    // narrowing rather than the widening it used to be — it was `in msg` because the local copy of
    // this union omitted the field on messages the wire always stamped it on.
    //
    // `'sessionId' in msg` stays, and it is a **runtime** check rather than a type formality, so the two
    // levels have to be read separately. In the *union*, as of L5d one member declares no `sessionId`:
    // `agents:listed`, which is about the relay's inventory rather than any session. (`error` used to be the
    // second — "a failure the relay could not attribute" — and is now the answer to a specific
    // `session:start`, so it passes through the comparison instead of around it.) On the *wire* the key can
    // also be absent from a message that declares it: the relay replays cached session state to a re-joining
    // viewer, and `device:ready` is still sent unstamped — the paragraph below on the removed truthiness
    // check is about exactly those frames. So "one member carries none" is a statement about the declaration,
    // and `in msg` is what carries the replay.
    //
    // That makes the gate reject a foreign `error`, which is a no-op rather than a change: every producer
    // sends it with `sendTo(ws, …)` to the socket that asked, and this viewer's only `session:start` names
    // the session it holds for the life of the socket. So there is no `error` the wire can deliver here that
    // this line will drop — defence in depth, measured rather than assumed.
    //
    // **Why this gate is safe at all**: the relay only ever sends a session-scoped message to that
    // session's own `browserSocket`, so a mismatch means a stale socket rather than normal traffic. If
    // that stops holding, a dropped `session:terminated` strands the tab — the defect #426 exists to
    // fix, and there is a test for exactly that in `DeviceViewer.sessionScope.test.tsx`.
    //
    // There used to be a `&& msg.sessionId` truthiness check as well, for messages the relay *replayed*
    // to a re-joining viewer from its own cache without stamping. It sent those with the key absent, so
    // `'sessionId' in msg` already lets them through and the check was never what carried them — it only
    // ever admitted a key that was *present and falsy*. Two of the three are stamped now
    // (`device:ready` is not; see the protocol note), so it is gone.
    //
    // Dropping it means `sessionId: ''` is a mismatch rather than a pass. That is defence in depth, not
    // a live hole: `''` cannot reach a viewer today, because every agent→browser forward resolves
    // `sessions.get(msg.sessionId!)` against a `randomUUID` key and breaks on the miss. It matters for
    // the unvalidated-inbound gap (#444) — `mcp-server`'s tool schemas are bare `z.string()`, so an LLM
    // can put `''` on the wire, and a future producer echoing it back should not be applied to whichever
    // viewer happens to be mounted.
    if ('sessionId' in msg && msg.sessionId !== sessionId) return;
    for (const listener of captureListenersRef.current) listener(msg);

    if (msg.type === 'app:log') {
      if (msg.watchId !== undefined) {
        if (appLogQuietRef.current) return;
        appLogFeed.handle({ kind: 'open' });
        appLogFeed.handle({ kind: 'text', text: msg.text });
        return;
      }
      if (msg.launchId !== appLogLaunchIdRef.current) return;
      appLogFeed.handle({ kind: 'text', text: msg.text });
      return;
    }
    if (msg.type === 'app:log:run') {
      if (appLogQuietRef.current) {
        if (msg.event === 'exited') return;
        appLogQuietRef.current = false;
      }
      // An exit alone does not open the box: after a clear state it is all there would be to show.
      if (msg.event !== 'exited') appLogFeed.handle({ kind: 'open' });
      appLogFeed.handle({ kind: 'mark', text: appLogMarkText(msg.event, msg.pid), onlyIfShown: true });
      return;
    }

    if (msg.type === 'session:joined') {
      const watching = (msg.capabilities ?? []).includes('app-log-watch');
      // A reconnect keeps a watched app's log: the next watch says whether the app is still running.
      if (!(watching && appLogWatchRef.current && resetSentRef.current)) {
        appLogLaunchIdRef.current = null;
        appLogFeed.handle({ kind: 'clear' });
      }
      appLogWatchRef.current = watching;
      // A join starts a boot cycle of its own (socket blip, re-entry). Any rebind still waiting for
      // a `device:ready` will never get one, and leaving it pending would make this cycle's ready
      // look like a rebind — suppressing installs for the rest of the mount.
      rebindRef.current = { pending: 0, appInstalled: false };
      setJoined(true);
      setAgentAway(false);
      setAgentCapabilities(msg.capabilities ?? []);
      // Tell the agent up front whether this browser can decode H.264 so it picks the
      // codec accordingly; false (old/unsupported browser) → agent streams JPEG.
      // secureContext (localhost/HTTPS) → the agent can stream full res (WebCodecs hw-decodes it);
      // non-secure (LAN-HTTP) → it downscales for the WASM decoder. The relay adds `external`.
      // Only the first boot of this mount carries the reset. `session:joined` arrives again whenever
      // the socket reconnects (useRelay retries after 2s, and the effect below re-sends
      // `session:start` on `connected`), so a Wi-Fi blip or a sleeping laptop would otherwise
      // re-erase the device the user is currently looking at — with no click involved (#439).
      const reset = resetSentRef.current ? 'app-only' : resetMode;
      resetSentRef.current = true;
      // Cleared with `rebindRef` just above and for the same reason: an earlier cycle's boot will
      // never be answered now, and keeping its id would let a straggler release this cycle's rebind.
      bootIdsRef.current.clear();
      sendBoot(reset);
    }
    if (msg.type === 'session:agent-away') {
      appLogLaunchIdRef.current = null;
      if (!appLogWatchRef.current) appLogFeed.handle({ kind: 'clear' });
      // Everything on screen describes an agent that is no longer there. Drop the frame so the
      // status card is what the tester sees — a picture that has simply stopped updating is the
      // thing #426 was opened about.
      setAgentAway(true);
      setChrome(null);
      // Flow Capture's dialog goes with the viewer it sits in; left set, it opened again by itself when the frame came back.
      setCaptureTap(null);
      setDeviceReady(false);
      return;
    }
    if (msg.type === 'session:terminated') {
      appLogLaunchIdRef.current = null;
      appLogFeed.handle({ kind: 'clear' });
      onSessionEnded?.(msg.reason);
      return;
    }
    if (msg.type === 'session:rebound') {
      appLogLaunchIdRef.current = null;
      if (!appLogWatchRef.current) appLogFeed.handle({ kind: 'clear' });
      // Another agent, maybe of another version: whether it watches is its own answer.
      appLogWatchRef.current = msg.capabilities.includes('app-log-watch');
      // The agent restarted under us. Nothing is streaming, but until the new agent answers, every
      // flag here still describes the old one — and the relay cannot tell a viewer to stop, since
      // its own "agent offline" check sees a live socket (the new agent's). So tear down first,
      // then ask for the device back.
      //
      // `device:booting` clears most of this, but only once the new agent replies; these three it
      // never clears at all, and before rebinding existed a dead agent unmounted the viewer so they
      // could not outlive it. Now they can: a restart during a launch would leave the button
      // spinning on an `app:launch-done` that died with the old agent.
      setDeviceReady(false);
      setChrome(null);
      // Flow Capture's dialog goes with the viewer it sits in; left set, it opened again by itself when the frame came back.
      setCaptureTap(null);
      setInstalling(false);
      setInstallError(null);
      setBootError(null);
      setBootWaiting(null);
      setLaunching(false);
      setSwKeyboardPending(false);
      if (kbdDeadlineRef.current) clearTimeout(kbdDeadlineRef.current);
      setSwKeyboardVisible(false);
      envelopeQueueRef.current = [];
      setAgentCapabilities(msg.capabilities);

      const wasAnnounced = agentAway;
      setAgentAway(false);
      rebindRef.current = {
        pending: rebindRef.current.pending + 1,
        appInstalled: rebindRef.current.pending > 0 ? rebindRef.current.appInstalled : installed,
      };
      // Always `app-only`: a restart is not a request to erase the device (#439). Deriving this
      // from `resetSentRef` the way the `session:joined` branch does would happen to agree today,
      // only because a rebind cannot precede a join on the same mount — and would silently become
      // a wipe the day that stops holding.
      resetSentRef.current = true;
      sendBoot('app-only');
      // Only when the status card has not been saying it already — otherwise the toast lands at the
      // exact moment that message is replaced by the reconnect, saying the same thing twice.
      if (!wasAnnounced) toast.info('The agent restarted — reconnecting to the device.');
      return;
    }
    if (msg.type === 'device:boot-error') {
      // **Deliberately uncorrelated, and this is the one prohibition in the pair.** Android's
      // `SessionStream.restart` (android-agent) sends this message for a stream that died mid-session, with no
      // `device:boot` behind it and so no id it could ever carry. This branch is the only surface that
      // reports it. Gating it on `bootIdsRef` would turn a dead stream back into a picture that has
      // simply stopped updating — the symptom #426 was opened about.
      //
      // **A boot this viewer has already replaced is not a failure to report.** Both agents now answer a
      // superseded boot rather than abandoning it silently, so re-picking a device — or any reconnect that
      // re-boots — produces an error for a request that has been overtaken. Judged against the latest id
      // only, never set membership; and an id from before this mount's first boot (`null`) is somebody
      // else's by the same argument. This sits above the `rebindRef` release deliberately: the boot that
      // replaced this one owns that release, and taking it here would let a straggler free the current
      // cycle's rebind.
      if (msg.requestId !== undefined && msg.requestId !== latestBootIdRef.current) return;
      // Joining a session whose agent is away answers `session:joined`, and the branch above sends
      // `device:boot` on the strength of it — which the relay refuses with `agent offline`. The
      // waiting state already says what is happening, and recording a boot failure on top of it
      // only waits for a status-card reordering to start telling the tester a recovery failed.
      if (agentAway) return;
      // Release the rebind: without this a failed re-boot would suppress every later install for
      // the life of the mount.
      rebindRef.current = { pending: 0, appInstalled: false };
      setBootWaiting(null);
      setBootError(msg.message);
    }
    // Only for the boot this viewer is waiting on: a reconnect re-sends its boot, and the relay answers the one it
    // replaced as well as the new one.
    // Not-ready too: a restart reaches this with the last boot's chrome still up and `deviceReady` still true, and
    // the device is off until the held boot goes ahead. And a failure from the last cycle (an Android stream that
    // died) is not this boot's: left set, it outranks the wait and the tester reads "Boot failed" throughout.
    if (msg.type === 'device:boot-waiting' && msg.requestId === latestBootIdRef.current) {
      // A relay that predates `reason` held boots only behind another boot.
      setBootWaiting(msg.reason ?? 'host-booting');
      setDeviceReady(false);
      setBootError(null);
    }
    // An input the device never got. Deliberately no session-level state behind this: the acks are
    // per-input, unordered (a dispatch is awaited before its ack while a refusal is not) and do not
    // say which channel answered — on Android buttons always take the adb path while touch takes the
    // pointer channel on any streaming session. A latch built on them cleared itself on an unrelated
    // success, and no message carries evidence that input is working again, so it had no honest clear
    // edge either. The toast's own lifetime is the state: repeats reuse
    // `id`, which sonner refreshes rather than stacks, so it stays up while inputs keep failing and
    // fades on its own when they stop. See `.work/2026-08-08-dashboard-input-error-plan.md`.
    if (msg.type === 'input:error') {
      // Suppressed while the agent is away, matching what `device:boot-error` does two branches down
      // and for a sharper reason: an absent agent cannot send this, so in that state the *relay*
      // answers every terminal input itself (`RelayServer.ts`, `channel-unavailable`). A
      // tapping tester would refresh this toast indefinitely, and its advice would contradict the
      // status card — which already says the relay is holding the session open and waiting.
      // Also while Flow Capture replays: its own inputs are answered here too, and it reports a refusal itself, inside
      // the dialog, where a toast would not be heard.
      if (agentAway || captureOpen) return;
      const { key, notice } = resolveInputError(msg.reason);
      // A reason this build does not know about is normalised away, and without this line it would
      // vanish with it: the tester correctly sees the `unconfirmed` copy, but nobody can tell the
      // dashboard is behind its agents. That is the situation the growth of this union guarantees, so
      // it needs a trace. Absence is *not* logged — a pre-#490 agent omits the field on every input,
      // and that case is documented rather than surprising; an empty reason counts as absent.
      if (msg.reason && msg.reason !== key) {
        console.debug(`[tapflow] unrecognised input:error reason "${msg.reason}", treated as ${key}`);
      }
      if (notice) {
        // `sessionId` in the id so a toast still on screen from the session just left cannot be
        // refreshed by a failure in the next one.
        toast.error(notice.title, {
          id: `input:${sessionId}:${key}`,
          // **The parenthetical is dropped when there is no prose**, not filled with a placeholder.
          // `message` became optional in #491 — the closed `reason` is the contract now and prose is
          // the producer's own — so an agent that sends only a reason is legal, and this is the one
          // place its text reaches a person. A template literal accepts `string | undefined` and
          // `restrict-template-expressions` is configured nowhere here, so nothing would have caught
          // "(undefined)" appearing in a toast read by a PO or a designer.
          description: msg.message ? `${notice.action} (${msg.message})` : notice.action,
          // The only "state" this design has. A finite lifetime is what makes the toast disappear
          // when inputs stop failing, with no clear signal — set explicitly and above sonner's
          // 4000ms default, which is short enough to lapse between two unhurried taps.
          duration: 6000,
        });
      } else {
        console.debug(`[tapflow] input refused, shown nowhere: ${key}${msg.message ? ` — ${msg.message}` : ''}`);
      }
    }
    // `input:done` is deliberately not handled. It was only ever needed to release the latch above,
    // and there is no latch.

    if (msg.type === 'device:booting') {
      appLogLaunchIdRef.current = null;
      // Every boot says this, a reconnect's warm one too: a watched log is marked only when the device came up from off.
      if (!appLogWatchRef.current) appLogFeed.handle({ kind: 'clear' });
      setBootWaiting(null);
      setServicesOff(false);
      setDeviceReady(false);
      setInstalling(false);
      setInstalled(false);
      setInstallError(null);
      setBootError(null);
      // The postures belong to the cycle that reported them. A restart can land the device in a
      // different one, and the control's accessible name is built from `currentId` — so keeping it
      // would have assistive technology naming a posture the device may not be in until a fresh
      // `device:postures` happens to arrive. Cleared, the control hides instead.
      setPostures({ postures: [], currentId: null });
      // A boot cycle invalidates the installs of the previous one, and this handler is where everything
      // else a new cycle invalidates is already cleared. Without it the record outlives the cycle that
      // made it: cycle 1's `app:install-done` can arrive while cycle 2's install is still in flight, and
      // it would set `installed` — showing a Launch control for an app that is not on the device yet.
      //
      // The pre-correlation code had the same hole and a wider one (any install reply set the flag,
      // including another client's), so this is not a regression — but the correlator is what makes the
      // precise fix possible, and adding the record without a lifetime is what left it.
      //
      // Not a generation counter, because the boundary already exists. What this does not cover is two
      // `device:ready` in one cycle — the relay replays that message on a re-join — and there both ids
      // install the same build, so the first reply clearing `installing` is imprecise rather than wrong.
      appInstallIdsRef.current.clear();
      appLaunchIdsRef.current.clear();
      // **`bootIdsRef` is deliberately not cleared here, and it is the one id set that must not be.**
      // The reasoning above is about records outliving their cycle, which invites adding it — but a boot
      // id has to *span* this message: both agents send `device:booting` before the `device:ready` that
      // answers the same boot (ios-agent's `DeviceBoot.boot`, `AndroidAgent.handleDeviceBoot`). Clearing it
      // here rejects every real ready, and the failure is quiet in the worst way: `setDeviceReady(true)`
      // still runs, so the spinner clears and the device looks healthy while the app is never installed.
      // Pinned by the "agent's real boot sequence" case in DeviceViewer.lifecycleCorrelation.test.tsx.
      setChrome(null); // causes active viewer to unmount → cleanup
      // Flow Capture's dialog goes with the viewer it sits in; left set, it opened again by itself when the frame came back.
      setCaptureTap(null);
    }
    if (msg.type === 'device:ready') {
      // The agent forgets where the keyboard was when the device goes down. `cold` only: a warm boot keeps it, and the
      // relay's replay to a re-joining viewer says neither.
      if (msg.payload?.cold === true) setSwKeyboardVisible(false);
      if (appLogWatchRef.current && msg.payload?.cold === true) {
        appLogFeed.handle({ kind: 'mark', text: appLogMarkText('device-restarted'), onlyIfShown: true });
      }
      // **Before the correlator, deliberately.** The relay replays this message from cache to a
      // re-joining viewer and sends it with the key absent, so it answers no boot of this mount — and
      // clearing the spinner is exactly what it is for (#440). Gating this line on the correlator would
      // reinstate the defect the replay exists to prevent.
      setDeviceReady(true);
      setBootWaiting(null);
      // Everything below is a reaction to *our* boot, so it is gated. Absent is accepted, so what this
      // rejects is exactly one thing: a ready **carrying** an id that is not one this mount is waiting
      // for. That is a straggler from an earlier boot cycle, which would otherwise release the current
      // rebind and install on top of an install already in flight.
      //
      // It does **not** cover the case the comment two branches up describes. The relay's replayed ready
      // has no id, so it lands here as before — and it has to, because that is also how an agent
      // predating the echo answers, and the two are indistinguishable while the correlator is optional.
      // Telling them apart needs the replay to be identifiable in its own right, which is the deferred
      // `sessionId` tightening; until then that case is unchanged rather than fixed.
      if (msg.requestId !== undefined && !bootIdsRef.current.delete(msg.requestId)) return;
      // After the gate: a superseded boot's late ready must not put back a tier the current boot replaced. And only
      // when the ready says so: the relay's replay carries no tier, and must not clear one an earlier ready set.
      const tier = msg.payload?.serviceTier;
      if (tier !== undefined) setServicesOff(tier !== 'unsupported' && tier.name === 'slim');
      if (rebindRef.current.pending > 0) {
        const { appInstalled } = rebindRef.current;
        rebindRef.current = { pending: rebindRef.current.pending - 1, appInstalled };
        if (appInstalled) {
          // Skipping the install means `app:install-done` never arrives, and `installed` gates the
          // Launch control — so restore it here or the tester silently loses that button.
          setInstalled(true);
          return;
        }
        // The install had not finished when the agent went away, so the app really is missing.
        // Fall through and install it.
      }
      if (buildId) {
        setInstalling(true);
        const requestId = newRequestId();
        appLogLaunchIdRef.current = null;
        // A watched log is emptied, or not, by the send below (`emptiesWatchedLog`).
        if (!appLogWatchRef.current) appLogFeed.handle({ kind: 'clear' });
        appInstallIdsRef.current.add(requestId);
        sendRef.current({ type: 'app:install', sessionId, requestId, buildId, ...(keepInstalledRef.current ? { keepIfInstalled: true } : {}) });
      }
    }
    // Correlated, for the reason `open-url` is: the relay delivers a reply to whichever socket holds the
    // session, not to whoever asked, so an `mcp-server` install on this session would otherwise flip this
    // viewer's install state.
    if (msg.type === 'app:install-done' || msg.type === 'app:install-error') {
      if (!appInstallIdsRef.current.delete(msg.requestId)) return;
      setInstalling(false);
      if (msg.type === 'app:install-done') {
        setInstalled(true);
        keepInstalledRef.current = true;
      } else setInstallError(msg.message);
    }
    if (msg.type === 'app:launch-done' || msg.type === 'app:launch-error') {
      if (!appLaunchIdsRef.current.delete(msg.requestId)) return;
      setLaunching(false);
      // A launch that failed has no output to wait for.
      if (msg.type === 'app:launch-error' && msg.requestId === appLogLaunchIdRef.current && !appLogWatchRef.current) {
        appLogLaunchIdRef.current = null;
        appLogFeed.handle({ kind: 'clear' });
      }
      // Without this the spinner just stopped, and a failed launch looked like a button that did nothing.
      if (msg.type === 'app:launch-error') toast.error('The app did not launch', { description: msg.message });
    }
    if (msg.type === 'session:chrome') { setChrome(msg.payload); }
    if (msg.type === 'device:postures') { setPostures(msg.payload); }
    if (msg.type === 'keyboard:toggled') {
      const { visible } = msg.payload;
      setSwKeyboardVisible(visible);
      setSwKeyboardPending(false);
      if (kbdDeadlineRef.current) clearTimeout(kbdDeadlineRef.current);
    }
    if (msg.type === 'network:state' || msg.type === 'network:error') {
      networkHandlerRef.current?.(msg);
      return;
    }
    // **Handed over without comparing anything here**, unlike every other correlated pair in this
    // handler. `useAgentSession` sends three uncorrelated `device:shutdown`s on the way out of a
    // view, `mcp-server` can send correlated ones on a session nobody holds, and the relay forwards
    // every answer to whichever socket holds the session when it arrives — this one. So the id
    // comparison is what separates this viewer's reboot from somebody else's shutdown, and it belongs
    // beside the id, which lives in the hook.
    if (msg.type === 'device:shutdown-done' || msg.type === 'device:shutdown-error') {
      rebootHandlerRef.current?.(msg);
      return;
    }

    if (msg.type === 'clipboard:data' || msg.type === 'clipboard:write-done' || msg.type === 'clipboard:error') {
      clipboardHandlerRef.current?.(msg);
    }
    if (msg.type === 'open-url:done' || msg.type === 'open-url:error') {
      // `delete` returns whether it was ours, and removes it in the same step — a reply arrives once.
      if (!openUrlIdsRef.current.delete(msg.requestId)) return;
      if (msg.type === 'open-url:done') toast.success('Deeplink opened');
      else toast.error(msg.message);
    }
    // Branch on `reason`, never on `message`. The prose version handled two of the three wordings the
    // relay sends, so `Session busy` arrived and did nothing — and nothing reported it, because from
    // the outside `error` *was* a handled type. The switch is exhaustive, so a fourth reason is a
    // compile error rather than another silent case.
    if (msg.type === 'error') {
      switch (msg.reason) {
        case 'session-not-found':
          // Nothing else is ever coming for it. Reached when a browser blip outlasts the hold the relay
          // keeps after an agent goes away (#426): the re-join lands after the window closed, and
          // `session:terminated` went to a socket that no longer existed. Without this the tab waits on
          // a message that cannot arrive.
          onSessionEnded?.('agent-disconnected');
          return;
        case 'session-busy':
          // The session is alive and someone else holds it — so this is not `agent-disconnected`, and
          // saying so would send the tester to re-pick a Mac that is working fine.
          onSessionEnded?.('busy-elsewhere');
          return;
        case 'agent-resources-exhausted':
          // Exit, not just a toast. The relay `return`s after sending this, so no `session:joined` and no
          // `session:terminated` follows — a toast alone left the tab sitting on "Starting device…"
          // forever, which is the state this whole layer is about. Making `reason` required stopped a
          // case from being unhandled; it did not make the three handled cases *end* the same way, and
          // this was the one that did not.
          onSessionEnded?.('mac-overloaded');
          return;
      }
    }
  }, [sessionId, buildId, onSessionEnded, resetMode, installed, agentAway, sendBoot, captureOpen, appLogFeed]);

  const handleBinaryFrame = useCallback((data: ArrayBuffer) => {
    const envelope = parseEnvelopeHeader(data);
    // Audio is a separate pipeline: hand the PCM to Web Audio and return before touching the
    // video FIFO/decoder. (It must not enter envelopeQueueRef — that's video-frame correlation.)
    if (envelope && envelope.codec === CODEC_AUDIO) {
      pushAudioFrame(data.slice(HEADER_SIZE));
      return;
    }
    // iOS H.264 presents asynchronously through a decoder surface; its viewer's
    // FrameLatencyTracker owns capturedAt/relayedAt correlation (via meta), so it
    // must not also go through this FIFO — a dropped frame would desync it forever.
    // JPEG (iOS) and Android stay synchronous/FIFO-matched here.
    if (!(envelope && envelope.codec === CODEC_H264)) {
      envelopeQueueRef.current.push(envelope);
    }
    const payload = envelope ? data.slice(HEADER_SIZE) : data;
    const meta = envelope
      ? { codec: envelope.codec, keyframe: envelope.keyframe, capturedAt: envelope.capturedAt, relayedAt: envelope.relayedAt }
      : undefined;
    binaryFrameHandlerRef.current?.(payload, meta);
  }, [pushAudioFrame]);

  const { send: relaySend, connected } = useRelay(handleMessage, handleBinaryFrame, () => {
    for (const listener of captureCloseListenersRef.current) listener();
  });
  // Every input this viewer sends passes here once, toolbar commands and the dialog's replay included, so the picture
  // of the screen each recorded step began on is taken in one place (1b-3b). The recorder decides from refs whether
  // the person is being recorded right now; the dialog's own replay is not (`captureOpen`).
  const send = useCallback((msg: BrowserToRelay) => {
    const sent = relaySend(msg);
    if (sent) thumbnailsRef.current?.note(msg);
    if (sent && (appLogWatchRef.current ? emptiesWatchedLog(msg) : endsShownLaunch(msg, appLogLaunchIdRef.current))) {
      if (appLogWatchRef.current) appLogQuietRef.current = true;
      appLogLaunchIdRef.current = null;
      appLogFeed.handle({ kind: 'clear' });
    }
    return sent;
  }, [relaySend, appLogFeed]);
  useLayoutEffect(() => { sendRef.current = send; });

  useEffect(() => {
    if (connected) send({ type: 'session:start', sessionId, clientKind: 'dashboard' });
  }, [connected, send, sessionId]);

  // Derive platform from chrome payload shape
  const sentIosChrome = chrome !== null && 'framePng' in chrome ? chrome as ChromeData : null;
  const androidChrome = chrome !== null && !('framePng' in chrome) ? chrome as AndroidChrome : null;
  // **No chrome by `device:ready` means none is coming for this boot.** The iOS agent sends
  // `session:chrome` before `device:ready` on every path, and so does the relay's replay to a re-joining
  // viewer. An agent that could not build one sends nothing, and the viewer below mounts only with
  // chrome — so the stream ran behind a skeleton for the whole session. Show the screen alone instead.
  // Sized like the skeleton until the first frame says otherwise.
  //
  // **A platform check, in the one component that chooses which viewer to mount** — that is routing, not
  // drawing, and the rule against platform conditionals is about drawing. `platform` is the build's and
  // reads 'ios' until the build loads; `!androidChrome` covers that window, since an Android agent always
  // sends its chrome before ready.
  const iosChrome = sentIosChrome ?? (deviceReady && platform === 'ios' && !androidChrome
    ? framelessChrome(streamSize ?? skeletonSize(formFactor, platform))
    : null);

  /**
   * **The toggle gets a budget, because two agent paths answer nothing at all.**
   *
   * `input:keyboard:toggle` is uncorrelated and `keyboard:toggled` is the only thing that clears the
   * wait — but `IOSAgent` drops the message when it holds no state for the session, and its
   * `simctl` call's `.catch` logs and returns. Neither needs the agent to die, so the rebind recovery
   * does not cover them, and the wait then lasts for the life of the mount.
   *
   * That was survivable while the button only greyed itself out: it made no claim. It now says
   * "changing it" in its name, in a live region and with a spinner, so an unanswered toggle states
   * something false to a screen-reader user indefinitely. `useNetworkControl` reached the same shape
   * first and this is its deadline, at the same length.
   */
  const onKbdToggle = () => {
    setSwKeyboardPending(true);
    if (kbdDeadlineRef.current) clearTimeout(kbdDeadlineRef.current);
    kbdDeadlineRef.current = setTimeout(() => {
      // Only the wait is cleared. Where the keyboard actually is, is unknown — and `swKeyboardVisible`
      // already holds the last value the device confirmed, which is the honest answer.
      setSwKeyboardPending(false);
      toast.error('The device did not answer. The software keyboard is where it was, as far as tapflow can tell.');
    }, KEYBOARD_REQUEST_DEADLINE_MS);
    send({ type: 'input:keyboard:toggle', sessionId });
  };

  const openUrl = useCallback((url: string) => {
    const requestId = newRequestId();
    openUrlIdsRef.current.add(requestId);
    sendRef.current({ type: 'open-url', sessionId, requestId, payload: { url } });
  }, [sessionId]);

  const launchApp = useCallback(() => {
    // Guarded rather than asserted. The old send sat inside `installed && buildId ? …`, where the render
    // condition narrowed `buildId` to `number`; hoisting it here lost that, and `buildId!` would have been
    // the same species as the `msg.requestId!` this layer removed from the relay.
    if (buildId === undefined) return;
    const requestId = newRequestId();
    // A watched app's log carries on: the launch shows as a run of its own when the app starts.
    if (!appLogWatchRef.current) {
      appLogLaunchIdRef.current = requestId;
      appLogFeed.handle({ kind: 'launch' });
    }
    appLaunchIdsRef.current.add(requestId);
    setLaunching(true);
    sendRef.current({ type: 'app:launch', sessionId, requestId, buildId });
  }, [sessionId, buildId, appLogFeed]);

  const restartButtonRef = useRef<HTMLButtonElement | null>(null);
  const hadViewer = useRef(false);
  /**
   * Whether a restart owes focus back to the button that started it.
   *
   * **Armed where the restart commits, not where it is asked for.** Asking is `onReboot`, and three
   * ways of asking never produce a viewer coming back to spend the flag: the relay refuses the
   * shutdown, the 20s deadline passes, or something else claims the device while the shutdown is
   * still unanswered — that last one cancels inside `useDeviceReboot` and tells nobody, by design.
   * A flag left armed is spent by whatever boot happens next, which is the unsolicited recovery this
   * is gated to ignore. Arming on the shutdown's success instead means none of those three ever arm
   * it, rather than each of them having to remember to disarm.
   */
  const restoreFocusAfterReboot = useRef(false);

  // **Boots through the same helper the join and the rebind use**, which is what keeps a reboot's
  // reply recognisable as this mount's. `app-only` is not a choice here: a reboot is not a request to
  // erase (#439), and wiping stays on the selector screen where a session is being created.
  const { pending: rebootPending, reboot } = useDeviceReboot({
    sessionId, deviceId, deviceReady, send,
    handlerRef: rebootHandlerRef,
    onShutdownComplete: useCallback(() => {
      restoreFocusAfterReboot.current = true;
      sendBoot('app-only');
    }, [sendBoot]),
    onError: useCallback((message: string) => { toast.error(message); }, []),
  });

  /**
   * **Where focus goes when the toolbar unmounts itself.**
   *
   * The restart is the only control here that destroys the thing it was pressed from: its boot sends
   * `device:booting`, which sets `chrome` to null, which unmounts the viewer and the toolbar inside
   * it. Focus then falls to `document.body`.
   *
   * **It stays there until the device is back, and that is accepted rather than fixed.** The a11y rule
   * set this package follows calls focus landing on `document.body` the failure and a labelled
   * `tabIndex={-1}` container an acceptable place to park it (`06-focus-management.md`, rules 1 and 3),
   * and that parking is what used to be here. Its price was a focus nothing could use — see below —
   * which had to be indicated, so a ring was drawn around the whole viewer on every boot. What is lost
   * by not parking is the tab position for the seconds the device is away; what is gained is that the
   * indicator now only ever appears on something a keystroke can act on. #683 is the announcement half
   * of the same gap and is not solved by either choice.
   *
   * **It goes back to the button they pressed, not to the device.** Parking it on the screen region
   * was the earlier answer and it bought nothing: keystrokes reach the device through
   * `keyboardActive`, which only a pointer press sets, so the region held a focus that could not be
   * used — and an unusable focus still has to be indicated, which is how a ring came to be drawn
   * around the entire viewer on every boot. The restart button is a real control, it is where the
   * tester was, and it carries the browser's own focus ring at the size of a button.
   *
   * **Only after a restart this component sequenced.** A stream dying on its own clears the chrome
   * too, and moving the caret onto a destructive control nobody pressed is its own defect — so the
   * flag comes from the restart's own shutdown landing rather than from the chrome going away. That
   * also settles the first boot, where nobody has focused anything and taking focus would be a page
   * grabbing the caret on load.
   */
  useEffect(() => {
    const hasViewer = Boolean(iosChrome ?? androidChrome);
    const regainedViewer = !hadViewer.current && hasViewer;
    hadViewer.current = hasViewer;
    if (!regainedViewer || !restoreFocusAfterReboot.current) return;
    // Spent whether or not the focus moves: leaving it set would let a later, unrelated boot cycle
    // claim focus on the strength of this restart.
    restoreFocusAfterReboot.current = false;
    // A tester can Tab somewhere else while the device comes back — the status card, the header,
    // anywhere — and pulling focus off what they chose is the defect this exists to avoid, aimed the
    // other way.
    if (document.activeElement !== document.body) return;
    restartButtonRef.current?.focus();
  }, [iosChrome, androidChrome]);

  // **After the shutdown lands there are still two ways the returning viewer is not this restart's.**
  // The boot behind it fails, so the device that turns up later was booted by something else; or the
  // agent goes away mid-boot and the rebind that follows boots the device itself. `session:rebound`
  // needs no branch of its own — the agent announces its departure first, which is this flag.
  useEffect(() => {
    if (bootError || agentAway) restoreFocusAfterReboot.current = false;
  }, [bootError, agentAway]);


  const appLogsSupported = agentCapabilities.includes('app-logs');
  const commonProps = {
    sessionId, buildId, send, openUrl, launchApp, connected, joined,
    appLogFeed,
    deviceReady, installing, installed, installError, bootError, bootWaiting, servicesOff,
    launching,
    binaryFrameHandlerRef,
    clipboardHandlerRef,
    clipboardSupported: agentCapabilities.includes('clipboard'),
    appLogsSupported,
    networkHandlerRef,
    networkSupported: agentCapabilities.includes('network-control'),
    onRecordingUploaded,
    swKeyboardVisible, swKeyboardPending, onKbdToggle,
    rebootPending, onReboot: reboot,
    restartButtonRef,
    capturingSteps,
    captureOpen,
    // Only with capturing on and a build: a capture replays against the build it was made with.
    onCaptureFlow: capturingSteps && buildId !== undefined ? () => setCaptureTap(viewerCaptureTap({
      state: captureStateRef, send: sendRef, listeners: captureListenersRef, closeListeners: captureCloseListenersRef, surface: captureSurfaceRef,
      thumbnails: thumbnailsRef,
    })) : undefined,
    captureButtonRef,
    captureSurfaceRef,
  };

  useLayoutEffect(() => {
    captureStateRef.current = { sessionId, platform, buildId: buildId ?? 0, connected, chrome, postures };
    capturingRef.current = capturingSteps === true;
    captureOpenRef.current = captureOpen;
  });

  // Before chrome arrives, show a phone skeleton + status card so the layout isn't empty
  if (!iosChrome && !androidChrome) {
    // **`role="region"`, because a bare `div` is `generic` and ARIA prohibits naming that role** — the
    // name would not be exposed at all. **"Device screen", not "Device"** — the toolbar's four group
    // names (Navigation / Device / Capture / Environment) are a vocabulary the placement rule treats as
    // a contract, and this region *contains* that group: one name over two very different scopes, and
    // `getByLabelText('Device')` matching both. The name says what this *is* rather than what is
    // happening: a fixed "starting up" keeps asserting a recovery after a boot that failed, while the
    // card below carries the outcome.
    //
    // **It is a landmark, not a focus target.** It held `tabIndex={-1}` so that a restart could park
    // focus here, and a `tabIndex={-1}` element still takes focus from a mouse — so every tap on the
    // skeleton drew a ring around the whole thing, and the ring came back on every boot once the
    // parking worked. Nothing was gained for it: this region has no keyboard behaviour to offer, and
    // focus after a restart now returns to the button that started it.
    return (
      <div
        role="region"
        aria-label="Device screen"
        className="flex items-start justify-center gap-16"
      >
        {/* **No `aria-busy` anywhere, and the two shapes below are hidden.** Three attempts put it in
            three places and each was wrong in the same way. On this container it sat above
            `SimulatorInfoCard`'s live region, where a busy subtree can hold back the sentence that
            says what happened. Derived from `!deviceReady` it never cleared, because that flag does
            not come back after `device:boot-error` — a failed boot announcing itself as running for
            the rest of the session. Moved onto the placeholders it became a constant, which is the
            same defect one element over.

            The shapes are decorative: no text, no name, nothing for a screen reader to attach "busy"
            to. So they are `aria-hidden` and the progress is said once, in the one place that has
            words for it — and that sentence is the thing to keep out of any hidden or busy subtree.

            What this does *not* fix is that the region carrying it is remounted by the transition, so
            a restart is still not announced end to end. That is #683: it needs the render restructured
            rather than another attribute. */}
        <div aria-hidden="true" className="flex flex-col items-center gap-0.5 rounded-2xl border bg-background/90 px-1.5 py-2.5 shrink-0 mt-3 opacity-40">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-8 w-8 rounded-md bg-muted animate-pulse" />
          ))}
        </div>
        <div className="flex items-start gap-8">
          {/* device body skeleton, shaped by the form factor the device list reported */}
          <div aria-hidden="true" style={{ background: '#1c1c1e', borderRadius: '34px', padding: '12px', flexShrink: 0 }}>
            <div data-testid="device-skeleton" className="animate-pulse bg-zinc-700" style={{ ...skeletonSize(formFactor, platform), borderRadius: '22px' }} />
          </div>
          <SimulatorInfoCard
            joined={joined} fps={0} connected={connected}
            appLogFeed={appLogFeed}
            appLogsSupported={appLogsSupported}
            deviceReady={deviceReady} bootError={bootError} bootWaiting={bootWaiting} servicesOff={servicesOff}
            installing={installing} installError={installError}
            decoderUnsupported={false}
            keyboardActive={false} agentAway={agentAway}
            capturingSteps={capturingSteps}
          />
        </div>
      </div>
    );
  }

  const devPerfHookRef = import.meta.env.DEV ? perfHookRef : undefined;

  return (
    <>
      {iosChrome && <IOSViewer {...commonProps} chrome={iosChrome} formFactor={formFactor} postures={postures} perfHookRef={devPerfHookRef} onStreamSize={onStreamSize} />}
      {androidChrome && <AndroidViewer {...commonProps} androidButtons={androidChrome.buttons} screenWidth={androidChrome.screenWidth} screenHeight={androidChrome.screenHeight} cornerRadius={androidChrome.cornerRadius} postures={postures} streamRotation={androidChrome.streamRotation} bodyRotation={androidChrome.bodyRotation} perfHookRef={devPerfHookRef} />}
      {captureTap && (
        <Suspense fallback={null}>
          <FlowCaptureDialog tap={captureTap} returnFocusRef={captureButtonRef} onClose={() => setCaptureTap(null)} />
        </Suspense>
      )}
      {import.meta.env.DEV && perfMode && perfVisible && (
        <>
          <StatsOverlay perfHookRef={statsRef} />
          <MetricsPanel pushRef={perfMetricsPushRef} />
        </>
      )}
    </>
  );
}
