/** `CI` is set by GitHub Actions, GitLab CI, CircleCI, Buildkite and most others (`false`, `0` and empty mean
 *  not CI). Jenkins and Azure Pipelines set no `CI`, so their own markers count too. */
export function runningInCI(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env['CI']
  if (v !== undefined && v !== '' && v.toLowerCase() !== 'false' && v !== '0') return true
  return Boolean(env['JENKINS_URL'] || env['TF_BUILD'])
}

/**
 * The host and the IP address a failed connection names, in the words of node's sockets (`connect ECONNREFUSED
 * 10.0.0.5:4000 - Local (…)`, `getaddrinfo ENOTFOUND host`), of `fetch`'s own timeout, and of TLS, which lists the names a
 * certificate has. An address of this machine stays: it gives nothing away, and which port was tried helps.
 */
export function withoutDialled(text: string): string {
  return text
    .replace(/\b(connect|getaddrinfo|query[A-Z]\w*) (E[A-Z0-9_]+|UNKNOWN) (?!(?:127(?:\.\d{1,3}){3}|::1|localhost)(?::\d+)?(?:[\s,;)]|$))[^\s,;)]+(?: - Local \([^)]*\))?/g, '$1 $2')
    .replace(/\(attempted address(?:es)?: .*?, (timeout: [^)]*)\)/g, '($1)')
    .replace(/(does not match certificate's altnames).*/gs, '$1')
}

/**
 * A text without the relay's address: as it was typed, as a URL of any scheme, its host alone, and what a failed
 * connection names. For what a public repository's readers can open. A CI service masks a secret as it was typed and
 * nothing made from it, and an agent on another Mac reports its own failure to reach the relay in the same words.
 */
export function withoutRelayAddress(text: string, relayUrl: string): string {
  let host: string
  try { host = new URL(relayUrl).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '') } catch { host = '' }
  // Nothing of its own to hide, but an agent on another Mac reaches the same relay by an address that is.
  if (/^(?:localhost|::1|127(?:\.\d{1,3}){3})$/.test(host)) return withoutDialled(text)
  const typed = withoutDialled(relayUrl === '' ? text : text.replaceAll(relayUrl, '***'))
  // `host:4000` reads as a URL with no host, and an empty one would match everywhere.
  if (host === '') return typed
  const name = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const end = '\\]?\\.?(?::\\d+)?(?![\\w-])'
  const url = typed.replace(new RegExp(`\\b(?:wss?|https?)://[^\\s/]*?${name}${end}`, 'gi'), '***')
  // A one-word name gives nothing away, and `mac` can be any word of a message.
  return /[.:]/.test(host) ? url.replace(new RegExp(`(?<![\\w.-])\\[?[\\w.-]*${name}${end}`, 'gi'), '***') : url
}
