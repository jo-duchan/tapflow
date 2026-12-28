import { mergeConfig, defineConfig } from 'vitest/config'
import { sourceFirst } from '../../vitest.shared'

// `sourceFirst`: the MCP client and tools import sibling workspace packages, so tests must not use stale dist output.
// `CI` off: a refusal names the relay outside CI only, and the suite must read the same text in both.
export default mergeConfig(sourceFirst, defineConfig({ test: { env: { CI: '', JENKINS_URL: '', TF_BUILD: '' } } }))
