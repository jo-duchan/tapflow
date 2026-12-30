import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { FLOWS_GUIDE, INSTRUCTIONS, MIGRATION_GUIDE, TESTING_GUIDE } from '../guide.js'
import { registerTools } from '../tools.js'
import { SERVER_VERSION } from '../version.js'
import type { TapflowClient } from '../client.js'

// What an agent pays for, measured the way it pays: the initialize result and the tool list, as a client receives
// them. Every session carries these whether it tests anything or not, so they are held to a number.
async function connect(): Promise<{ client: Client; tools: { name: string }[]; listBytes: number }> {
  const server = new McpServer({ name: 'tapflow', version: SERVER_VERSION }, { instructions: INSTRUCTIONS })
  // Only what the register wrapper calls before every tool; the guide tool touches nothing else.
  registerTools(server, { reconnectIfClosed: async () => {}, releasedByReconnect: () => undefined } as unknown as TapflowClient)
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(b)
  const { tools } = await client.listTools()
  // Bytes as sent, not UTF-16 units: an em dash is one unit and three bytes.
  return { client, tools, listBytes: Buffer.byteLength(JSON.stringify(tools), 'utf8') }
}

// A word that reads as a tool name: snake_case, as every tool here is. Button names share the shape. A name
// misspelled out of that shape (installApp) is not seen at all; widening it would also catch flow steps (openUrl).
const NOT_TOOLS = new Set(['recent_apps', 'volume_up', 'volume_down'])
const toolNamesIn = (text: string) => [...new Set(text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])].filter((w) => !NOT_TOOLS.has(w))

describe('agent guide', () => {
  it('reaches the client as the server instructions', async () => {
    const { client } = await connect()
    expect(client.getInstructions()).toBe(INSTRUCTIONS)
  })

  // Claude Code cuts instructions at 4,096 characters; Codex reads the first 512 as the namespace's description.
  it('keeps the instructions short, with the rules that matter first', () => {
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(2400)
    const head = INSTRUCTIONS.slice(0, 512)
    for (const rule of ['get_testing_guide', 'disconnect_device', 'query_ui_tree']) expect(head).toContain(rule)
  })

  it('holds what every session carries to a budget', async () => {
    const { listBytes } = await connect()
    // Measured at 13.2 KB of tool list plus 1.7 KB of instructions when this was written; the margin is for a sentence, not a tool.
    // 15,491 bytes by the time the flow input steps came, 9 short. They added `tap`'s `holdMs` and three step names to
    // `run_flow` (15,625) instead of a `long_press` and a `pinch` tool, which would have cost 2.6 KB.
    // 15,719 when MCP Flow Capture (L6a) came, 31 short of two tools. Its tools stay listed in every session rather than
    // appearing once a capture opens (`tools/list_changed`): as of 2026-11-26, Codex has that behind a flag that is off
    // and Cursor does not act on it reliably, so a capture opened there would have nothing to call. They cost 1,533 bytes.
    // 17,298 when `tap` took `text` (2 short): 24 bytes for the key and 25 for saying to try it first, since a capture's
    // tap by `text` keeps the name Manual gives and spares its Verify a second reset and replay (#1431 follow-up).
    // 17,347 when `get_testing_guide` took `topic` (#1095): the argument's schema cost 108 bytes, paid for by cutting the
    // tool's description to when to call it, since the server instructions already say what the guide covers.
    // 17,357 in UTF-8 bytes once counted as bytes (#1488 review): every count above was UTF-16 units, 10 short of the
    // bytes then. Cut to 17,327 by leaving `get_testing_guide`'s description to when to call it.
    // 17,725 when connect_device took `reset` and `buildId` (#1095): a capture that opens on the reset its Verify replays
    // from, so a permission or keychain sign-in the agent walked past is in the flow. Raised rather than squeezed, by the
    // maintainer's call: 398 bytes, most of them the warning that the reset clears every app's keychain on iOS.
    // 17,755 before the flows topic (2026-12-19); its pointers in get_testing_guide and capture_flow, and the enum value,
    // are paid for by moving run_flow's step list into the topic, which the description now points to.
    // 19,056 with the three recording tools (#1065, 2026-12-30): start_recording, stop_recording and
    // recording_status, plus boot_device's acceptH264. Their descriptions were cut to when to call them and
    // the one warning that matters (iOS streams JPEG, which cannot be recorded); the rest is schema overhead
    // three new tools cannot avoid. Raised for them rather than squeezed out of other tools' warnings.
    expect(listBytes + Buffer.byteLength(INSTRUCTIONS, 'utf8')).toBeLessThanOrEqual(19_056)
  })

  it('returns the testing guide only when asked, and keeps it bounded', async () => {
    const { client } = await connect()
    const res = await client.callTool({ name: 'get_testing_guide', arguments: {} })
    expect((res.content as { type: string; text: string }[])[0].text).toBe(TESTING_GUIDE)
    expect(TESTING_GUIDE.length).toBeLessThanOrEqual(6000)
  })

  // Migrating another tool's tests is a task of its own, asked for by topic, so a session that only tests never reads it.
  it('returns the migration guide only for its topic, and keeps it bounded', async () => {
    const { client, tools } = await connect()
    const res = await client.callTool({ name: 'get_testing_guide', arguments: { topic: 'migration' } })
    expect((res.content as { type: string; text: string }[])[0].text).toBe(MIGRATION_GUIDE)
    expect(MIGRATION_GUIDE.length).toBeLessThanOrEqual(1500)
    expect(MIGRATION_GUIDE).not.toBe(TESTING_GUIDE)
    // The tool says the topic exists, or no agent would know to ask for it.
    expect(tools.find((t) => t.name === 'get_testing_guide')).toMatchObject({ description: expect.stringMatching(/migration/) })
  })

  // The testing guide sits at its bound, so what only a flow needs is asked for by topic (2026-12-19), the bound left alone.
  it('returns the flows guide for its topic, points to it from the guide and the flow tools, and keeps it bounded', async () => {
    const { client, tools } = await connect()
    const res = await client.callTool({ name: 'get_testing_guide', arguments: { topic: 'flows' } })
    expect((res.content as { type: string; text: string }[])[0].text).toBe(FLOWS_GUIDE)
    expect(FLOWS_GUIDE.length).toBeLessThanOrEqual(3000)
    // Moved, not copied: the capture, edit and replay rules live in one place, each line checked by a phrase of its own.
    for (const moved of ['list_captured_steps', 'One flow per scenario', 'Edit YAML only to repair', 'Never loosen an assertion', 'Selectors: id']) {
      expect(TESTING_GUIDE).not.toContain(moved)
      expect(FLOWS_GUIDE).toContain(moved)
    }
    expect(FLOWS_GUIDE).toContain('assertField')
    // Every agent of the 3rd migration trial first wrote Maestro's layout, and four put { text } in a selector (12-20).
    expect(FLOWS_GUIDE).toMatch(/A flow is one mapping: name, appId, steps \(a list\) — not Maestro's appId, ---, list\./)
    expect(FLOWS_GUIDE).toMatch(/\{ text, timeout \} is the bare string: an id first, then a label, then part of one; a value takes \{ label, exact: true \}/)
    expect(FLOWS_GUIDE).toMatch(/timeout, in seconds; Maestro's is ms/)
    // A check a capture cannot record goes in through run_flow while capturing, which records it as a step Verify replays:
    // editing the saved YAML was the only way the guide gave, and a flow with a secret cannot be replayed by run_flow
    // (v0.36 migration trial, 12-20).
    expect(FLOWS_GUIDE).toMatch(/cannot record \(assertField, assertNotVisible[^\n]*while capturing: read the screen, then run it with run_flow, without buildId so the app is not reinstalled/)
    expect(MIGRATION_GUIDE).toMatch(/assertField, and one that something is gone as assertNotVisible: run_flow it while capturing/)
    expect(INSTRUCTIONS).toMatch(/check capture cannot record with run_flow while capturing/)
    // A password keeps the name CI already sets for it.
    expect(MIGRATION_GUIDE).toMatch(/secret[^\n]*after the environment variable the source reads it from/)
    // What must be known before a capture stays where every tester reads it.
    expect(TESTING_GUIDE).toMatch(/capture_flow resets the device/)
    // Pointed to before the agent opens a capture or edits a flow, not only once it is about to save one; and the topic
    // list closes the guide, so an agent reading only that far learns both exist.
    expect(TESTING_GUIDE).toMatch(/Before you open a capture[^\n]*or edit a flow[^\n]*topic flows/)
    expect(TESTING_GUIDE.trimEnd().split('\n').at(-1)).toMatch(/^Topics[^\n]*flows[^\n]*migration/)
    expect(MIGRATION_GUIDE).toMatch(/topic flows/)
    // get_run leads to editing a CI run's flow, the one way to the topic that captures nothing.
    for (const name of ['get_testing_guide', 'capture_flow', 'run_flow', 'get_run']) {
      expect(tools.find((t) => t.name === name)).toMatchObject({ description: expect.stringMatching(/topic flows/) })
    }
  })

  // A guide that sends the agent to a tool that does not exist costs a failed call and the agent's trust in the rest.
  it('names only tools that are registered', async () => {
    const { tools } = await connect()
    const registered = new Set(tools.map((t) => t.name))
    for (const text of [INSTRUCTIONS, TESTING_GUIDE, FLOWS_GUIDE, MIGRATION_GUIDE]) {
      const named = toolNamesIn(text)
      expect(named.length).toBeGreaterThan(3)
      expect(named.filter((n) => !registered.has(n))).toEqual([])
    }
  })

  it("announces the package's own version", () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8')) as { version: string }
    expect(SERVER_VERSION).toBe(pkg.version)
  })
})
