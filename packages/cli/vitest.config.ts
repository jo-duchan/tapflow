import { mergeConfig, defineConfig } from 'vitest/config'
import { sourceFirst } from '../../vitest.shared'

// `sourceFirst`: this package's tests import a sibling, and must see its source rather than the
// last thing built of it. See vitest.shared.ts.
// `CI` off: messages and links leave the relay's address out in CI, so a test would read one text here and another there.
// A test of the CI side stubs it on.
export default mergeConfig(sourceFirst, defineConfig({ test: { env: { CI: '', JENKINS_URL: '', TF_BUILD: '' } } }))
