import { createCli } from './program.js'

process.on('unhandledRejection', (err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})

const cli = createCli()
try {
  cli.parse()
} catch (err) {
  // cac throws on an unknown option or a missing value. For the commands CI runs, 1 means the app failed, so a typo
  // there must not exit with it.
  if (!(err instanceof Error) || err.name !== 'CACError') throw err
  console.error(`✗ ${err.message}`)
  process.exit(['flow', 'build'].includes(cli.matchedCommandName ?? '') ? 2 : 1)
}
