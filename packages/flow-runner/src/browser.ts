// The entry a browser imports: the flow engine and the session semantics, with no Node anywhere in reach. The
// dashboard runs a flow through the same code `tapflow flow run` does — over its own socket, not `ws` — so a flow
// that passes in one passes in the other. `scripts/__tests__/flowRunnerBrowserGraph.test.mjs` walks every import
// from here and fails on a Node builtin, `ws`, or a secure-context-only API.
export { parseFlow, keyModifierBits, isSecretName } from './schema.js'
export type { Flow, Step, Selector, ScrollDirection, KeyModifier, Viewport } from './schema.js'
export type { StepExpect, EffectAnchor, ShapeLook } from './effect.js'
export { EffectWatch, agreedEffect, describeAnchor, keyboardArea, sameButNumbers, splitNumbers, tellsTime } from './effect.js'
export { holdStill, HOLD_FRAME_MS, HOLD_WOBBLE, MAX_HOLD_MS } from './hold.js'
export { runFlow, waitForStableScreen, missingSecret, missingSecretMessage, matchSelector, activityLabel, refusedFlow } from './engine.js'
export type { FlowDriver, FlowResult, StepResult, EngineOptions, EngineClock, SelectorSuggestion, PinchFingers, AnchorFailure } from './engine.js'
export type { LastAction } from './pace.js'
export { describeLoad, type StepLoad } from './stepLoad.js'
export { unavailableButton, unavailableButtonMessage } from './platformCheck.js'
export type { UnavailableButton } from './platformCheck.js'
export { FlowNetwork } from './network.js'
export type { NetworkPosition } from './schema.js'
export { DeviceLacksError, EnvironmentStepError, NetworkUnsupportedError, TransientQueryError, formatError, isEnvironmentStepFailure, markEnvironmentFailure } from './errors.js'
export {
  ENVIRONMENTAL_INPUT_REASONS, InputRefusedError, InputUnconfirmedError, RelayClosedError, RelayHttpError,
  RelayUnavailableError, RequestTimeoutError, SessionEndedError, SessionLeftError, SessionUnavailableError,
} from './sessionErrors.js'
export { SessionChannel, newRequestId } from './sessionChannel.js'
export { parseUITreeResponse, isUIElement, reachRequest, readReachResults, readFieldBody, predatesFieldRoute, PERMANENT_QUERY_STATUSES, type FieldRead } from './uiTreeRead.js'
export type { KeyboardSetOutcome, RelayMsg, ReplayInput } from './sessionChannel.js'
export { SocketFlowDriver, reachTargetOf } from './SocketFlowDriver.js'
export type { SessionDevice } from './SocketFlowDriver.js'
// Flow Capture (#1125): a capture's record turned into a flow, for the dashboard's dialog.
export * from './capture/index.js'
