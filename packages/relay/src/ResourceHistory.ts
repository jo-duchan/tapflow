import type { AgentResources } from '@tapflowio/protocol'
import { getDb } from './db.js'

/**
 * Each Mac's CPU and memory over time, for the dashboard's charts: every reading is held for up to a minute, then one
 * average per agent is stored and kept for 30 days. The last minute before the relay stops is not stored.
 */
export class ResourceHistory {
  private buffers = new Map<string, { cpu: number[]; mem: number[] }>()
  private purgeTimer: ReturnType<typeof setInterval> | null = null
  private flushTimer: ReturnType<typeof setInterval> | null = null

  start(): void {
    this.purge()
    // periodic: relay-purge
    this.purgeTimer = setInterval(() => this.purge(), 24 * 60 * 60 * 1000)
    this.purgeTimer.unref()
    // periodic: relay-flush-resources
    this.flushTimer = setInterval(() => this.flush(), 60_000)
    this.flushTimer.unref()
  }

  stop(): void {
    if (this.purgeTimer) { clearInterval(this.purgeTimer); this.purgeTimer = null }
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null }
  }

  add(agentName: string, resources: AgentResources): void {
    const buf = this.buffers.get(agentName) ?? { cpu: [], mem: [] }
    buf.cpu.push(resources.cpuPercent)
    buf.mem.push((resources.memUsedMB / resources.memTotalMB) * 100)
    this.buffers.set(agentName, buf)
  }

  private purge(): void {
    getDb().prepare(`DELETE FROM agent_resources WHERE recorded_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-30 days')`).run()
  }

  private flush(): void {
    if (this.buffers.size === 0) return
    const db = getDb()
    const insert = db.prepare('INSERT INTO agent_resources (agent_name, cpu_percent, mem_percent) VALUES (?, ?, ?)')
    db.transaction(() => {
      for (const [agentName, buf] of this.buffers.entries()) {
        if (buf.cpu.length === 0) continue
        const avgCpu = buf.cpu.reduce((a, b) => a + b, 0) / buf.cpu.length
        const avgMem = buf.mem.reduce((a, b) => a + b, 0) / buf.mem.length
        insert.run(agentName, avgCpu, avgMem)
      }
    })()
    this.buffers.clear()
  }
}
