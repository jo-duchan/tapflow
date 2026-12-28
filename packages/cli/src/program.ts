import { readFileSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'
import { cac, type CAC } from 'cac'

const __dirname = dirname(fileURLToPath(import.meta.url))
const { version } = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8')) as { version: string }
import { cmdInitConfig } from './commands/init.js'
import { cmdAdminInit } from './commands/admin-init.js'
import { cmdDoctor } from './commands/doctor.js'
import { cmdSetup } from './commands/setup.js'
import { cmdDevices } from './commands/devices.js'
import { cmdBoot } from './commands/boot.js'
import { cmdStart } from './commands/start.js'
import { cmdRelayStart } from './commands/relay-start.js'
import { cmdAgentStart } from './commands/agent-start.js'
import { cmdTokenSet, cmdTokenStatus } from './commands/token.js'
import { cmdBuildLatest, cmdBuildUpload, type BuildOptions } from './commands/build.js'
import { cmdReset } from './commands/reset.js'
import { cmdStatus } from './commands/status.js'
import { cmdLogs } from './commands/logs.js'
import { cmdFlowRun, secretArg, tagsArg, type FlowRunOptions, type TagsArg } from './commands/flow-run.js'
import { cmdFlowImport, rawOption, type FlowImportOptions } from './commands/flow-import.js'
import { cmdMigrate, cmdMigrateDataDir, cmdMigrateNetFilter } from './commands/migrate.js'

// Options a `flow` subcommand does not take, by the key cac parses them into. A `--no-*` option is set to `false` when
// given and `true` otherwise, so only `false` means it was typed.
export const RUN_ONLY_OPTIONS: Record<string, string> = {
  relay: '--relay', token: '--token', session: '--session', device: '--device', build: '--build', install: '--no-install',
  junit: '--junit', artifacts: '--artifacts', timeout: '--timeout', serviceTier: '--service-tier', keep: '--keep',
  admissionTimeout: '--admission-timeout', record: '--no-record', reset: '--no-reset', includeTags: '--include-tags',
  excludeTags: '--exclude-tags', parallel: '--parallel', platform: '--platform', secret: '--secret',
  retries: '--retries', failOnFlaky: '--fail-on-flaky', result: '--result', summary: '--summary',
  dashboardUrl: '--dashboard-url',
}
/** What `build latest` takes and `build upload` does not: the file says both. */
export const LATEST_ONLY_OPTIONS: Record<string, string> = { platform: '--platform', app: '--app' }
export const IMPORT_ONLY_OPTIONS: Record<string, string> = {
  from: '--from', out: '--out', env: '--env', overwrite: '--overwrite', agent: '--agent', agentTimeout: '--agent-timeout',
  limit: '--limit', yes: '--yes',
}
/** Run options `flow import --agent` takes too: the device and build its units are captured and replayed on, and the
 *  relay and token its device wait and gates reach. */
export const AGENT_IMPORT_OPTIONS = new Set(['device', 'build', 'relay', 'token'])
const NEGATED = new Set(['install', 'record', 'reset'])
// Matches an Options-section line whose flag list contains a `--no-*` flag (including aliased forms like `-N, --no-foo`).
const NEGATED_OPTION_LINE = /^\s+(?:-[^\s,]+, ?)*--no-\S/

/** The run options given to `flow import` that it does not take; those `--agent` uses are cmdFlowImport's to judge. */
export function importMisplaced(opts: object): string[] {
  return misplaced(opts, RUN_ONLY_OPTIONS).filter((flag) => !AGENT_IMPORT_OPTIONS.has(flag.slice(2)))
}

export function misplaced(opts: object, options: Record<string, string>): string[] {
  const given = opts as Record<string, unknown>
  return Object.entries(options)
    .filter(([key]) => (NEGATED.has(key) ? given[key] === false : given[key] !== undefined))
    .map(([, flag]) => flag)
}

/**
 * The whole command surface, built without parsing anything.
 *
 * Split from `index.ts` so a test can walk the real definition — `cli.commands` and their options —
 * rather than re-reading this file as text. `src/__tests__/cliDocsParity.test.ts` compares it with
 * `docs/reference/cli.md` in both directions. Importing this module parses no argv and installs no
 * process handlers; `index.ts` does both.
 */
export function createCli(): CAC {
  const cli = cac('tapflow')

  cli
    .command('init', 'Scaffold tapflow.config.json interactively')
    .option('--tunnel <provider>', 'Tunnel provider: tailscale or rathole')
    .option('--force', 'Overwrite existing tapflow.config.json')
    .action((opts: { tunnel?: string; force?: boolean }) => cmdInitConfig(opts))

  cli
    .command('admin <subcommand>', 'Admin account commands (subcommand: init)')
    .option('--relay <url>', 'Relay URL (default: http://localhost:4000)')
    .action((subcommand: string, opts: { relay?: string }) => {
      if (subcommand === 'init') return cmdAdminInit(opts)
      console.error(`Unknown subcommand: admin ${subcommand}`)
      process.exit(1)
    })

  cli
    .command('doctor [platform]', 'Check system prerequisites (ios | android; omit for all)')
    .option('--json', 'Output machine-readable JSON')
    .action((platform: string | undefined, opts: { json?: boolean }) => cmdDoctor({ ...opts, platform }))

  cli
    .command('setup [platform]', 'Set up the environment (ios | android; omit to auto-detect)')
    .action((platform?: string) => cmdSetup(platform))

  cli
    .command('devices', 'List available iOS simulators and Android AVDs')
    .action(() => cmdDevices())

  cli
    .command('boot <name>', 'Boot a simulator by name or UDID')
    .action((name: string) => cmdBoot(name))

  cli
    .command('start', 'Start relay and available agents locally (local dev shortcut)')
    .option('--platform <platform>', 'Platform to start: registered key or all (default: auto-detect)')
    .option('--device <name>', 'iOS Simulator name or UDID to use')
    .action((opts: { platform?: string; device?: string }) => cmdStart(opts))

  cli
    .command('relay <subcommand>', 'Relay server commands (subcommand: start)')
    .option('--port <n>', 'Port to listen on (default: 4000)')
    .option('--tunnel <provider>', 'Tunnel provider to use (e.g. rathole). Requires tunnel config in tapflow.config.json')
    .action((subcommand: string, opts: { port?: number; tunnel?: string }) => {
      if (subcommand === 'start') return cmdRelayStart(opts)
      console.error(`Unknown subcommand: relay ${subcommand}`)
      process.exit(1)
    })

  cli
    .command('agent <subcommand>', 'Agent commands (subcommand: start)')
    .option('--relay <url>', 'Relay WebSocket URL (default: ws://localhost:4000)')
    .option('--platform <platform>', 'Platform to start: registered key or all (default: auto-detect)')
    .option('--device <name>', 'iOS Simulator name or UDID to use')
    .option('--token <pat>', "PAT with 'agent' scope for remote relays (or TAPFLOW_AGENT_TOKEN)")
    .action((subcommand: string, opts: { relay?: string; platform?: string; device?: string; token?: string }) => {
      if (subcommand === 'start') return cmdAgentStart(opts)
      console.error(`Unknown subcommand: agent ${subcommand}`)
      process.exit(1)
    })

  cli
    .command('token <subcommand>', 'Token commands (subcommand: set | status)')
    .option('--relay <url>', 'Relay URL the token is for (default: TAPFLOW_RELAY_URL, else ws://localhost:4000)')
    .action(async (subcommand: string, opts: { relay?: string }) => {
      // A prompt nobody answers (a TTY with no one on the other end) never settles, and node exits when the loop
      // empties; without this that exit is 0 with nothing stored. A normal return overwrites it.
      process.exitCode = 1
      if (subcommand === 'set') process.exitCode = await cmdTokenSet(opts)
      else if (subcommand === 'status') process.exitCode = await cmdTokenStatus(opts)
      else {
        console.error(`Unknown subcommand: token ${subcommand} (expected: set | status)`)
        process.exit(1)
      }
    })

  cli
    .command('reset', 'Shut down all simulators')
    .action(() => cmdReset())

  cli
    .command('status', 'Show connected agents, devices, and active sessions')
    .option('--relay <url>', 'Relay URL (default: ws://localhost:4000)')
    .action((opts: { relay?: string }) => cmdStatus(opts))

  cli
    .command('logs', 'Show recent relay log entries (on the relay host)')
    .option('--relay <url>', 'Relay URL on this machine (default: http://localhost:<local.port>)')
    .option('--lines <n>', 'Number of lines to show', { default: 100 })
    .action((opts: { relay?: string; lines?: number }) => cmdLogs(opts))

  cli
    .command('build <subcommand> [...files]', 'Put a build on the relay or find one there, and print its id (subcommand: upload | latest)')
    .option('--relay <url>', 'Relay URL (default: ws://localhost:4000)')
    .option('--token <token>', 'PAT with the builds:write scope (or TAPFLOW_TOKEN env, or ~/.config/tapflow/credentials.json)')
    .option('--label <text>', 'upload: a note on the build, such as its branch. latest: only builds with exactly this label')
    .option('--status <status>', 'upload: the review status it starts with. latest: only builds with this status (Backlog, In Progress, Done or Rejected)')
    .option('--platform <platform>', 'latest only: ios or android')
    .option('--app <id>', 'latest only: the bundle ID or package name of the app')
    .action(async (subcommand: string, files: string[], parsed: object) => {
      if (subcommand !== 'upload' && subcommand !== 'latest') {
        console.error(`unknown build subcommand: ${subcommand} (expected: upload | latest)`)
        process.exit(2)
      }
      if (subcommand === 'upload') {
        const latestOnly = misplaced(parsed, LATEST_ONLY_OPTIONS)
        if (latestOnly.length > 0) {
          console.error(`${latestOnly.join(', ')} ${latestOnly.length === 1 ? 'applies' : 'apply'} to \`build latest\` only`)
          process.exit(2)
        }
      }
      // As typed: cac reads `--label 007` as 7 and `--label ""` as 0, and a branch can be called either.
      const opts: BuildOptions = {}
      for (const key of ['relay', 'token', 'label', 'status', 'platform', 'app'] as const) {
        const value = rawOption(process.argv, `--${key}`)
        if (value !== undefined) opts[key] = value
      }
      process.exitCode = await (subcommand === 'upload' ? cmdBuildUpload(files, opts) : cmdBuildLatest(files, opts))
    })

  cli
    .command('flow <subcommand> [...files]', 'Deterministic flow commands (subcommand: run | import)')
    .option('--relay <url>', 'Relay URL (default: ws://localhost:4000)')
    .option('--token <token>', 'PAT for a remote relay (or TAPFLOW_TOKEN env, or ~/.config/tapflow/credentials.json)')
    .option('--session <id>', "Target session id, for when --device matches more than one device (the MCP server's list_devices shows it)")
    .option('--device <name>', 'Target device by name (boots it when shut down)')
    .option('--build <id>', 'Build under test — installed before the run, launched by the launchApp step')
    .option('--no-install', 'Skip installing --build before the run')
    .option('--junit <path>', 'Write a JUnit XML report')
    .option('--result <path>', 'Write what the run came to as JSON: its exit code, run id and flow counts')
    .option('--summary <path>', 'Append a Markdown table of the results, such as to $GITHUB_STEP_SUMMARY')
    .option('--dashboard-url <url>', "The dashboard's address for the link to the run's page, which is then printed in CI too")
    .option('--artifacts <dir>', 'Failure screenshot directory (default: .tapflow/artifacts)')
    .option('--timeout <seconds>', 'Default per-selector wait (default: 10)')
    .option('--service-tier <tier>', 'Services the device boots with: stock, lean or slim (iOS 18.5+; default: the agent\'s setting)')
    .option('--keep <features>', 'Features to keep on under --service-tier (comma-separated, e.g. push,photos)')
    .option('--admission-timeout <seconds>', 'How long to wait while another device boots on the same Mac, or the Mac is over its CPU or memory limit (default: 600)')
    .option('--no-record', 'Do not record this run on the relay')
    .option('--no-reset', 'Keep what earlier runs left on the device (by default the run resets app data, keychain, privacy grants, pasteboard and location)')
    .option('--include-tags <tags>', 'Run only flows tagged with at least one of these (comma-separated)')
    .option('--exclude-tags <tags>', 'Skip flows tagged with any of these (comma-separated); wins over --include-tags')
    .option('--parallel <n>', 'Share the flows across up to n devices the relay chooses and boots (1-16)')
    .option('--platform <platform>', 'ios or android: the platform of a --parallel run without --build')
    .option('--secret <name>', 'An environment variable an inputText { secret: NAME } step may type; repeat for each')
    .option('--retries <n>', 'Run a flow that failed on the app again, up to n times (0-3); one that then passes is reported as flaky')
    .option('--fail-on-flaky', 'Exit 1 when a flow passed only on a retry (needs --retries)')
    .option('--from <format>', 'import only: the format of the flows to convert (maestro)')
    .option('--out <dir>', 'import only: where converted flows are written (default: .tapflow/flows)')
    .option('--env <KEY=VALUE>', 'import only: a value for ${KEY} in the source flows (repeatable)')
    .option('--overwrite', 'import only: replace converted flows and reports that already exist')
    .option('--agent <command>', 'import only: your AI agent CLI, run once per flow or test file left to finish (needs --device and --build)')
    .option('--agent-timeout <minutes>', 'import only: how long one agent run may take (default: 20)')
    .option('--limit <n>', 'import only: run the agent on at most n flows or test files')
    .option('--yes', 'import only: run the agent without asking first')
    .action(async (subcommand: string, files: string[], opts: Omit<FlowRunOptions, 'includeTags' | 'excludeTags' | 'secret'> & FlowImportOptions & {
      build?: string | number; timeout?: string | number; admissionTimeout?: string | number; includeTags?: TagsArg; excludeTags?: TagsArg
      parallel?: string | number; secret?: TagsArg; retries?: string | number
    }) => {
      // cac offers every option to every subcommand, so one that belongs to the other is refused rather than
      // ignored: an option that silently does nothing reads as one that worked.
      if (subcommand === 'import') {
        // --device and --build go with --agent; without it, cmdFlowImport names them as needing it.
        const runOnly = importMisplaced(opts)
        if (runOnly.length > 0) {
          console.error(`${runOnly.join(', ')} ${runOnly.length === 1 ? 'applies' : 'apply'} to \`flow run\` only`)
          process.exit(2)
        }
        // cac reads `--out 007` as 7 and `--out ""` as 0; the directory is the text as typed.
        const out = typeof opts.out === 'number' ? rawOption(process.argv, '--out') ?? opts.out : opts.out
        process.exitCode = await cmdFlowImport(files, { ...opts, out })
        return
      }
      if (subcommand !== 'run') {
        console.error(`unknown flow subcommand: ${subcommand} (expected: run | import)`)
        process.exit(2)
      }
      const importOnly = misplaced(opts, IMPORT_ONLY_OPTIONS)
      if (importOnly.length > 0) {
        console.error(`${importOnly.join(', ')} ${importOnly.length === 1 ? 'applies' : 'apply'} to \`flow import\` only`)
        process.exit(2)
      }
      return cmdFlowRun(files, {
        ...opts,
        build: opts.build !== undefined ? Number(opts.build) : undefined,
        timeout: opts.timeout !== undefined ? Number(opts.timeout) : undefined,
        admissionTimeout: opts.admissionTimeout !== undefined ? Number(opts.admissionTimeout) : undefined,
        parallel: opts.parallel !== undefined ? Number(opts.parallel) : undefined,
        // cac reads `--retries ""` as 0: an unset variable in CI would turn retries off with nothing said.
        retries: opts.retries === undefined ? undefined : rawOption(process.argv, '--retries') === '' ? NaN : Number(opts.retries),
        includeTags: tagsArg(opts.includeTags),
        excludeTags: tagsArg(opts.excludeTags),
        secret: secretArg(opts.secret),
        // As typed: cac reads `--result ""` as 0, which is a file descriptor.
        ...(opts.result !== undefined ? { result: rawOption(process.argv, '--result') ?? String(opts.result) } : {}),
        ...(opts.summary !== undefined ? { summary: rawOption(process.argv, '--summary') ?? String(opts.summary) } : {}),
        ...(opts.dashboardUrl !== undefined ? { dashboardUrl: rawOption(process.argv, '--dashboard-url') ?? String(opts.dashboardUrl) } : {}),
      })
    })

  cli
    .command('migrate [subcommand]', 'Run every migration this install needs, or one (subcommand: data-dir | net-filter)')
    // Named for what it ignores rather than `--force`. `migrate` is one command with a positional, so
    // cac offers every option to every subcommand and the help text cannot say otherwise — a flag
    // called `--force` here would read as `init --force` does (overwrite a file) rather than as this
    // (replace a network filter while somebody is testing through it).
    .option('--ignore-running-devices', 'net-filter only: replace the filter even though devices are in use')
    .action((subcommand: string | undefined, options: { ignoreRunningDevices?: boolean }) => {
      if (subcommand === undefined) {
        // Each migration runs with its defaults here: a flag that belongs to one step would read as
        // applying to all of them.
        if (options.ignoreRunningDevices) {
          console.error('--ignore-running-devices applies to `migrate net-filter` only.')
          process.exit(1)
        }
        return cmdMigrate()
      }
      if (subcommand === 'data-dir') {
        // **Rejected rather than ignored**, for the same reason the flag is named that way: cac accepts
        // it here, and an option that silently does nothing reads as one that worked.
        if (options.ignoreRunningDevices) {
          console.error('--ignore-running-devices applies to `migrate net-filter` only.')
          process.exit(1)
        }
        return cmdMigrateDataDir()
      }
      if (subcommand === 'net-filter') {
        return cmdMigrateNetFilter({ ignoreRunningDevices: options.ignoreRunningDevices })
      }
      console.error(`Unknown subcommand: migrate ${subcommand}`)
      process.exit(1)
    })

  // cac sets `config.default = true` on every `--no-*` option so parsing yields `{ install: true }` when omitted,
  // and `outputHelp()` prints that internal default verbatim on the negated flag (`--no-install ... (default: true)`).
  // Strip that synthetic suffix from negated option lines so `--help` does not imply `--no-*` is enabled by default.
  cli.help((sections) =>
    sections.map((section) =>
      section.title !== 'Options'
        ? section
        : {
            ...section,
            body: section.body
              .split('\n')
              .map((line) => (NEGATED_OPTION_LINE.test(line) ? line.replace(/ \(default: true\)$/, '') : line))
              .join('\n'),
          },
    ),
  )
  // cac hands the parser a boolean option's camelCase name only, so `--fail-on-flaky a.yaml` read `a.yaml` as its value
  // and the flow went unrun with nothing said. The name as typed is added; `name` and the parsed key stay as they were. Not to a
  // negated one, which cac already registers dashed and would then refuse as unknown.
  for (const command of cli.commands) {
    for (const option of command.options) {
      const typed = /^--([a-z]+(?:-[a-z]+)+)$/.exec(option.rawName)?.[1]
      if (option.isBoolean && !option.negated && typed && !option.names.includes(typed)) option.names.push(typed)
    }
  }
  cli.version(version)
  return cli
}
