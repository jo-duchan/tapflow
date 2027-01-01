import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseDiscoveryIni, consolePortFromSerial, grpcPortOf } from '../emulator/discovery'

// A real emulator discovery .ini (trimmed).
const SAMPLE = `emulator.build=15507667
avd.id=Galaxy_S23_API_35
port.serial=5554
port.adb=5555
avd.name=Galaxy S23 API 35
cmdline="emulator" "-avd" "Galaxy_S23_API_35" "-grpc" "8554"
grpc.port=8554
`

describe('parseDiscoveryIni', () => {
  it('extracts console port, grpc port, and avd id', () => {
    expect(parseDiscoveryIni(SAMPLE)).toEqual({ consolePort: 5554, grpcPort: 8554, avdId: 'Galaxy_S23_API_35' })
  })

  it('returns nulls when fields are absent', () => {
    expect(parseDiscoveryIni('emulator.build=1\n')).toEqual({ consolePort: null, grpcPort: null, avdId: null })
  })

  it('does not confuse port.adb with port.serial', () => {
    expect(parseDiscoveryIni(SAMPLE).consolePort).toBe(5554) // not 5555
  })

  it('reads a non-default grpc port (the multi-emulator fix)', () => {
    const ini = 'port.serial=5556\ngrpc.port=8556\n'
    expect(parseDiscoveryIni(ini)).toMatchObject({ consolePort: 5556, grpcPort: 8556 })
  })
})

describe('consolePortFromSerial', () => {
  it('parses emulator-NNNN', () => {
    expect(consolePortFromSerial('emulator-5554')).toBe(5554)
    expect(consolePortFromSerial('emulator-5582')).toBe(5582)
  })
  it('returns null for non-emulator serials', () => {
    expect(consolePortFromSerial('R5CT30XXXX')).toBeNull()
    expect(consolePortFromSerial('emulator-')).toBeNull()
  })
})

describe('grpcPortOf', () => {
  const dirs: string[] = []
  afterEach(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })

  function makeRunningDir(inis: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-disco-'))
    dirs.push(dir)
    for (const [name, text] of Object.entries(inis)) fs.writeFileSync(path.join(dir, name), text)
    return dir
  }

  it('returns the grpc port for the matching serial', () => {
    const dir = makeRunningDir({
      'pid_100.ini': 'port.serial=5554\ngrpc.port=8554\n',
      'pid_200.ini': 'port.serial=5556\ngrpc.port=8556\n',
    })
    expect(grpcPortOf('emulator-5554', null, dir)).toBe(8554)
    expect(grpcPortOf('emulator-5556', null, dir)).toBe(8556)
  })

  it('takes the newest file when a crashed emulator left one for the same console port', () => {
    const dir = makeRunningDir({
      'pid_100.ini': 'port.serial=5554\ngrpc.port=8554\n',
      'pid_200.ini': 'port.serial=5554\ngrpc.port=8556\n',
      'pid_300.ini': 'port.serial=5554\ngrpc.port=8558\n',
    })
    for (const [name, at] of [['pid_100.ini', 1_000], ['pid_200.ini', 3_000], ['pid_300.ini', 2_000]] as const) {
      fs.utimesSync(path.join(dir, name), at, at)
    }
    expect(grpcPortOf('emulator-5554', null, dir)).toBe(8556)
  })

  it('chooses the advertised port, then the launch port, then 8554, and never one another emulator advertises', () => {
    const dir = makeRunningDir({
      'pid_100.ini': 'port.serial=5554\ngrpc.port=8554\n',
      'pid_200.ini': 'port.serial=5556\ngrpc.port=8556\n',
    })
    expect(grpcPortOf('emulator-5556', 8554, dir)).toBe(8556)
    expect(grpcPortOf('emulator-5558', 8558, dir)).toBe(8558)
    expect(grpcPortOf('emulator-5558', 8556, dir)).toBeNull()
    expect(grpcPortOf('emulator-5558', null, dir)).toBeNull()
    expect(grpcPortOf('emulator-5558', null, '/no/such/dir')).toBe(8554)
  })
})
