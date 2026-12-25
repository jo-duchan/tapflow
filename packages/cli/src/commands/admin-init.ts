import { text, password, isCancel, cancel } from '@clack/prompts'
import { config, assertInstallDir } from '@tapflowio/relay'
import { createSpinner, banner, step } from '../lib/print.js'
import { isInteractive } from '../lib/interactive.js'
import { localRelayBase, relayFetch } from '../lib/relayFetch.js'

export interface InitOptions {
  relay?: string
}

export async function cmdAdminInit(opts: InitOptions): Promise<void> {
  assertInstallDir()
  // **Both ends, before either question.** Self-hosting sends headless servers here, and a run that
  // cannot answer used to draw the email prompt, never settle, and exit **0** with no account
  // created and no spinner — indistinguishable from success to the script that called it. Failing
  // is the honest answer: there is no flag to create an admin without being asked.
  if (!isInteractive()) {
    banner('error', 'A terminal is required', [
      'tapflow admin init asks for an email and a password, so it needs stdin and stdout to be a terminal.',
      'Run it from a terminal, or create the first admin from the relay\'s setup page in a browser.',
    ])
    process.exit(1)
  }
  const defaultRelay = config.relay.url ?? localRelayBase()
  const baseUrl = (opts.relay ?? defaultRelay).replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://')

  const email = await text({
    message: 'Admin email',
    placeholder: 'admin@yourteam.com',
    validate: (v) => !v?.trim() ? 'Required' : undefined,
  })
  if (isCancel(email)) { cancel('Cancelled.'); process.exit(0) }

  const pw = await password({
    message: 'Password',
    validate: (v) => (v?.length ?? 0) < 8 ? 'Must be at least 8 characters' : undefined,
  })
  if (isCancel(pw)) { cancel('Cancelled.'); process.exit(0) }

  const spinner = createSpinner('Creating admin account...')
  spinner.start()

  let res: Response | null = null
  try {
    res = await relayFetch(`${baseUrl}/api/v1/auth/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password: pw }),
    })
  } catch {
    spinner.stop(false)
    banner('error', 'Could not connect to relay', [
      `Relay not found at ${baseUrl}`,
      'Run tapflow start first, then tapflow admin init.',
    ])
    process.exit(1)
  }

  if (!res.ok) {
    spinner.stop(false)
    let errorMsg: string | undefined
    try {
      const ct = res.headers.get('content-type') ?? ''
      if (ct.includes('application/json')) {
        const data = await res.json() as { error?: string }
        errorMsg = data.error
      }
    } catch { /* non-JSON body — ignore */ }
    if (res.status === 403 && errorMsg === 'Already initialized') {
      banner('error', 'Already initialized', [
        'An admin account already exists.',
        'Use Settings → Team in the dashboard to manage users.',
      ])
    } else if (res.status === 403) {
      // The relay answers 403 for two different refusals: initialization
      // from off the relay host, and an admin that already exists. Print
      // what the relay actually said instead of assuming the second (#1336).
      // The Docker image ships only the relay, without the CLI (Dockerfile:65),
      // so a containerised relay cannot run this command at all — the hint
      // points at the environment variables the relay reads instead, and a
      // 403 with no JSON body (a proxy, say) no longer reads as an admin
      // that already exists.
      banner('error', 'Initialization refused', [
        errorMsg ?? 'The relay refused initialization (HTTP 403).',
        'In Docker, set TAPFLOW_ADMIN_EMAIL and TAPFLOW_ADMIN_PASSWORD to create the first admin account.',
      ])
    } else {
      banner('error', 'Failed to create admin', [errorMsg ?? `HTTP ${res.status}`])
    }
    process.exit(1)
  }

  spinner.stop(true)
  banner('success', 'Admin account created', [`Email: ${email.trim()}`])
  step(`Open ${baseUrl} to sign in`)
}
