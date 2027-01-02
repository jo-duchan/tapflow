import { createLogger, hasCapability } from '@tapflowio/agent-core'

const logger = createLogger('relay')

/** Agents from before builds were fetched over HTTP. */
export class LegacyInstallerWarnings {
  /** Agent identities already warned about a missing `build-download`. */
  private readonly warned = new Set<string>()

  /**
   * Says once, per agent, that this agent cannot fetch builds over HTTP.
   *
   * **The wording is conditional on purpose.** Such an agent installs perfectly well when it shares
   * the relay's filesystem, which is every `tapflow start`, so "installs will fail" would be false
   * for most of the people who see it. What it cannot do is install from a relay that is somewhere
   * else — and the relay cannot tell which case this is: the dashboard hands agents a **LAN**
   * address even for the same machine (`pickLanAddress`), so the socket's own address answers a
   * different question than the one that matters.
   *
   * Once per identity, because `agent:register` runs again on every reconnect — a Wi-Fi blip or a
   * laptop waking up would otherwise repeat this indefinitely. Same shape as `ProxyWarnings`.
   */
  warn(identity: string, capabilities: string[]): void {
    if (hasCapability(capabilities, 'build-download') || this.warned.has(identity)) return
    this.warned.add(identity)
    logger.warn(
      `[relay] agent ${identity} predates build downloading. If it is not on the same machine as ` +
      'this relay, installing a build will fail — update the agent to match the relay.',
    )
  }
}
