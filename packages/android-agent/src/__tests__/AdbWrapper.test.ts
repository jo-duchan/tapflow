import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { PlatformError, ValidationError } from '@tapflowio/agent-core'
import { AdbWrapper, DumpNoXmlError } from '../AdbWrapper'
import type { AdbRunner } from '../adb'

function mockRunner(responses: {
  devices?: string
  avds?: string[]
  avdName?: string
  osVersion?: string
  screenSize?: string
  uiDump?: string
  /** The AVDs an emulator process holds; null when that cannot be told; absent for a runner without the method. */
  running?: string[] | null
} = {}): AdbRunner {
  return {
    exec: vi.fn(async (...args: string[]) => {
      if (args[0] === 'devices') {
        return responses.devices ?? 'List of devices attached\n'
      }
      if (args.includes('emu') && args.includes('avd') && args.includes('name')) {
        return `${responses.avdName ?? ''}\nOK\n`
      }
      if (args.includes('ro.build.version.release')) {
        return `${responses.osVersion ?? '14'}\n`
      }
      if (args.includes('wm') && args.includes('size')) {
        return `Physical size: ${responses.screenSize ?? '1080x2400'}\n`
      }
      if (args.includes('uiautomator')) {
        return responses.uiDump ?? ''
      }
      return ''
    }),
    execBinary: vi.fn().mockResolvedValue(Buffer.from('PNG')),
    listAvds: vi.fn().mockResolvedValue(responses.avds ?? []),
    ...(responses.running === undefined ? {} : {
      runningAvds: vi.fn().mockResolvedValue(responses.running === null ? null : new Set(responses.running)),
    }),
  }
}

describe('AdbWrapper', () => {
  // #1085. The periodic re-read must not move the serial map a boot is relying on.
  describe('peekDevices', () => {
    it('lists what listDevices lists without touching the serial map', async () => {
      const runner = mockRunner({
        avds: ['Pixel_8_API_34', 'Pixel_9'],
        devices: 'List of devices attached\nemulator-5554\tdevice\n',
        avdName: 'Pixel_8_API_34',
        osVersion: '14',
      })
      const wrapper = new AdbWrapper(runner)
      // A boot that set its serial before adb lists the emulator.
      wrapper.setSerial('avd:Pixel_9', 'emulator-5556')
      const peeked = await wrapper.peekDevices()
      expect(peeked).toEqual([
        { id: 'avd:Pixel_8_API_34', name: 'Pixel_8_API_34', platform: 'android', status: 'booted', osVersion: 'Android 14' },
        { id: 'avd:Pixel_9', name: 'Pixel_9', platform: 'android', status: 'shutdown', osVersion: undefined },
      ])
      expect(wrapper.getSerial('avd:Pixel_9')).toBe('emulator-5556')
      expect(wrapper.getSerial('avd:Pixel_8_API_34')).toBeUndefined()
      // The syncing one, for contrast: it drops the serial adb does not list and adds the one it does.
      expect(await wrapper.listDevices()).toEqual(peeked)
      expect(wrapper.getSerial('avd:Pixel_9')).toBeUndefined()
      expect(wrapper.getSerial('avd:Pixel_8_API_34')).toBe('emulator-5554')
    })
  })

  // #1410: the relay takes a re-read's status, so one that could not place every emulator must not say `shutdown`.
  describe('peekDevices when it cannot place every emulator', () => {
    const avds = ['Pixel_8_API_34', 'Pixel_9']
    it('says unknown for the AVDs it found off when an emulator\'s name could not be read', async () => {
      const runner = mockRunner({ avds, devices: 'List of devices attached\nemulator-5554\tdevice\n' })
      const peeked = await new AdbWrapper(runner).peekDevices()
      expect(peeked.map((d) => d.status)).toEqual(['unknown', 'unknown'])
    })
    it('says unknown when an emulator is listed offline', async () => {
      const runner = mockRunner({ avds, avdName: 'Pixel_8_API_34', devices: 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\n' })
      expect((await new AdbWrapper(runner).peekDevices()).map((d) => d.status)).toEqual(['booted', 'unknown'])
    })
    it('says unknown when adb cannot list', async () => {
      const runner = mockRunner({ avds })
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('adb server not running'))
      expect((await new AdbWrapper(runner).peekDevices()).map((d) => d.status)).toEqual(['unknown', 'unknown'])
    })
    // With the emulator processes read, adb's doubt no longer reaches an AVD no process holds.
    const statuses = async (r: Parameters<typeof mockRunner>[0]) => (await new AdbWrapper(mockRunner({ avds, ...r })).peekDevices()).map((d) => d.status)
    const OFFLINE = 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\n'
    it('says shutdown for an AVD no emulator process holds, despite an offline line', async () => {
      expect(await statuses({ avdName: 'Pixel_8_API_34', devices: OFFLINE, running: ['Pixel_8_API_34'] })).toEqual(['booted', 'shutdown'])
    })
    it('says unknown for an AVD a process holds that adb did not place', async () => {
      expect(await statuses({ avdName: 'Pixel_8_API_34', devices: OFFLINE, running: ['Pixel_8_API_34', 'Pixel_9'] })).toEqual(['booted', 'unknown'])
    })
    it('says shutdown for every AVD when adb cannot list and no emulator runs', async () => {
      const runner = mockRunner({ avds, running: [] })
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('adb server not running'))
      expect((await new AdbWrapper(runner).peekDevices()).map((d) => d.status)).toEqual(['shutdown', 'shutdown'])
    })
    it('says unknown for a running AVD whose name adb could not read, and shutdown for the rest', async () => {
      expect(await statuses({ devices: 'List of devices attached\nemulator-5554\tdevice\n', running: ['Pixel_8_API_34'] })).toEqual(['unknown', 'shutdown'])
    })
    it('falls back to adb\'s doubt when the processes cannot be read', async () => {
      expect(await statuses({ avdName: 'Pixel_8_API_34', devices: OFFLINE, running: null })).toEqual(['booted', 'unknown'])
      expect(await statuses({ avdName: 'Pixel_8_API_34', devices: 'List of devices attached\nemulator-5554\tdevice\n', running: null })).toEqual(['booted', 'shutdown'])
    })
    it('says unknown for an emulator started outside tapflow that adb does not list yet', async () => {
      expect(await statuses({ devices: 'List of devices attached\n', running: ['Pixel_9'] })).toEqual(['shutdown', 'unknown'])
    })
    it('reads the processes after adb, so an emulator adb saw was already running when they are read', async () => {
      const order: string[] = []
      const runner = mockRunner({ avds, devices: OFFLINE, avdName: 'Pixel_8_API_34', running: [] })
      const exec = runner.exec as ReturnType<typeof vi.fn>
      const inner = exec.getMockImplementation() as (...args: string[]) => Promise<string>
      exec.mockImplementation(async (...args: string[]) => {
        const out = await inner(...args)
        if (args[0] === 'devices') order.push('adb devices')
        return out
      })
      ;(runner.runningAvds as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push('processes'); return new Set() })
      await new AdbWrapper(runner).peekDevices()
      expect(order).toEqual(['adb devices', 'processes'])
    })
    it('asks the processes with the re-read\'s bound', async () => {
      const runner = mockRunner({ avds, running: [] })
      await new AdbWrapper(runner).peekDevices()
      expect(runner.runningAvds).toHaveBeenCalledWith(10_000)
    })
    it('still says shutdown to a boot\'s listDevices', async () => {
      const runner = mockRunner({ avds, devices: 'List of devices attached\nemulator-5554\tdevice\n' })
      expect((await new AdbWrapper(runner).listDevices()).map((d) => d.status)).toEqual(['shutdown', 'shutdown'])
    })
  })

  // A re-read runs one at a time, so a call stuck on a wedged emulator must be killed, not waited on.
  it('bounds every adb call of a re-read', async () => {
    const runner = mockRunner({
      avds: ['Pixel_8_API_34'],
      devices: 'List of devices attached\nemulator-5554\tdevice\n',
      avdName: 'Pixel_8_API_34',
    })
    const bounded = vi.fn((_ms: number, ...args: string[]) => runner.exec(...args))
    const wrapper = new AdbWrapper({ ...runner, execBounded: bounded })
    const exec = runner.exec as ReturnType<typeof vi.fn>
    exec.mockClear()
    expect((await wrapper.peekDevices())[0]).toMatchObject({ status: 'booted', osVersion: 'Android 14' })
    expect(bounded.mock.calls.map((c) => [c[0], c[1]])).toEqual([[10_000, 'devices'], [10_000, '-s'], [10_000, '-s']])
    // Every call went through the bounded one; `exec` ran only beneath the test double.
    expect(exec).toHaveBeenCalledTimes(3)
  })

  describe('listDevices', () => {
    it('returns empty array when no AVDs exist', async () => {
      const wrapper = new AdbWrapper(mockRunner({ avds: [] }))
      expect(await wrapper.listDevices()).toEqual([])
    })

    it('returns shutdown device when AVD exists but emulator not running', async () => {
      const wrapper = new AdbWrapper(mockRunner({
        avds: ['Pixel_8_API_34'],
        devices: 'List of devices attached\n',
      }))
      const devices = await wrapper.listDevices()
      expect(devices).toHaveLength(1)
      expect(devices[0]).toMatchObject({
        id: 'avd:Pixel_8_API_34',
        name: 'Pixel_8_API_34',
        platform: 'android',
        status: 'shutdown',
      })
    })

    it('returns booted device when emulator is running and AVD name matches', async () => {
      const wrapper = new AdbWrapper(mockRunner({
        avds: ['Pixel_8_API_34'],
        devices: 'List of devices attached\nemulator-5554\tdevice\n',
        avdName: 'Pixel_8_API_34',
        osVersion: '14',
      }))
      const devices = await wrapper.listDevices()
      expect(devices).toHaveLength(1)
      expect(devices[0]).toMatchObject({
        id: 'avd:Pixel_8_API_34',
        status: 'booted',
        osVersion: 'Android 14',
      })
    })

    it('uses avd: prefix as stable id regardless of serial', async () => {
      const wrapper = new AdbWrapper(mockRunner({
        avds: ['Pixel_8_API_34'],
        devices: 'List of devices attached\nemulator-5556\tdevice\n',
        avdName: 'Pixel_8_API_34',
      }))
      const devices = await wrapper.listDevices()
      expect(devices[0].id).toBe('avd:Pixel_8_API_34')
    })

    it('tracks serial in serialMap after listDevices', async () => {
      const wrapper = new AdbWrapper(mockRunner({
        avds: ['Pixel_8_API_34'],
        devices: 'List of devices attached\nemulator-5554\tdevice\n',
        avdName: 'Pixel_8_API_34',
      }))
      await wrapper.listDevices()
      expect(wrapper.getSerial('avd:Pixel_8_API_34')).toBe('emulator-5554')
    })

    it('clears stale serial when emulator is no longer running', async () => {
      const wrapper = new AdbWrapper(mockRunner({
        avds: ['Pixel_8_API_34'],
        devices: 'List of devices attached\nemulator-5554\tdevice\n',
        avdName: 'Pixel_8_API_34',
      }))
      await wrapper.listDevices()
      expect(wrapper.getSerial('avd:Pixel_8_API_34')).toBe('emulator-5554')

      // Emulator shuts down externally
      const runner2 = mockRunner({ avds: ['Pixel_8_API_34'], devices: 'List of devices attached\n' })
      const wrapper2 = new AdbWrapper(runner2)
      wrapper2.setSerial('avd:Pixel_8_API_34', 'emulator-5554')
      await wrapper2.listDevices()
      expect(wrapper2.getSerial('avd:Pixel_8_API_34')).toBeUndefined()
    })
  })

  describe('installApp', () => {
    it('calls adb install -r with serial and path', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.installApp('emulator-5554', '/tmp/app.apk')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'install', '-r', '/tmp/app.apk')
    })

    it('throws ValidationError when adb returns INSTALL_FAILED code', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
        stderr: 'Failure [INSTALL_FAILED_VERSION_DOWNGRADE]',
      })
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.installApp('emulator-5554', '/tmp/app.apk')).rejects.toThrow(
        new ValidationError('INSTALL_FAILED_VERSION_DOWNGRADE'),
      )
    })

    // The message measured on a Play Store AVD whose /data had filled with Google app updates,
    // set in adb's stderr shape (prefix and a stack frame) so the stripping is exercised too.
    const STREAMED_FULL =
      "adb: failed to install /tmp/app.apk: Exception occurred while executing 'install':\n" +
      'android.os.ParcelableException: java.io.IOException: Requested internal only, but not enough space\n' +
      '\tat android.util.ExceptionUtils.wrap(ExceptionUtils.java:34)\n'

    it.each([
      ['a streamed install', STREAMED_FULL],
      ['a Failure code', 'Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]'],
      // Not observed: the expected shape of a write that runs out after the size pre-check passed.
      ['a write that ran out mid-install', 'adb: failed to install /tmp/app.apk: java.io.IOException: write failed: ENOSPC (No space left on device)'],
    ])('explains a full device for %s instead of passing the raw error through', async (_, stderr) => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ stderr })
      const wrapper = new AdbWrapper(runner)
      const err = await wrapper.installApp('emulator-5554', '/tmp/app.apk').catch((e: unknown) => e)
      expect(err).toBeInstanceOf(ValidationError)
      expect((err as Error).message).toMatch(/^Device storage is full/)
      expect((err as Error).message).toContain('Full reset')
      expect((err as Error).message).toContain('disk.dataPartition.size')
    })

    it('does not read a full device into a build whose name has a colon before the mention', async () => {
      const runner = mockRunner()
      const apk = '/tmp/x/1-ab_fix:ENOSPC.apk'
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
        stderr: `adb: failed to install ${apk}: Failure [INSTALL_FAILED_VERSION_DOWNGRADE]`,
      })
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.installApp('emulator-5554', apk)).rejects.toThrow(
        new ValidationError('INSTALL_FAILED_VERSION_DOWNGRADE'),
      )
    })

    it('does not read a full device into a build whose name mentions one', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
        stderr: 'adb: failed to install /tmp/fix-ENOSPC-not-enough-space.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE]',
      })
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.installApp('emulator-5554', '/tmp/app.apk')).rejects.toThrow(
        new ValidationError('INSTALL_FAILED_VERSION_DOWNGRADE'),
      )
    })
  })

  describe('system app updates', () => {
    it('reads an update from a /data/app code path', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        'package:/data/app/~~F4n8==/com.google.android.apps.wellbeing-Na84==/base.apk\n' +
        'package:/data/app/~~F4n8==/com.google.android.apps.wellbeing-Na84==/split_config.xxhdpi.apk\n',
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.hasSystemUpdates('emulator-5554', 'com.google.android.apps.wellbeing')).resolves.toBe(true)
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'pm', 'path', 'com.google.android.apps.wellbeing')
    })

    it('reads no update from a /product code path', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce('package:/product/app/YouTube/YouTube.apk\n')
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.hasSystemUpdates('emulator-5554', 'com.google.android.youtube')).resolves.toBe(false)
    })

    // Measured: `pm` prints Success and exits 1, so adb's exit status rejects the call.
    it('treats Success on a non-zero exit as success', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        Object.assign(new Error('Command failed: adb shell pm uninstall-system-updates'), {
          code: 1,
          stdout: 'Uninstalling updates to com.google.android.youtube...\nSuccess\n',
        }),
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.uninstallSystemUpdates('emulator-5554', 'com.google.android.youtube')).resolves.toBeUndefined()
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'pm', 'uninstall-system-updates', 'com.google.android.youtube')
    })

    it('fails when pm does not say Success', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
        Object.assign(new Error('Command failed'), { code: 255, stdout: "\nException occurred while executing 'uninstall-system-updates':\n" }),
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.uninstallSystemUpdates('emulator-5554', 'com.example.nope')).rejects.toBeInstanceOf(PlatformError)
    })

    it('fails on a zero exit without Success', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce('Failure\n')
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.uninstallSystemUpdates('emulator-5554', 'com.google.android.youtube')).rejects.toBeInstanceOf(PlatformError)
    })
  })

  describe('getAppUid', () => {
    it('reads the exact package UID and ignores similarly named packages', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        'package:com.example.application uid:10002\npackage:com.example.app uid:10123\n'
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.getAppUid('emulator-5554', 'com.example.app')).resolves.toBe(10123)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'package', 'list', 'packages', '-U', 'com.example.app'
      )

      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce('package:com.example.application uid:10002\n')
      await expect(wrapper.getAppUid('emulator-5554', 'com.example.app')).resolves.toBeNull()
    })

    it('bounds the package UID lookup when the runner supports a command timeout', async () => {
      const runner = mockRunner()
      runner.execBounded = vi.fn().mockResolvedValue('package:com.example.app uid:10123\n')
      const wrapper = new AdbWrapper(runner)

      await expect(wrapper.getAppUid('emulator-5554', 'com.example.app', 900)).resolves.toBe(10123)
      expect(runner.execBounded).toHaveBeenCalledWith(
        900,
        '-s', 'emulator-5554', 'shell', 'cmd', 'package', 'list', 'packages', '-U', 'com.example.app'
      )
    })

    it('resolves the UID for the current user when multiple are returned', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce('package:com.example.app uid:10123,1010123\n') // First call: package list
        .mockResolvedValueOnce('10\n') // Second call: get-current-user
      const wrapper = new AdbWrapper(runner)

      await expect(wrapper.getAppUid('emulator-5554', 'com.example.app')).resolves.toBe(1010123)
    })

    // Falling back to the first uid would stream another user's copy of the app.
    it.each([
      ['the current user is not in the list', '11\n'],
      ['the current user cannot be read', 'Error: unknown command\n'],
    ])('returns null when %s', async (_case, currentUser) => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>)
        .mockResolvedValueOnce('package:com.example.app uid:10123,1010123\n')
        .mockResolvedValueOnce(currentUser)
      const wrapper = new AdbWrapper(runner)

      await expect(wrapper.getAppUid('emulator-5554', 'com.example.app')).resolves.toBeNull()
    })
  })

  describe('getPackagesForUid', () => {
    it('returns the package names assigned to the UID', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
        'package:com.example.app\npackage:com.example.helper\n'
      )
      const wrapper = new AdbWrapper(runner)

      await expect(wrapper.getPackagesForUid('emulator-5554', 10123)).resolves.toEqual([
        'com.example.app', 'com.example.helper'
      ])
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'package', 'list', 'packages', '--uid', '10123'
      )
    })

    it('bounds the package lookup when the runner supports a command timeout', async () => {
      const runner = mockRunner()
      runner.execBounded = vi.fn().mockResolvedValue('package:com.example.app\n')
      const wrapper = new AdbWrapper(runner)

      await expect(wrapper.getPackagesForUid('emulator-5554', 10123, 900)).resolves.toEqual(['com.example.app'])
      expect(runner.execBounded).toHaveBeenCalledWith(
        900,
        '-s', 'emulator-5554', 'shell', 'cmd', 'package', 'list', 'packages', '--uid', '10123'
      )
    })
  })

  describe('processesForUid', () => {
    it('names each of the uid\'s processes, and reads ps\'s exit 1 with only its header as none', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValueOnce('  PID NAME                       \n 5344 com.example.app\n 5350 com.example.app:remote\n')
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.processesForUid('emulator-5554', 10193)).resolves.toEqual([
        { pid: 5344, name: 'com.example.app' }, { pid: 5350, name: 'com.example.app:remote' },
      ])
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'ps', '-A', '-o', 'PID,NAME', '-u', '10193')
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error('exit 1'), { stdout: '  PID NAME                       \n' }))
      await expect(wrapper.processesForUid('emulator-5554', 10193)).resolves.toEqual([])
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error('device offline'), { stdout: '' }))
      await expect(wrapper.processesForUid('emulator-5554', 10193)).rejects.toThrow('device offline')
    })
  })

  describe('hasAppProcessForUid', () => {
    it('is whether the uid has any process, and ps\'s exit 1 for none is an answer, not a failure', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner), exec = runner.exec as ReturnType<typeof vi.fn>
      exec.mockResolvedValueOnce('  PID NAME\n  123 com.example.app\n')
      await expect(wrapper.hasAppProcessForUid('emulator-5554', 10123)).resolves.toBe(true)
      expect(exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'ps', '-A', '-o', 'PID,NAME', '-u', '10123')
      exec.mockRejectedValueOnce(Object.assign(new Error('exit 1'), { code: 1, killed: false, stdout: '  PID NAME\n' }))
      await expect(wrapper.hasAppProcessForUid('emulator-5554', 10123)).resolves.toBe(false)
      exec.mockRejectedValueOnce(Object.assign(new Error('device offline'), { code: 1, killed: false, stdout: '' }))
      await expect(wrapper.hasAppProcessForUid('emulator-5554', 10123)).rejects.toThrow('device offline')
    })

    it('a ps cut short by its bound has not said there is none', async () => {
      const runner = mockRunner()
      runner.execBounded = vi.fn().mockRejectedValue(Object.assign(new Error('timed out'), { code: null, killed: true, stdout: '  PID NAME\n' }))
      await expect(new AdbWrapper(runner).hasAppProcessForUid('emulator-5554', 10123)).rejects.toThrow('timed out')
    })

    it('bounds the process lookup when the runner supports a command timeout', async () => {
      const runner = mockRunner()
      runner.execBounded = vi.fn().mockResolvedValue('  PID NAME\n  123 com.example.app\n')
      await expect(new AdbWrapper(runner).hasAppProcessForUid('emulator-5554', 10123, 900)).resolves.toBe(true)
      expect(runner.execBounded).toHaveBeenCalledWith(900, '-s', 'emulator-5554', 'shell', 'ps', '-A', '-o', 'PID,NAME', '-u', '10123')
    })
  })

  describe('launchApp', () => {
    const PKG = 'com.example.app'
    const START_FIELDS = ['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-f', '0x10200000']
    // CLEAR_TASK too, or another app's screen left in the task is what comes forward.
    const FRESH_FIELDS = [...START_FIELDS.slice(0, -1), '0x10208000']
    // Answers each adb call by what it runs, so a test names the device's replies rather than their order.
    const launcher = (replies: { resolve?: string | Error; start?: string | Error; monkey?: string | Error }): AdbRunner => ({
      exec: vi.fn(async (...args: string[]) => {
        const reply = args.includes('resolve-activity') ? replies.resolve
          : args.includes('am') ? replies.start
            : args.includes('monkey') ? replies.monkey : ''
        if (reply instanceof Error) throw reply
        return reply ?? ''
      }),
      execBinary: vi.fn(),
      listAvds: vi.fn(async () => []),
    })
    const ran = (runner: AdbRunner, what: string) => vi.mocked(runner.exec).mock.calls.filter((c) => c.includes(what))
    const RESOLVED = 'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\ncom.example.app/.MainActivity\n'
    const STARTED = 'Starting: Intent { act=android.intent.action.MAIN cat=[android.intent.category.LAUNCHER] flg=0x10200000 cmp=com.example.app/.MainActivity }\nStatus: ok\nLaunchState: COLD\nActivity: com.example.app/.MainActivity\nTotalTime: 485\nWaitTime: 495\nComplete\n'

    it('starts the resolved launcher activity and waits for its first frame, as the launcher would', async () => {
      const runner = launcher({ resolve: RESOLVED, start: STARTED })
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG)
      expect(ran(runner, 'am')).toEqual([[
        '-s', 'emulator-5554', 'shell', 'timeout', '10', 'am', 'start', '-W', ...START_FIELDS, '-n', 'com.example.app/.MainActivity', '2>&1',
      ]])
      expect(ran(runner, 'resolve-activity')[0]!.slice(0, 5)).toEqual(['-s', 'emulator-5554', 'shell', 'timeout', '3'])
      expect(ran(runner, 'monkey')).toHaveLength(0)
    })

    it.each([
      ['the app was already running', 'Warning: Activity not started, its current task has been brought to the front\n'],
      ['the app was slow to draw', 'Starting: Intent { cmp=com.example.app/.MainActivity }\nStatus: timeout\nComplete\n'],
    ])('counts it launched when %s, and does not launch it a second time', async (_, start) => {
      const runner = launcher({ resolve: RESOLVED, start })
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG)
      expect(ran(runner, 'monkey')).toHaveLength(0)
    })

    // Measured: `timeout 10 am start -W` returned to the host after 30.3 s, past Flow Capture's 30 s launch wait.
    it('bounds the resolve and the launch on the host too, and counts a launch the host bound cut as sent', async () => {
      const killed = Object.assign(new Error('Command failed: adb … (killed)'), { killed: true, stdout: 'Starting: Intent { cmp=com.example.app/.MainActivity }\n' })
      const runner = launcher({ resolve: RESOLVED, start: STARTED })
      runner.execBounded = vi.fn(async (_ms: number, ...args: string[]) => {
        if (args.includes('resolve-activity')) return RESOLVED
        if (args.includes('am')) throw killed
        return ''
      })
      const onStart = vi.fn()
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG, undefined, false, onStart)
      const bounds = vi.mocked(runner.execBounded).mock.calls.map((c) => [c[0], c.includes('am') ? 'am' : c.includes('date') ? 'date' : 'resolve'])
      expect(bounds).toEqual([[5_000, 'resolve'], [2_000, 'date'], [12_000, 'am']])
      expect(onStart).toHaveBeenCalledWith(undefined)
      expect(ran(runner, 'monkey')).toHaveLength(0)
    })

    // Pre-PR review: the launch with arguments, the monkey fallback and a deep link are bounded on the host the same way.
    it('bounds a launch with arguments, the monkey fallback and a deep link on the host too', async () => {
      const bounded = (start: string | Error): AdbRunner => {
        const runner = launcher({ resolve: RESOLVED, start })
        runner.execBounded = vi.fn(async (_ms: number, ...args: string[]) => {
          if (args.includes('resolve-activity')) return RESOLVED
          if (args.includes('am') && args.includes('android.intent.action.VIEW')) throw Object.assign(new Error('killed'), { stdout: 'Starting: Intent { act=android.intent.action.VIEW }\n' })
          if (args.includes('am')) { if (start instanceof Error) throw start; return start }
          return ''
        })
        return runner
      }
      const boundOf = (runner: AdbRunner, what: string) => vi.mocked(runner.execBounded!).mock.calls.filter((c) => c.includes(what)).map((c) => c[0])
      const withArgs = bounded(STARTED)
      await new AdbWrapper(withArgs).launchApp('emulator-5554', PKG, { arguments: { flag: true } })
      expect(boundOf(withArgs, '-S')).toEqual([12_000])
      const fellBack = bounded(Object.assign(new Error('killed'), { stdout: '' }))
      await new AdbWrapper(fellBack).launchApp('emulator-5554', PKG)
      expect(boundOf(fellBack, 'monkey')).toEqual([12_000])
      const link = bounded(STARTED)
      await new AdbWrapper(link).openUrl('emulator-5554', 'app://orders/7')
      expect(boundOf(link, 'android.intent.action.VIEW')).toEqual([12_000])
    })

    it('counts it launched when the device-side timeout ends the wait after the intent went out', async () => {
      const expired = Object.assign(new Error('Command failed: adb … exit 124'), { stdout: 'Starting: Intent { cmp=com.example.app/.MainActivity }\n' })
      const runner = launcher({ resolve: RESOLVED, start: expired })
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG)
      expect(ran(runner, 'monkey')).toHaveLength(0)
    })

    it.each([
      ['am start reports an error', { resolve: RESOLVED, start: 'Starting: Intent { cmp=com.example.app/.MainActivity }\nError type 3\nError: Activity class {com.example.app/.MainActivity} does not exist.\n' }],
      ['am start fails before starting anything', { resolve: RESOLVED, start: new Error('adb: device offline') }],
      ['two launcher activities resolve to the system chooser', { resolve: 'priority=0\nandroid/com.android.internal.app.ResolverActivity\n' }],
      ['no launcher activity resolves', { resolve: 'No activity found\n' }],
      ['the image has no cmd package', { resolve: new Error('cmd: Can\'t find service: package') }],
      ['the class name would be expanded by the device shell', { resolve: 'com.example.app/.Main$Inner\n' }],
      ['another package answers', { resolve: 'com.example.app.evil/.MainActivity\n' }],
    ])('falls back to monkey when %s', async (_, replies) => {
      const runner = launcher(replies)
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG)
      expect(ran(runner, 'monkey')).toEqual([[
        '-s', 'emulator-5554', 'shell', 'monkey', '--pct-syskeys', '0',
        '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1',
      ]])
    })

    // monkey gives 2% of its events to system keys by default, and on a device with no physical
    // system keys (an AVD with hw.mainKeys=no) it aborts with exit 251 before sending any event,
    // launch included. Asserted apart from the full argument list so a rewrite that drops it, or
    // moves it after the count where monkey no longer reads options, fails here.
    it('sets the system-key share to zero so monkey runs on a device with no physical keys', async () => {
      const runner = launcher({ resolve: 'No activity found\n' })
      await new AdbWrapper(runner).launchApp('emulator-5554', PKG)
      const args = ran(runner, 'monkey')[0]!
      const i = args.indexOf('--pct-syskeys')
      expect(i).toBeGreaterThan(args.indexOf('monkey'))
      expect(i).toBeLessThan(args.indexOf('-p'))
      expect(args[i + 1]).toBe('0')
    })

    // #1047. A launch carrying arguments restarts the app in the same command and never falls back to monkey, which
    // cannot carry extras; both warnings the plain launch counts as launched mean the extras were not delivered.
    describe('with launch arguments', () => {
      const ARGS = { FIRDebugEnabled: true, port: 8080, big: 3_000_000_000, host: "a'b; echo x", langs: ['en', 'ko'] }

      it('stops and starts the launcher activity with typed, shell-quoted extras', async () => {
        const runner = launcher({ resolve: RESOLVED, start: STARTED })
        await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: ARGS })
        expect(ran(runner, 'am')).toEqual([[
          '-s', 'emulator-5554', 'shell', 'timeout', '10', 'am', 'start', '-S', '-W', ...FRESH_FIELDS, '-n', 'com.example.app/.MainActivity',
          '--ez', "'FIRDebugEnabled'", 'true', '--ei', "'port'", '8080', '--el', "'big'", '3000000000',
          '--es', "'host'", "'a'\\''b; echo x'", '--esa', "'langs'", "'en,ko'", '2>&1',
        ]])
        expect(ran(runner, 'monkey')).toHaveLength(0)
      })

      it.each([
        ['the app was already running', 'Warning: Activity not started, its current task has been brought to the front\n'],
        ['the intent went to a running instance', 'Warning: Activity not started, intent has been delivered to currently running top-most instance.\n'],
        ['am start reports an error', 'Starting: Intent { cmp=com.example.app/.MainActivity }\nError: Activity class {com.example.app/.MainActivity} does not exist.\n'],
        ['am cannot parse an extra', '\nException occurred while executing \'start\':\njava.lang.NumberFormatException: For input string: "x"\n'],
      ])('fails when %s', async (_, start) => {
        const runner = launcher({ resolve: RESOLVED, start })
        await expect(new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: ARGS })).rejects.toThrow(/Activity not started|Error|Exception/)
        expect(ran(runner, 'monkey')).toHaveLength(0)
      })

      // The cause is what the agent logs. Node's exec error carries the whole argv in its message and `cmd`, and an
      // argument value can be a token.
      it('keeps argument values out of the cause when adb fails before the intent went out', async () => {
        const failed = Object.assign(new Error("Command failed: adb -s emulator-5554 shell … --es 'token' 'sekrit'"), { cmd: "adb … 'sekrit'", stderr: 'error: closed\n', stdout: '' })
        const runner = launcher({ resolve: RESOLVED, start: failed })
        const e = await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: { token: 'sekrit' } }).catch((x: unknown) => x) as Error
        expect(e.message).toBe('adb did not finish the launch')
        expect(String((e.cause as Error).message)).toBe('error: closed')
        expect(JSON.stringify({ m: e.message, c: (e.cause as Error).message, k: (e.cause as { cmd?: string }).cmd })).not.toContain('sekrit')
      })

      it('fails instead of falling back to monkey when no single launcher activity resolves', async () => {
        const runner = launcher({ resolve: 'No activity found\n' })
        await expect(new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: ARGS })).rejects.toThrow(/launcher activity/)
        expect(ran(runner, 'monkey')).toHaveLength(0)
      })

      it('refuses env before running anything', async () => {
        const runner = launcher({ resolve: RESOLVED, start: STARTED })
        await expect(new AdbWrapper(runner).launchApp('emulator-5554', PKG, { env: { API_HOST: 'x' } })).rejects.toThrow(/env is iOS-only/)
        expect(runner.exec).not.toHaveBeenCalled()
      })

      // The relay's per-app defaults with no caller options (#1047, PR 2): a default written for automation must not
      // break the plain Launch on an app it does not fit, so what cannot be delivered is left out instead.
      describe('defaults only', () => {
        it('delivers them like a caller\'s, resolving the launcher activity once', async () => {
          const runner = launcher({ resolve: RESOLVED, start: STARTED })
          const applied = await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: { flag: true } }, true)
          expect(applied).toEqual({ arguments: { flag: true } })
          expect(ran(runner, 'am')[0]).toContain('-S')
          expect(ran(runner, 'resolve-activity')).toHaveLength(1)
        })

        it('launches without them through monkey when no single launcher activity resolves', async () => {
          const runner = launcher({ resolve: 'android/com.android.internal.app.ResolverActivity\n' })
          const applied = await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: { flag: true } }, true)
          expect(applied).toBeUndefined()
          expect(ran(runner, 'monkey')).toHaveLength(1)
          expect(ran(runner, 'resolve-activity')).toHaveLength(1)
        })

        it('leaves env out instead of refusing, and launches plainly when nothing else is left', async () => {
          const runner = launcher({ resolve: RESOLVED, start: STARTED })
          const applied = await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { env: { A: '1' } }, true)
          expect(applied).toBeUndefined()
          expect(ran(runner, 'am')[0]).not.toContain('-S')
          expect(ran(runner, 'resolve-activity')).toHaveLength(1)
        })

        it('still fails when the app itself does not start', async () => {
          const runner = launcher({ resolve: RESOLVED, start: 'Starting: Intent { cmp=com.example.app/.MainActivity }\nError: Activity class {com.example.app/.MainActivity} does not exist.\n' })
          await expect(new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: { flag: true } }, true)).rejects.toThrow(/Error/)
        })
      })

      describe('restart', () => {
        const NONE = 'android/com.android.internal.app.ResolverActivity\n'

        it('stops and starts the app in one command, with no arguments', async () => {
          const runner = launcher({ resolve: RESOLVED, start: STARTED })
          expect(await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { restart: true })).toEqual({ restart: true })
          expect(ran(runner, 'am')).toHaveLength(1)
          expect(ran(runner, 'am')[0]).toContain('-S')
        })

        // monkey can launch it, having nothing to carry, but it does not stop a running app.
        it('stops the app before monkey when no single launcher activity resolves', async () => {
          const runner = launcher({ resolve: NONE })
          expect(await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { restart: true })).toEqual({ restart: true })
          const what = vi.mocked(runner.exec).mock.calls.filter((c) => c.includes('force-stop') || c.includes('monkey')).map((c) => (c.includes('monkey') ? 'monkey' : 'stop'))
          expect(what).toEqual(['stop', 'monkey'])
          // monkey launches the current user's app, so that is the one to stop.
          expect(ran(runner, 'force-stop')[0]!.slice(-3)).toEqual(['--user', 'current', PKG])
        })

        // Measured on API 34 with Settings on top of the app's task: monkey exits 0 and the app stays stopped.
        const watched = (pids: string[]) => {
          const runner = launcher({ resolve: NONE })
          const base = vi.mocked(runner.exec).getMockImplementation()!
          vi.mocked(runner.exec).mockImplementation(async (...args) => {
            if (args.includes('-U')) return `package:${PKG} uid:10193\n`
            if (args.includes('ps')) {
              const pid = pids.length > 1 ? pids.shift() : pids[0]
              // As the device does: no process is exit 1 with the header on stdout.
              if (!pid) throw Object.assign(new Error('Command failed'), { code: 1, stdout: 'PID NAME\n' })
              return `PID NAME\n${pid} ${PKG}\n`
            }
            return base(...args)
          })
          let t = 0
          return { runner, adb: new AdbWrapper(runner, () => t, async (ms) => { t += ms }) }
        }

        it('fails when monkey left the app stopped', async () => {
          await expect(watched(['']).adb.launchApp('emulator-5554', PKG, { restart: true })).rejects.toThrow(/did not start again/)
        })

        it('waits for a process that is slow to show up', async () => {
          const { runner, adb } = watched(['', '', '4884'])
          expect(await adb.launchApp('emulator-5554', PKG, { restart: true })).toEqual({ restart: true })
          expect(ran(runner, 'ps')).toHaveLength(3)
        })

        it('fails when the app cannot be stopped, rather than bringing it forward', async () => {
          const runner = launcher({ resolve: NONE, start: new Error('device offline') })
          await expect(new AdbWrapper(runner).launchApp('emulator-5554', PKG, { restart: true })).rejects.toThrow(/device offline/)
          expect(ran(runner, 'monkey')).toHaveLength(0)
        })

        it('still restarts when the relay\'s defaults beside it cannot be delivered, and says so when they can', async () => {
          const undeliverable = launcher({ resolve: NONE })
          expect(await new AdbWrapper(undeliverable).launchApp('emulator-5554', PKG, { arguments: ARGS, restart: true }, true)).toEqual({ restart: true })
          expect(ran(undeliverable, 'force-stop')).toHaveLength(1)
          const runner = launcher({ resolve: RESOLVED, start: STARTED })
          expect(await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: ARGS, restart: true }, true)).toEqual({ arguments: ARGS, restart: true })
        })

        it('refuses the caller\'s own arguments where they cannot be delivered, as without it', async () => {
          await expect(new AdbWrapper(launcher({ resolve: NONE })).launchApp('emulator-5554', PKG, { arguments: ARGS, restart: true })).rejects.toThrow(/launcher activity/)
        })
      })

      it('treats empty option maps as a plain launch', async () => {
        const runner = launcher({ resolve: RESOLVED, start: STARTED })
        await new AdbWrapper(runner).launchApp('emulator-5554', PKG, { arguments: {}, env: {} })
        expect(ran(runner, 'am')[0]).not.toContain('-S')
      })
    })
  })

  // The launch failure reaches a dashboard toast, and node's message for a failed adb call leads with the
  // argv — the host's SDK path, the serial, the package — followed by monkey echoing its own arguments on
  // stderr. Shapes below are the real ones, captured from a Pixel_9_tapflow emulator (API 34).
  describe('launchApp failure reason', () => {
    const ARGV = 'Command failed: /Users/someone/Library/Android/sdk/platform-tools/adb -s emulator-5554 shell monkey --pct-syskeys 0 -p com.example.app -c android.intent.category.LAUNCHER 1'
    const ECHO = 'args: [--pct-syskeys, 0, -p, com.example.app, -c, android.intent.category.LAUNCHER, 1]\n arg: "-p"\n arg: "com.example.app"\ndata="com.example.app"\ndata="android.intent.category.LAUNCHER"'
    const failing = (message: string): AdbRunner => ({
      exec: vi.fn(async () => { throw new Error(message) }),
      execBinary: vi.fn(),
      listAvds: vi.fn(async () => []),
    })
    const reasonFor = async (message: string): Promise<string> => {
      const e = await new AdbWrapper(failing(message)).launchApp('emulator-5554', 'com.example.app').catch((x: unknown) => x)
      expect(e).toBeInstanceOf(PlatformError)
      return (e as Error).message
    }

    it('names monkey\'s own diagnostic line', async () => {
      expect(await reasonFor(`${ARGV}\n${ECHO}\n** SYS_KEYS has no physical keys but with factor 2.0%.\n`))
        .toBe('SYS_KEYS has no physical keys but with factor 2.0%.')
    })

    it('names adb\'s own error line', async () => {
      expect(await reasonFor(`${ARGV}\nadb: device 'emulator-5554' not found\n`))
        .toBe("adb: device 'emulator-5554' not found")
    })

    // A package with no launchable activity: monkey prints its "No activities found" line to stdout, which
    // the error does not carry, so stderr holds nothing but the echo.
    it('says what it could not launch when stderr is only the argument echo', async () => {
      expect(await reasonFor(`${ARGV}\n${ECHO}\n`)).toBe('No launchable activity found for com.example.app')
    })

    // Without monkey's echo, monkey may never have run — adb killed mid-call, or adb not spawned at all —
    // so nothing says the app had nothing to launch.
    it('does not blame the app when there is no sign monkey ran', async () => {
      expect(await reasonFor(`${ARGV}\n`)).toBe('adb did not finish the launch')
      expect(await reasonFor('spawn /Users/someone/Library/Android/sdk/platform-tools/adb ENOENT')).toBe('adb did not finish the launch')
    })

    it('never carries the argv or the host path', async () => {
      for (const m of [`${ARGV}\n${ECHO}\n`, `${ARGV}\n`, 'spawn /Users/someone/Library/Android/sdk/platform-tools/adb ENOENT']) {
        const reason = await reasonFor(m)
        expect(reason).not.toContain('Command failed')
        expect(reason).not.toContain('/Users/')
      }
    })
  })

  describe('getScreenSize', () => {
    it('parses wm size output correctly', async () => {
      const wrapper = new AdbWrapper(mockRunner({ screenSize: '1080x2400' }))
      const size = await wrapper.getScreenSize('emulator-5554')
      expect(size).toEqual({ width: 1080, height: 2400 })
    })

    it('throws PlatformError when wm size output is malformed', async () => {
      const wrapper = new AdbWrapper(mockRunner({ screenSize: 'unknown' }))
      await expect(wrapper.getScreenSize('emulator-5554')).rejects.toBeInstanceOf(PlatformError)
    })
  })

  // #1118. On a device with several displays, `screencap -p` writes a warning ahead of the PNG, so the bytes
  // are not an image. Every consumer reads them here, so the warning is cut here: the platform-neutral
  // `DeviceAgent.screenshot()` and the relay's screenshot endpoint included, not only the MCP reply.
  describe('screenshot', () => {
    const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const WARNING = Buffer.from(
      '[Warning] Multiple displays were found, but no display id was specified! ' +
      'Defaulting to the first display found, however this default is not guaranteed to be ' +
      'consistent across captures. A display id should be specified.\n',
    )

    it('answers the PNG alone, with the warning a multi-display device wrote ahead of it cut', async () => {
      const png = Buffer.concat([PNG_SIG, Buffer.from([1, 2, 3])])
      const execBinary = vi.fn(async () => Buffer.concat([WARNING, png]))
      const adb = new AdbWrapper({ exec: vi.fn(), execBinary, listAvds: vi.fn(async () => []) } as AdbRunner)

      const shot = await adb.screenshot('emulator-5554')

      expect(shot.equals(png)).toBe(true)
    })

    it('answers a clean PNG unchanged', async () => {
      const png = Buffer.concat([PNG_SIG, Buffer.from([1, 2, 3])])
      const execBinary = vi.fn(async () => png)
      const adb = new AdbWrapper({ exec: vi.fn(), execBinary, listAvds: vi.fn(async () => []) } as AdbRunner)

      const shot = await adb.screenshot('emulator-5554')

      expect(shot.equals(png)).toBe(true)
    })

    // The other half of #1118: the warning is cut, but a device that wrote the warning and no picture behind it
    // leaves bytes that are not an image. Every consumer — the MCP reply, the relay's screenshot endpoint, the
    // flow runner's failure artifact — would write them out as one, and the file would be broken.
    it('refuses bytes that hold no image instead of handing them out as a broken one', async () => {
      const execBinary = vi.fn(async () => WARNING)
      const adb = new AdbWrapper({ exec: vi.fn(), execBinary, listAvds: vi.fn(async () => []) } as AdbRunner)

      const failure = await adb.screenshot('emulator-5554').then(() => null, (e: unknown) => e as Error)

      expect(failure).toBeInstanceOf(PlatformError)
      expect(failure?.message).toMatch(/no image/)
      // The reason travels with it: what the device actually said, and how much of it there was.
      expect(failure?.message).toMatch(/Multiple displays were found/)
      expect(failure?.message).toMatch(new RegExp(`${WARNING.length} bytes`))
    })
  })

  describe('serial map', () => {
    it('setSerial / getSerial / clearSerial work correctly', () => {
      const wrapper = new AdbWrapper(mockRunner())
      wrapper.setSerial('avd:Pixel_8', 'emulator-5554')
      expect(wrapper.getSerial('avd:Pixel_8')).toBe('emulator-5554')
      wrapper.clearSerial('avd:Pixel_8')
      expect(wrapper.getSerial('avd:Pixel_8')).toBeUndefined()
    })
  })

  describe('openUrl', () => {
    it('calls adb shell am start with VIEW intent and url', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.openUrl('emulator-5554', 'myapp://home')
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'am', 'start',
        '-a', 'android.intent.action.VIEW', '-d', "'myapp://home'",
      )
    })

    // #1307: unquoted, the device shell read `&` as "run in background" and the intent got `myapp://search?a=1`.
    it('quotes the url for the device shell so `&`, spaces and quotes reach am start whole', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.openUrl('emulator-5554', "myapp://search?a=1&b=2 it's ok")
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'am', 'start',
        '-a', 'android.intent.action.VIEW', '-d', `'myapp://search?a=1&b=2 it'\\''s ok'`,
      )
    })

    // What `am` receives, not what was passed: adb joins everything after `shell` with spaces and the device shell
    // splits it again (#1307). A POSIX sh stands in for the device's mksh, which quotes the same way, and `printf`
    // stands in for `am`, one argument per line. Mutation: pass `url` unquoted — `&` backgrounds the rest, the
    // space splits it, `$(…)` runs.
    it.each([
      'myapp://search?a=1&b=2',
      'myapp://item/a b',
      "myapp://q?name=O'Brien;x|y",
      'myapp://p?v=$(id)`id`$HOME',
    ])('hands %s to the device unchanged', async (url) => {
      const runner = mockRunner()
      await new AdbWrapper(runner).openUrl('emulator-5554', url)
      const args = vi.mocked(runner.exec).mock.calls[0]
      const deviceLine = args.slice(args.indexOf('shell') + 1).join(' ').replace(/^am /, "printf '%s\\n' ")
      const argv = execFileSync('/bin/sh', ['-c', deviceLine], { encoding: 'utf8', timeout: 5_000 }).split('\n').slice(0, -1)
      expect(argv).toEqual(['start', '-a', 'android.intent.action.VIEW', '-d', url])
    })
  })

  // The console's accelerometer, as `emu sensor get acceleration` printed it on Pixel_9_API_36 for each
  // `emu rotate` (measured): gravity +9.81 on the axis pointing up. Mutations: swap the landscapes; read an
  // axis below the threshold as a turn.
  describe('readBodyRotation', () => {
    const at = async (out: string) => {
      const runner = mockRunner()
      vi.mocked(runner.exec).mockResolvedValue(out)
      return new AdbWrapper(runner).readBodyRotation('emulator-5554')
    }
    it('reads the four quarters the emulator turns through', async () => {
      expect(await at('acceleration = 0:9.77631:0.812349\r\nOK')).toBe(0)
      expect(await at('acceleration = -9.81:-1.90735e-06:0')).toBe(90)
      expect(await at('acceleration = -8.57617e-07:-9.81:0')).toBe(180)
      expect(await at('acceleration = 9.81:-1.90735e-06:0')).toBe(270)
    })
    it('gives no answer lying flat, or for output it cannot read', async () => {
      expect(await at('acceleration = 0:0:9.81')).toBeNull()
      expect(await at('KO: unknown command')).toBeNull()
    })
  })

  describe('rotateBodyClockwise / freeRotation', () => {
    it('turns the body through the console and refuses a KO', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.rotateBodyClockwise('emulator-5554')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'emu', 'rotate')
      vi.mocked(runner.exec).mockResolvedValueOnce('KO: not an emulator')
      await expect(wrapper.rotateBodyClockwise('emulator-5554')).rejects.toThrow('emu rotate refused')
    })
    it('frees the rotation lock', async () => {
      const runner = mockRunner()
      await new AdbWrapper(runner).freeRotation('emulator-5554')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'wm', 'user-rotation', 'free')
    })
  })

  describe('setRotation', () => {
    it('locks display to landscape via wm user-rotation', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.setRotation('emulator-5554', 3)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'wm', 'user-rotation', 'lock', '3',
      )
    })

    it('locks display back to portrait via wm user-rotation', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.setRotation('emulator-5554', 0)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'wm', 'user-rotation', 'lock', '0',
      )
    })

    // Legacy `settings put system user_rotation` is silently ignored on newer Android
    // (API 37): the display does not rotate, only a rotation-suggestion appears. wm
    // user-rotation lock works on API 34 and 37, and locks regardless of auto-rotate,
    // so the legacy settings writes are dropped entirely.
    it('does not use legacy settings user_rotation / accelerometer_rotation', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.setRotation('emulator-5554', 3)
      const calls = (runner.exec as ReturnType<typeof vi.fn>).mock.calls
      expect(calls.every((c) => !c.includes('user_rotation') && !c.includes('accelerometer_rotation'))).toBe(true)
    })
  })

  // Outputs measured on API 34 (`Pixel_9_tapflow`, 2026-10-02).
  //
  // Mutation: read anything unrecognised as `free`. The boot would then leave a landscape lock alone.
  describe('getUserRotation', () => {
    const reading = (out: string) => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValue(out)
      return new AdbWrapper(runner).getUserRotation('emulator-5554')
    }

    it('reads free and each lock', async () => {
      await expect(reading('free\n')).resolves.toEqual({ mode: 'free' })
      await expect(reading('lock 3\n')).resolves.toEqual({ mode: 'lock', rotation: 3 })
      await expect(reading('lock 0')).resolves.toEqual({ mode: 'lock', rotation: 0 })
    })

    it('refuses an answer it cannot read', async () => {
      await expect(reading('Error: argument needs to be either -d, free or lock.')).rejects.toThrow(/rotation lock/)
      await expect(reading('')).rejects.toThrow(/rotation lock/)
    })
  })

  describe('inputText', () => {
    it('sends `input text` with spaces encoded as %s', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.inputText('emulator-5554', 'user@example.com pw')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'input', 'text', 'user@example.com%spw')
    })

    it('backslash-escapes shell metacharacters', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.inputText('emulator-5554', 'a(b)&c;d')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'input', 'text', 'a\\(b\\)\\&c\\;d')
    })

    // #1470: mksh expands `?` even as a single argument (against `/`, where `/d` exists), `[...]` as
    // a bracket glob, and `{a,b}` because `braceexpand` is enabled by default in mksh.
    it.each([
      ['?', '\\?'],
      ['[', '\\['],
      [']', '\\]'],
      ['{', '\\{'],
      ['}', '\\}'],
      ['[a-z]', '\\[a-z\\]'],
      ['{a,b}', '\\{a,b\\}'],
      ['{"a":1,"b":2}', '\\{\\"a\\":1,\\"b\\":2\\}'],
    ])('backslash-escapes glob and brace metacharacters (%s → %s)', async (input, encoded) => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.inputText('emulator-5554', input)
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'input', 'text', encoded)
    })

    // What `input` receives, not what was passed: adb joins everything after `shell` with spaces and the device shell
    // parses the line again (#1470). A POSIX sh in a directory with single-char entries (`a`, `d`, as Android's `/`
    // holds `/d`) and `sys` stands in for the device's mksh, and `printf` stands in for `input`.
    it('hands every printable ASCII character and glob/brace/injection string through /bin/sh intact', async () => {
      const tmp = mkdtempSync(path.join(os.tmpdir(), 'tapflow-input-text-'))
      try {
        for (const name of ['a', 'd', 'sys']) writeFileSync(path.join(tmp, name), '')
        const allAscii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(0x20 + i))
        const cases = [
          ...allAscii,
          'a?b', 's?s', '[a]', '[a-z]', '[!a]', '[^a]', 's[y]s',
          '{a,b}', 'a{b,c}d', '{"a":1,"b":2}',
          '!(a)', '!a', '$!', '${!a}', '$(id)', '`id`', '$HOME', '${HOME}',
          '~', '~root', 'a=~', "'single'", '"double"', '\\backslash\\',
          'a|b&c;d<e>f(g)h#i*j', '50% off', '%s', '-', '--help',
        ]
        for (const text of cases) {
          const runner = mockRunner()
          await new AdbWrapper(runner).inputText('emulator-5554', text)
          const args = vi.mocked(runner.exec).mock.calls[0]
          const deviceLine = args.slice(args.indexOf('shell') + 1).join(' ').replace(/^input /, "printf '%s\\n' ")
          const argv = execFileSync('/bin/sh', ['-c', deviceLine], { cwd: tmp, encoding: 'utf8', timeout: 5_000 })
            .split('\n')
            .slice(0, -1)
          expect(argv, `inputText(${JSON.stringify(text)})`).toEqual(['text', text.replace(/ /g, '%s')])
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
      // Starts a shell per case, over a hundred: more than the default 5 s on a busy machine.
    }, 30_000)

    it('escapes a literal % so it is not re-expanded as %s (space)', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await wrapper.inputText('emulator-5554', '50% off')
      // % → \% (literal), space → %s
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'input', 'text', '50\\%%soff')
    })

    // The text can be a flow's secret, and a failed exec's message is its whole command line.
    it('fails without the typed text in its message', async () => {
      const runner = mockRunner()
      vi.mocked(runner.exec).mockRejectedValueOnce(Object.assign(new Error('Command failed: adb -s emulator-5554 shell input text hunter2'), { code: 1 }))
      const wrapper = new AdbWrapper(runner)
      const error = await wrapper.inputText('emulator-5554', 'hunter2').then(() => null, (e: unknown) => e as Error)
      expect(error).toBeInstanceOf(PlatformError)
      expect(error!.message).toBe('adb input text failed (exit 1)')
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error!))).not.toContain('hunter2')
    })

    it('rejects non-ASCII text instead of silently typing nothing', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.inputText('emulator-5554', '안녕')).rejects.toThrow(PlatformError)
      expect(runner.exec).not.toHaveBeenCalled()
    })
  })

  describe('sendKeyCombination', () => {
    it('presses the keys together with `input keycombination`, in order', async () => {
      const runner = mockRunner()
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.sendKeyCombination('emulator-5554', ['59', '21'])).resolves.toBe(true)
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'input', 'keycombination', '59', '21', '2>&1')
    })

    // Measured on an API 28 AVD: the command is unknown, `input` prints its usage to stderr, and the
    // shell still exits 0 — so the redirected output is the only thing that says nothing was pressed.
    it('answers false where `input` does not know the command, though adb exits 0', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockResolvedValue(
        'Error: Unknown command: keycombination\nUsage: input [<source>] <command> [<arg>...]\n',
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.sendKeyCombination('emulator-5554', ['59', '21'])).resolves.toBe(false)
    })

    // Measured exit 0 on API 28 only. An `input` that exits non-zero rejects, with the usage text on
    // the error's stdout — still "cannot hold a modifier", not a dispatch that failed.
    it('answers false where the unknown command exits non-zero', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValue(
        Object.assign(new Error('Command failed'), { stdout: 'Error: Unknown command: keycombination\n' }),
      )
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.sendKeyCombination('emulator-5554', ['59', '21'])).resolves.toBe(false)
    })

    it('rejects when adb itself fails', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('device offline'))
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.sendKeyCombination('emulator-5554', ['59', '21'])).rejects.toThrow('device offline')
    })
  })

  // #607. Measured on Pixel_6_tapflow (API 34): `enable` exits 0, the state reads back as `enabled`
  // with no delay, and `dumpsys connectivity` reports "Active default network: none" — so the OS is
  // genuinely offline and the app's own connectivity callbacks fire without anything being faked.
  describe('airplane mode', () => {
    /** `cmd connectivity airplane-mode …` — set with an argument, read without one. */
    const connectivity = (state: string, opts: { setExit?: Error } = {}) => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockImplementation(async (...args: string[]) => {
        if (!args.includes('airplane-mode')) return ''
        const isSet = args.includes('enable') || args.includes('disable')
        if (isSet && opts.setExit) throw opts.setExit
        return isSet ? '' : `${state}
`
      })
      return runner
    }

    it('reads the state with no argument', async () => {
      const runner = connectivity('enabled')
      expect(await new AdbWrapper(runner).airplaneMode('emulator-5554')).toBe(true)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'connectivity', 'airplane-mode',
      )
    })

    it('reads disabled as false', async () => {
      expect(await new AdbWrapper(connectivity('disabled')).airplaneMode('emulator-5554')).toBe(false)
    })

    it('sets it on, then verifies by reading back', async () => {
      const runner = connectivity('enabled')
      await new AdbWrapper(runner).setAirplaneMode('emulator-5554', true)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'connectivity', 'airplane-mode', 'enable',
      )
      // The read-back is the point, not decoration — see the test below.
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'connectivity', 'airplane-mode',
      )
    })

    it('sets it off with disable', async () => {
      const runner = connectivity('disabled')
      await new AdbWrapper(runner).setAirplaneMode('emulator-5554', false)
      expect(runner.exec).toHaveBeenCalledWith(
        '-s', 'emulator-5554', 'shell', 'cmd', 'connectivity', 'airplane-mode', 'disable',
      )
    })

    it('confirms the state when the read agrees', async () => {
      const r = await new AdbWrapper(connectivity('enabled')).setAirplaneMode('emulator-5554', true)
      expect(r).toEqual({ confirmed: true, offline: true })
    })

    // **The reason the read-back exists.** An image whose `cmd connectivity` does not know
    // `airplane-mode` answers non-zero and throws from the write — but a command that succeeds and
    // does nothing would otherwise be reported as a device taken offline. tapflow is a QA tool: a
    // false "offline" gets signed off, and the bug it hides is filed against the app under test.
    // `clearAppData` above guards the same shape for `pm clear`.
    //
    // **Reports rather than throws**, and `offline` is what the *device* said, not what was asked
    // for. A caller that only learned "it failed" would have to guess which of the two states it is
    // looking at, and guessing wrong here is exactly the false "offline" above.
    it('reports unconfirmed, with the device state, when the write has no effect', async () => {
      const r = await new AdbWrapper(connectivity('disabled')).setAirplaneMode('emulator-5554', true)
      expect(r).toEqual({ confirmed: false, offline: false })
    })

    it('reports the same way when asked to turn it off and it stays on', async () => {
      const r = await new AdbWrapper(connectivity('enabled')).setAirplaneMode('emulator-5554', false)
      expect(r).toEqual({ confirmed: false, offline: true })
    })

    // **The write landed and the confirmation did not.** The device has probably already changed,
    // so the requested value is the best evidence there is — falling back to the old one would
    // report an offline device as online, the failure this whole path exists to prevent.
    it('reports the requested state when the read-back itself fails', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockImplementation(async (...args: string[]) => {
        if (!args.includes('airplane-mode')) return ''
        if (args.includes('enable') || args.includes('disable')) return ''   // write lands
        return 'Connectivity service commands:'                             // read is unreadable
      })
      const r = await new AdbWrapper(runner).setAirplaneMode('emulator-5554', true)
      expect(r).toEqual({ confirmed: false, offline: true })
    })

    // A write that fails is different: the device is unchanged, so the caller's own before-state is
    // still true and there is nothing to report back — it throws.
    it('throws when the write itself fails, leaving the caller its own state', async () => {
      const runner = connectivity('disabled', { setExit: new Error('exit 255') })
      await expect(new AdbWrapper(runner).setAirplaneMode('emulator-5554', true)).rejects.toThrow()
    })

    // A call that hangs would hold the device's network queue, or land after a later change on it (#1552).
    it('bounds every command, so none outlives its turn', async () => {
      const runner = mockRunner()
      runner.execBounded = vi.fn(async (_ms: number, ...args: string[]) => (args.includes('enable') ? '' : 'enabled\n'))
      await new AdbWrapper(runner).setAirplaneMode('emulator-5554', true)
      expect(vi.mocked(runner.execBounded).mock.calls.map(([ms]) => ms)).toEqual([5_000, 5_000, expect.any(Number)])
      expect(runner.exec).not.toHaveBeenCalled()
    })

    it('reads the device back when the write is killed at its bound, since it may have landed', async () => {
      const killed = Object.assign(new Error('killed'), { killed: true })
      const r = await new AdbWrapper(connectivity('enabled', { setExit: killed })).setAirplaneMode('emulator-5554', true)
      expect(r).toEqual({ confirmed: true, offline: true })
    })

    describe('waits for the network to follow the setting', () => {
      /** A device whose setting reads back at once and whose default network answers `networks` in turn, then its last. */
      const following = (setting: 'enabled' | 'disabled', networks: (string | Error)[]) => {
        const runner = connectivity(setting)
        const plain = vi.mocked(runner.exec).getMockImplementation()!
        let at = 0
        const reads: number[] = []
        vi.mocked(runner.exec).mockImplementation(async (...args: string[]) => {
          if (!args.some((x) => x.includes('dumpsys connectivity'))) return plain(...args)
          const next = networks[Math.min(reads.push(at) - 1, networks.length - 1)]!
          if (next instanceof Error) throw next
          return next
        })
        const adb = new AdbWrapper(runner, () => at, async (ms) => { at += ms })
        return { adb, reads, elapsed: () => at }
      }
      const NONE = 'Active default network: none\n'
      const BACK = 'Active default network: 105\n'

      it('answers online only once a default network is back', async () => {
        const d = following('disabled', [NONE, NONE, NONE, BACK])
        expect(await d.adb.setAirplaneMode('emulator-5554', false)).toEqual({ confirmed: true, offline: false })
        expect(d.reads).toHaveLength(4)
      })

      it('answers offline only once the default network is gone', async () => {
        const d = following('enabled', [BACK, BACK, NONE])
        expect(await d.adb.setAirplaneMode('emulator-5554', true)).toEqual({ confirmed: true, offline: true })
        expect(d.reads).toHaveLength(3)
      })

      // Seen on the network 5 s after airplane mode went on: "offline" would be a sign-off on something nobody saw.
      it('does not confirm offline while a network is still there after 5 s', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const d = following('enabled', [BACK])
        expect(await d.adb.setAirplaneMode('emulator-5554', true)).toEqual({ confirmed: false, offline: true })
        expect(d.elapsed()).toBe(5_000)
      })

      // The last read has only the time that is left, and being cut off must not turn "seen" into "could not read".
      it('does not confirm offline when the last read is cut off', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        let at = 0
        let cut = 0
        const runner = mockRunner()
        runner.execBounded = vi.fn(async (ms: number, ...args: string[]) => {
          if (!args.some((x) => x.includes('dumpsys'))) return args.includes('enable') ? '' : 'enabled\n'
          at += Math.min(ms, 90)
          if (ms < 90) {
            cut++
            throw Object.assign(new Error('killed'), { killed: true })
          }
          return BACK
        })
        const adb = new AdbWrapper(runner, () => at, async (ms) => { at += ms })
        expect(await adb.setAirplaneMode('emulator-5554', true)).toEqual({ confirmed: false, offline: true })
        // The case itself happened: 90 ms reads 100 ms apart leave the last one 60 ms.
        expect(cut).toBe(1)
      })

      // A device may have no network to come back to, so this is not a failure to go online.
      it('gives up after 5 s and answers what the setting said', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const d = following('disabled', [NONE])
        expect(await d.adb.setAirplaneMode('emulator-5554', false)).toEqual({ confirmed: true, offline: false })
        expect(d.elapsed()).toBe(5_000)
      })

      it.each([
        ['the line is not there', 'something else\n'],
        ['the read fails', new Error('exit 1')],
      ])('does not wait when %s', async (_why, answer) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const d = following('disabled', [answer])
        expect(await d.adb.setAirplaneMode('emulator-5554', false)).toEqual({ confirmed: true, offline: false })
        expect(d.reads).toHaveLength(1)
        expect(d.elapsed()).toBe(0)
      })

      it('does not wait for a switch the device did not make', async () => {
        const d = following('enabled', [NONE])
        expect(await d.adb.setAirplaneMode('emulator-5554', false)).toEqual({ confirmed: false, offline: true })
        expect(d.reads).toHaveLength(0)
      })
    })

    // Output tapflow cannot read is not "off" — reporting it as off is the same false negative the
    // read-back exists to prevent, arrived at from the other side.
    it('refuses to read an answer it does not recognise', async () => {
      const runner = connectivity('Connectivity service commands:')   // the help text
      await expect(new AdbWrapper(runner).airplaneMode('emulator-5554')).rejects.toThrow(PlatformError)
    })
  })

  describe('clearAppData', () => {
    it('runs pm clear and succeeds on "Success" output', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockImplementation(async (...args: string[]) =>
        args.includes('clear') ? 'Success\n' : '')
      const wrapper = new AdbWrapper(runner)
      await wrapper.clearAppData('emulator-5554', 'com.example.app')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'pm', 'clear', 'com.example.app')
    })

    it('throws PlatformError when pm clear reports Failed (exit code 0)', async () => {
      const runner = mockRunner()
      ;(runner.exec as ReturnType<typeof vi.fn>).mockImplementation(async (...args: string[]) =>
        args.includes('clear') ? 'Failed\n' : '')
      const wrapper = new AdbWrapper(runner)
      await expect(wrapper.clearAppData('emulator-5554', 'unknown.pkg')).rejects.toThrow(PlatformError)
    })

    // Android 14 kills the app's next launch when its data is cleared while its screens are still up (AdbWrapper's
    // `closeBeforeClear`). Each reply is the lines the device printed, Pixel_9_tapflow, Android 14.
    describe('closing the app first', () => {
      const APP = 'com.example.app'
      const HOME = `  * Task{e1 #1 type=home A=10170:com.google.launcher U=0 visible=true sz=1}
    * Hist  #0: ActivityRecord{e2 u0 com.google.launcher/.Launcher t1}
  Window #0 Window{e3 u0 com.google.launcher/com.google.launcher.Launcher}:
`
      const task = (pkg: string) => `  * Task{a1 #504 type=standard A=10194:${pkg} U=0 visible=false sz=1}\n`
      const activity = (pkg: string) => `    * Hist  #0: ActivityRecord{a2 u0 ${pkg}/.MainActivity t504 f} isExiting}\n`
      const window = (pkg: string) => `  Window #8 Window{a3 u0 ${pkg}/${pkg}.MainActivity EXITING}:\n`
      const OPEN = HOME + task(APP) + activity(APP) + window(APP)

      /** Answers the reads in turn, the last one from then on, on a clock only the waits move. */
      function device(...reads: (string | Error)[]) {
        const ran: string[] = []
        const bounds: number[] = []
        let list = ''
        let clock = 0
        const runner = mockRunner()
        vi.mocked(runner.exec).mockImplementation(async (...args: string[]) => {
          const cmd = args.slice(3).join(' ')
          const what = cmd.includes('dumpsys') ? 'read' : cmd
          ran.push(what)
          if (what === 'read') list = cmd
          if (what !== 'read') return cmd.startsWith('pm clear') ? 'Success\n' : ''
          const reply = reads.length > 1 ? reads.shift()! : reads[0]!
          if (reply instanceof Error) throw reply
          return reply
        })
        // From here on each call takes `took` ms, cut off by its bound as `execFile`'s timeout does.
        const slow = (took: number) => {
          runner.execBounded = async (ms, ...args) => {
            bounds.push(ms)
            clock += Math.min(took, ms)
            if (took > ms) throw new Error('Command failed: adb')
            return runner.exec(...args)
          }
        }
        const wrapper = new AdbWrapper(runner, () => clock, async (ms) => { clock += ms })
        return { ran, bounds, slow, list: () => list, clear: () => wrapper.clearAppData('emulator-5554', APP), waited: () => clock }
      }
      const STOP = `am force-stop --user 0 ${APP}`
      const CLEAR = `pm clear ${APP}`

      it('clears only once its activities and then its windows are gone', async () => {
        const d = device(OPEN, OPEN, HOME + task(APP) + window(APP), HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', STOP, 'read', 'read', 'read', CLEAR, 'read'])
      })

      it('waits for an activity that has no window left', async () => {
        const d = device(OPEN, HOME + task(APP) + activity(APP), HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', STOP, 'read', 'read', CLEAR, 'read'])
      })

      it('reads once and stops nothing when the app is not open', async () => {
        const d = device(HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', CLEAR])
        expect(d.waited()).toBe(0)
      })

      // A permission dialog is another app's activity in the app's own task: a force-stop leaves the task, and the clear
      // removes it after it has returned.
      it('returns only once a task another app\'s screen kept is gone', async () => {
        const kept = HOME + task(APP) + activity('com.google.android.permissioncontroller')
        const d = device(kept + activity(APP), kept, kept, HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', STOP, 'read', CLEAR, 'read', 'read'])
      })

      it('does not take another package, or the last focused task, for the app', async () => {
        const others = [`${APP}2`, `${APP}.debug`, `x.${APP}`, 'com.exampleXapp'].map((p) => task(p) + activity(p) + window(p)).join('')
        const d = device(`${HOME}${others}      mLastFocusedRootTask=Task{a1 #504 type=standard A=10194:${APP}}\n`)
        await d.clear()
        expect(d.ran).toEqual(['read', CLEAR])
      })

      // `pm clear` removes the data and task of user 0 only, so the app in a work profile needs no stop or wait of ours.
      it('neither stops nor waits for the app in another profile', async () => {
        const asUser10 = (line: string) => line.replace('A=10194', 'A=1010194').replace('U=0', 'U=10').replace(' u0 ', ' u10 ')
        const profile = [task(APP), `  * Task{a1 #504 type=standard I=${APP}/.MainActivity U=0 sz=1}\n`, activity(APP), window(APP)].map(asUser10).join('')
        const only = device(HOME + profile)
        await only.clear()
        expect(only.ran).toEqual(['read', CLEAR])
        const both = device(OPEN + profile, HOME + profile)
        await both.clear()
        expect(both.ran).toEqual(['read', STOP, 'read', CLEAR, 'read'])
        expect(both.waited()).toBe(0)
      })

      const warned = async (run: () => Promise<void>) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
          await run()
          return warn.mock.calls.flat().join(' ')
        } finally {
          warn.mockRestore()
        }
      }

      it('clears an app that never closes, after waiting for each no longer than its limit', async () => {
        const d = device(OPEN)
        expect(await warned(d.clear)).toContain('its next launch may be killed: it is still open')
        expect(d.ran).toContain(CLEAR)
        expect(d.waited()).toBeGreaterThanOrEqual(5_000)
        expect(d.waited()).toBeLessThan(5_200)
      })

      // A run reset gives the whole clear 10 s, and the slowest device is where the reads take longest.
      it('keeps to the same limits when every call is slow, and still says the app was open', async () => {
        const d = device(OPEN)
        d.slow(700)
        const said = await warned(d.clear)
        expect(d.ran).toContain(CLEAR)
        expect(d.waited()).toBeLessThan(5_200)
        expect(Math.max(...d.bounds)).toBeLessThanOrEqual(3_000)
        expect(said).toContain('it is still open')
        expect(said).not.toContain('Command failed')
      })

      it('reads again after a read that failed, rather than clearing while the app still closes', async () => {
        const d = device(OPEN, new Error('device offline'), OPEN, HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', STOP, 'read', 'read', 'read', CLEAR, 'read'])
      })

      it.each([
        ['a task alone', task(APP)],
        ['an activity in another task', activity(APP)],
        ['a window alone', window(APP)],
        ['the task of a singleInstance activity', task(`${APP}:12345`)],
        ['a task with no affinity', `  * Task{a1 #504 type=standard I=${APP}/.MainActivity U=0 sz=1}\n`],
      ])('takes %s for an open app', async (_, line) => {
        const d = device(HOME + line, HOME)
        await d.clear()
        expect(d.ran).toEqual(['read', STOP, 'read', CLEAR, 'read'])
      })

      // The replies above are already filtered; this is the device's own filter over what dumpsys prints around the lines.
      it('asks the device for every task, activity and window line, and nothing else', async () => {
        const d = device(HOME)
        await d.clear()
        const activities = `ACTIVITY MANAGER ACTIVITIES\n${task(APP)}${activity(APP)}      packageName=${APP}\n      mLastFocusedRootTask=Task{a1 #504 A=10194:${APP}}\n`
        const windows = `WINDOW MANAGER WINDOWS\n${window(APP)}    mOwnerUid=10194 package=${APP}\n`
        const sh = (act: string, win: string) => execFileSync('sh', ['-c', `dumpsys() { if [ "$1" = activity ]; then printf %s "$ACT"; else printf %s "$WIN"; fi; }; ${d.list()}`],
          { encoding: 'utf8', env: { ...process.env, ACT: act, WIN: win } })
        expect(sh(activities, windows)).toBe(task(APP) + activity(APP) + window(APP))
        // grep exits 1 when it finds nothing, and adb would pass that on as a failure.
        expect(sh('', '')).toBe('')
      })

      it.each([['fails', new Error('device offline')], ['lists no screen at all', 'Can\'t find service: activity\n'], ['lists only the windows', window('com.google.launcher')], ['lists only the tasks', task('com.google.launcher')]])(
        'still clears when the read %s, and says the launch may be killed', async (_, reply) => {
          const d = device(reply)
          expect(await warned(d.clear)).toContain('its next launch may be killed')
          expect(d.ran).toEqual(['read', CLEAR])
        })
    })
  })

  // A package name is placed after `adb shell`, where the device shell parses the joined line again, and it arrives
  // from `app:clear-state` (a flow, MCP) and an uploaded APK's manifest (launch, app log watch, the clear before an
  // install). Unchecked, `com.x; touch f` ran `touch f` on the device as `shell`. Mutation: drop the check in any one
  // method — its row reaches the runner.
  describe('package names that are more than one word to the device shell', () => {
    const hostile = [
      'com.example.app; touch /data/local/tmp/p',
      'com.example.app && id',
      'com.example.app | id',
      'com.example.app$(id)',
      'com.example.app`id`',
      'com.example.app\nid',
      "com.example.app'",
      'com.example app',
      '',
    ]
    const calls = {
      clearAppData: (w: AdbWrapper, p: string) => w.clearAppData('emulator-5554', p),
      getAppUid: (w: AdbWrapper, p: string) => w.getAppUid('emulator-5554', p),
      launchApp: (w: AdbWrapper, p: string) => w.launchApp('emulator-5554', p),
      'launchApp with arguments': (w: AdbWrapper, p: string) => w.launchApp('emulator-5554', p, { arguments: { a: '1' } }),
    }
    const reached = (runner: AdbRunner, name: string) =>
      vi.mocked(runner.exec).mock.calls.some((args) => args.some((a) => a.includes(name)))

    for (const [method, call] of Object.entries(calls)) {
      it.each(hostile)(`${method} refuses %j before it reaches adb`, async (name) => {
        const runner = mockRunner()
        await expect(call(new AdbWrapper(runner), name)).rejects.toBeInstanceOf(ValidationError)
        expect(runner.exec).not.toHaveBeenCalled()
      })

      // The control for the rows above: the same call with a real name does reach adb, so their silence is the
      // check's doing and not a call that never runs.
      it.each(['com.example_1.app2', 'com.Example.App'])(`${method} still runs the real package name %s`, async (name) => {
        const runner = mockRunner()
        await call(new AdbWrapper(runner), name).catch(() => {})
        expect(reached(runner, name)).toBe(true)
      })
    }

    // A run reset's ids pass `RESETTABLE_APP_ID`, which allows `-`: such an id is no Android app, so nothing to clear —
    // as `pm path` used to answer — rather than a failed reset. Still never sent to the device shell.
    it.each([...hostile, 'com.example.my-app', 'myapp'])('clearAppDataIfInstalled treats %j as not installed', async (name) => {
      const runner = mockRunner()
      await expect(new AdbWrapper(runner).clearAppDataIfInstalled('emulator-5554', name)).resolves.toBeUndefined()
      expect(runner.exec).not.toHaveBeenCalled()
    })

    it('clearAppDataIfInstalled still asks pm about a real package name', async () => {
      const runner = mockRunner()
      await new AdbWrapper(runner).clearAppDataIfInstalled('emulator-5554', 'com.Example.App')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'pm', 'path', 'com.Example.App')
    })
  })

  describe('dumpUiHierarchy', () => {
    const XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<hierarchy rotation="0"><node bounds="[0,0][1080,2400]" /></hierarchy>`
    // Answers each adb call by what it runs: the push, the tree dump jar, or uiautomator dump.
    const dumper = (replies: { push?: string | Error; tree?: string | Error; stock?: string }): AdbRunner => ({
      exec: vi.fn(async (...args: string[]) => {
        const reply = args.includes('push') ? replies.push ?? ''
          : args.includes('app_process') ? replies.tree ?? ''
            : args.includes('uiautomator') ? replies.stock ?? '' : ''
        if (reply instanceof Error) throw reply
        return reply
      }),
      execBinary: vi.fn(),
      listAvds: vi.fn(async () => []),
    })
    const ran = (runner: AdbRunner, what: string) => vi.mocked(runner.exec).mock.calls.filter((c) => c.includes(what))
    const UNSUPPORTED = 'TAPFLOW_UIDUMP_UNSUPPORTED java.lang.ClassNotFoundException: com.android.uiautomator.core.UiAutomationShellWrapper\n'

    it('reads the tree with the dump jar, pushed once and named by its content', async () => {
      const runner = dumper({ tree: XML })
      const wrapper = new AdbWrapper(runner)
      expect(await wrapper.dumpUiHierarchy('emulator-5554')).toBe(XML)
      await wrapper.dumpUiHierarchy('emulator-5554')
      const pushes = ran(runner, 'push')
      expect(pushes).toHaveLength(1)
      const devicePath = pushes[0]!.at(-1)!
      expect(devicePath).toMatch(/^\/data\/local\/tmp\/tapflow-uidump-[0-9a-f]{12}\.jar$/)
      expect(ran(runner, 'app_process')[0]).toEqual([
        '-s', 'emulator-5554', 'exec-out', `CLASSPATH=${devicePath}:/system/framework/uiautomator.jar`,
        'timeout', '4', 'app_process', '/system/bin', 'dev.tapflow.uidump.TreeDump', '/dev/tty', '1000',
      ])
      expect(ran(runner, 'uiautomator')).toHaveLength(0)
    })

    it('pushes the jar to each device', async () => {
      const runner = dumper({ tree: XML })
      const wrapper = new AdbWrapper(runner)
      await wrapper.dumpUiHierarchy('emulator-5554')
      await wrapper.dumpUiHierarchy('emulator-5556')
      expect(ran(runner, 'push').map((c) => c[1])).toEqual(['emulator-5554', 'emulator-5556'])
    })

    it('keeps the XML of a dump that ended with a non-zero status', async () => {
      const runner = dumper({ tree: Object.assign(new Error('exit 124'), { stdout: XML }) })
      expect(await new AdbWrapper(runner).dumpUiHierarchy('emulator-5554')).toBe(XML)
    })

    it('uses uiautomator dump from then on for a device whose image lacks the classes', async () => {
      const runner = dumper({ tree: UNSUPPORTED, stock: XML })
      const wrapper = new AdbWrapper(runner)
      expect(await wrapper.dumpUiHierarchy('emulator-5554')).toBe(XML)
      expect(await wrapper.dumpUiHierarchy('emulator-5554')).toBe(XML)
      expect(ran(runner, 'app_process')).toHaveLength(1)
      expect(ran(runner, 'uiautomator')).toHaveLength(2)
    })

    it.each([
      ['a failure inside the classes', 'ERROR java.lang.IllegalStateException: UiAutomationService already registered!\n'],
      ['no window to read', 'ERROR: no active window to read\n'],
    ])('falls back for one dump on %s, and tries the jar again next time', async (_, tree) => {
      const runner = dumper({ tree, stock: XML })
      const wrapper = new AdbWrapper(runner)
      expect(await wrapper.dumpUiHierarchy('emulator-5554')).toBe(XML)
      await wrapper.dumpUiHierarchy('emulator-5554')
      expect(ran(runner, 'app_process')).toHaveLength(2)
    })

    it('runs one dump at a time on a device, since a second UiAutomation cannot connect', async () => {
      let running = 0
      let most = 0
      const runner: AdbRunner = {
        exec: vi.fn(async (...args: string[]) => {
          if (!args.includes('app_process')) return ''
          most = Math.max(most, ++running)
          await new Promise((r) => setTimeout(r, 5))
          running--
          return XML
        }),
        execBinary: vi.fn(),
        listAvds: vi.fn(async () => []),
      }
      const wrapper = new AdbWrapper(runner)
      const reads = await Promise.all([1, 2, 3].map(() => wrapper.dumpUiHierarchy('emulator-5554')))
      expect(reads).toEqual([XML, XML, XML])
      expect(most).toBe(1)
    })

    it('goes on with the next dump after one that failed', async () => {
      let trees = 0
      const runner: AdbRunner = {
        // The first read gets nothing from either dump; the one after it gets the tree.
        exec: vi.fn(async (...args: string[]) => (args.includes('app_process') && trees++ > 0 ? XML : '')),
        execBinary: vi.fn(),
        listAvds: vi.fn(async () => []),
      }
      const wrapper = new AdbWrapper(runner)
      const first = wrapper.dumpUiHierarchy('emulator-5554')
      const second = wrapper.dumpUiHierarchy('emulator-5554')
      await expect(first).rejects.toThrow(PlatformError)
      await expect(second).resolves.toBe(XML)
    })

    // A wiped emulator comes back on the same serial with an empty /data/local/tmp.
    it('pushes the jar again after a read that produced nothing it recognises', async () => {
      const runner = dumper({ tree: 'Error: Could not find or load main class dev.tapflow.uidump.TreeDump\n', stock: XML })
      const wrapper = new AdbWrapper(runner)
      await wrapper.dumpUiHierarchy('emulator-5554')
      await wrapper.dumpUiHierarchy('emulator-5554')
      expect(ran(runner, 'push')).toHaveLength(2)
    })

    // With uiautomator dump after it, both must fit the relay's 15 s tree deadline.
    // A clock that stands still: what the server spent comes off the dump's cap in whole seconds, rounded up, so on the
    // real clock a runner slow enough to take 1 ms there made it 9 (CI, PR #1220).
    it('gives the jar a shorter cap than the dump it falls back to', async () => {
      const runner = dumper({ tree: '', stock: XML })
      await new AdbWrapper(runner, () => 1_000_000).dumpUiHierarchy('emulator-5554', 10)
      expect(ran(runner, 'app_process')[0]).toContain('4')
      expect(ran(runner, 'uiautomator')[0]).toContain('10')
    })

    it('falls back when the jar cannot be pushed', async () => {
      const runner = dumper({ push: new Error('adb: error: failed to copy'), stock: XML })
      expect(await new AdbWrapper(runner).dumpUiHierarchy('emulator-5554')).toBe(XML)
      expect(ran(runner, 'app_process')).toHaveLength(0)
    })

    it('runs uiautomator dump under the device-side timeout command', async () => {
      const runner = dumper({ tree: UNSUPPORTED, stock: XML })
      await new AdbWrapper(runner, () => 1_000_000).dumpUiHierarchy('emulator-5554')
      expect(ran(runner, 'uiautomator')[0]).toEqual([
        '-s', 'emulator-5554', 'exec-out',
        'timeout', '10', 'uiautomator', 'dump', '/dev/tty',
      ])
    })

    it('strips the trailing status line and returns clean XML', async () => {
      const runner = dumper({ tree: UNSUPPORTED, stock: `${XML}UI hierarchy dumped to: /dev/tty\n` })
      expect(await new AdbWrapper(runner).dumpUiHierarchy('emulator-5554')).toBe(XML)
    })

    it('throws PlatformError when neither dump produced XML', async () => {
      const runner = dumper({ tree: '', stock: '' })
      await expect(new AdbWrapper(runner).dumpUiHierarchy('emulator-5554')).rejects.toThrow(PlatformError)
    })

    it('throws PlatformError on truncated XML (dump killed mid-write)', async () => {
      const cut = `<?xml version='1.0'?>\n<hierarchy rotation="0"><node `
      const runner = dumper({ tree: cut, stock: cut })
      await expect(new AdbWrapper(runner).dumpUiHierarchy('emulator-5554')).rejects.toThrow(PlatformError)
    })

    // The cut-off output can be on-screen text: the caller's message keeps it, the log's does not (CodeRabbit, #1242).
    it('keeps what a cut-off dump printed out of the error\'s text for a log', async () => {
      const cut = `<?xml version='1.0'?>\n<hierarchy rotation="0"><node text="Jane Doe" `
      const runner = dumper({ tree: cut, stock: cut })
      const e = await new AdbWrapper(runner).dumpUiHierarchy('emulator-5554').catch((x: unknown) => x)
      expect(e).toBeInstanceOf(DumpNoXmlError)
      expect((e as DumpNoXmlError).message).toContain('Jane Doe')
      expect((e as DumpNoXmlError).logged).not.toContain('Jane Doe')
      expect((e as DumpNoXmlError).logged).toContain('produced no XML')
    })
  })

  describe('setPosture', () => {
    it('sends the posture to the emulator console', async () => {
      const runner = { exec: vi.fn().mockResolvedValue('OK'), execBinary: vi.fn(), listAvds: vi.fn() }
      await new AdbWrapper(runner as never).setPosture('emulator-5554', '1')
      // `emu`, not `shell cmd device_state`: the guest command moves the framework and leaves the
      // emulator rendering the screen it had, so the capture keeps streaming the unfolded panel.
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'emu', 'posture', '1')
    })

    it('throws on a KO answer, which the console gives with a zero exit code', async () => {
      const runner = {
        exec: vi.fn().mockResolvedValue('KO: Usage: "posture <posture_id>"'),
        execBinary: vi.fn(), listAvds: vi.fn(),
      }
      // Without reading the text this refusal is invisible: adb exits 0 and the device does not move.
      await expect(new AdbWrapper(runner as never).setPosture('emulator-5554', '9'))
        .rejects.toThrow(/refused/)
    })
  })

  describe('keyguard', () => {
    it('reads the keyguard from the window policy dump, and dismisses it through the window manager', async () => {
      const runner = { exec: vi.fn().mockResolvedValue('      showing=true\n      secure=false\n'), execBinary: vi.fn(), listAvds: vi.fn() }
      const adb = new AdbWrapper(runner as never)
      expect(await adb.keyguardState('emulator-5554')).toEqual({ showing: true, secure: false })
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'dumpsys', 'window', 'policy')
      await adb.dismissKeyguard('emulator-5554')
      expect(runner.exec).toHaveBeenCalledWith('-s', 'emulator-5554', 'shell', 'wm', 'dismiss-keyguard')
    })
  })

  describe('Lean mode commands', () => {
    const recorder = (answers: Record<string, string> = {}) => {
      const calls: string[] = []
      const runner = {
        exec: vi.fn(async (...args: string[]) => {
          const cmd = args.slice(3).join(' ')
          calls.push(cmd)
          for (const [k, v] of Object.entries(answers)) if (cmd.includes(k)) return v
          return ''
        }),
        execBinary: vi.fn(), listAvds: vi.fn(),
      }
      return { calls, adb: new AdbWrapper(runner as never) }
    }

    it('reads disabled packages as every package minus the enabled ones', async () => {
      const { adb } = recorder({
        'packages -e': 'package:android\r\npackage:com.google.android.youtube\r\n',
        'list packages': 'package:android\npackage:com.google.android.youtube\npackage:com.google.android.apps.wellbeing\n',
      })
      const s = await adb.packageStates('emulator-5554')
      expect([...s.enabled]).toEqual(['android', 'com.google.android.youtube'])
      expect([...s.disabled]).toEqual(['com.google.android.apps.wellbeing'])
    })

    it('refuses a package list that cannot be real', async () => {
      // An empty answer right after boot would otherwise read as "nothing is installed".
      const { adb } = recorder({ 'packages -e': 'package:android\n' })
      await expect(adb.packageStates('emulator-5554')).rejects.toThrow(/package list/)
    })

    it('disables for user 0 and enables, and refuses a change pm did not report', async () => {
      const { adb, calls } = recorder({ 'disable-user': 'Package x new state: disabled-user', 'enable --user': 'Package x new state: enabled' })
      await adb.setPackageEnabled('emulator-5554', 'x', false)
      await adb.setPackageEnabled('emulator-5554', 'x', true)
      expect(calls).toEqual(['pm disable-user --user 0 x', 'pm enable --user 0 x'])
      // pm prints an error with exit 0 for an unknown package, like `pm clear`.
      const quiet = recorder()
      await expect(quiet.adb.setPackageEnabled('emulator-5554', 'x', false)).rejects.toThrow(/x/)
    })

    it('reads a device file, and tells a missing one from an empty one', async () => {
      const none = recorder({ 'cat': '__TAPFLOW_NO_FILE__\n' })
      expect(await none.adb.readDeviceFile('emulator-5554', '/data/local/tmp/f')).toBeNull()
      const some = recorder({ 'cat': '{"a":1}' })
      expect(await some.adb.readDeviceFile('emulator-5554', '/data/local/tmp/f')).toBe('{"a":1}')
    })

    it('writes through a temp file, renamed into place and synced', async () => {
      const { adb, calls } = recorder()
      await adb.writeDeviceFile('emulator-5554', '/data/local/tmp/f', '{"q":"it\'s"}')
      const b64 = Buffer.from('{"q":"it\'s"}').toString('base64')
      // base64, so a quote in the content cannot end the shell string.
      expect(calls).toEqual([`echo ${b64} | base64 -d > /data/local/tmp/f.tmp && mv /data/local/tmp/f.tmp /data/local/tmp/f && sync`])
    })
  })
})

// #1135: Flow Capture's field reads and writes, through the jar's `Focused` class.
describe('AdbWrapper focused field', () => {
  const runnerWith = (out: string, input?: (input: string, timeoutMs: number, ...args: string[]) => Promise<string>): AdbRunner => ({
    exec: vi.fn(async (...args: string[]) => (args.includes('app_process') ? out : '')),
    execBinary: vi.fn(),
    listAvds: vi.fn(async () => []),
    ...(input ? { execInput: vi.fn(input) } : {}),
  })

  it('reads the focused field from the jar\'s line of JSON', async () => {
    const line = '{"identifier":"form.email","frame":{"x":1,"y":2,"width":3,"height":4},"secure":false,"value":"a\\nb"}'
    const runner = runnerWith(`noise\n${line}\n`)
    expect(await new AdbWrapper(runner).readFocused('emulator-5554')).toEqual({
      identifier: 'form.email', frame: { x: 1, y: 2, width: 3, height: 4 }, secure: false, value: 'a\nb',
    })
    const call = vi.mocked(runner.exec).mock.calls.find((c) => c.includes('app_process'))!
    expect(call.slice(-2)).toEqual(['dev.tapflow.uidump.Focused', 'read'])
  })

  it('reads nothing from output that is not JSON', async () => {
    expect(await new AdbWrapper(runnerWith('Killed\n')).readFocused('emulator-5554')).toBeNull()
  })

  it('sets text through stdin as base64, never in argv', async () => {
    const input = vi.fn(async () => '{"result":"ok"}\n')
    const runner = runnerWith('', input)
    expect(await new AdbWrapper(runner).setFocusedText('emulator-5554', '비밀 pass\nword')).toBe('ok')
    const [stdin, , ...args] = input.mock.calls[0] as unknown as [string, number, ...string[]]
    expect(Buffer.from(stdin.trim(), 'base64').toString('utf8')).toBe('비밀 pass\nword')
    expect(stdin.endsWith('\n')).toBe(true)
    expect(args.slice(-2)).toEqual(['dev.tapflow.uidump.Focused', 'set'])
    expect(args.join(' ')).not.toMatch(/비밀|pass|word/)
  })

  it.each(['ok', 'transformed', 'refused', 'rejected', 'no-focus', 'cannot-append-secure'])('passes the jar\'s %s through', async (result) => {
    const runner = runnerWith('', async () => `{"result":"${result}"}`)
    expect(await new AdbWrapper(runner).setFocusedText('emulator-5554', 'x')).toBe(result)
  })

  it('answers failed for a verdict it does not know, or none', async () => {
    expect(await new AdbWrapper(runnerWith('', async () => '{"result":"maybe"}')).setFocusedText('emulator-5554', 'x')).toBe('failed')
    expect(await new AdbWrapper(runnerWith('', async () => { throw new Error('exit 1') })).setFocusedText('emulator-5554', 'x')).toBe('failed')
  })

  it('answers unavailable with no way to write stdin', async () => {
    expect(await new AdbWrapper(runnerWith('')).setFocusedText('emulator-5554', 'x')).toBe('unavailable')
  })

  // A failed set used to say nothing about why (Android 16, four in one evening): the jar's exception is logged, and
  // never the text, which can be a password.
  it('logs the jar\'s error when a set fails, and never the text', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const runner = runnerWith('', async () => '{"error":"java.lang.IllegalStateException: no window"}\n')
      expect(await new AdbWrapper(runner).setFocusedText('emulator-5554', 'hunter2')).toBe('failed')
      const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n')
      expect(logged).toMatch(/field set failed: java\.lang\.IllegalStateException: no window/)
      expect(logged).not.toMatch(/hunter2/)
    } finally {
      warn.mockRestore()
    }
  })

  it('reads the keyboard window from dumpsys', async () => {
    const runner: AdbRunner = {
      exec: vi.fn(async () => '  Window #3 Window{a InputMethod}:\n    touchable region=SkRegion((0,1517,1080,2400))\n    isVisible=true\n'),
      execBinary: vi.fn(),
      listAvds: vi.fn(async () => []),
    }
    expect(await new AdbWrapper(runner).imeWindow('emulator-5554')).toEqual({ shown: true, rect: { x: 0, y: 1517, width: 1080, height: 883 } })
    expect(vi.mocked(runner.exec).mock.calls[0]).toEqual(['-s', 'emulator-5554', 'shell', 'dumpsys', 'window', 'InputMethod'])
  })
})

describe('parseImeWindow', () => {
  it('reads a hidden keyboard', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    expect(parseImeWindow('    isVisible=false\n')).toEqual({ shown: false })
  })

  it('reads a shown keyboard with no region as shown, rect unknown', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    expect(parseImeWindow('    isVisible=true\n')).toEqual({ shown: true })
  })

  it('names no rectangle for a region of two: the app is between the strips of a floating toolbar', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    // As Gboard's toolbar prints it on Android 15.
    const out = '    touchable region=SkRegion((21,961,169,1521)(0,2337,1080,2400))\n    isVisible=true\n'
    expect(parseImeWindow(out)).toEqual({ shown: true })
  })

  it('reads nothing it cannot recognise', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    expect(parseImeWindow('')).toBeNull()
  })

  // Lines as `dumpsys window InputMethod` printed them on API 34 (Pixel 9 emulator, 2026-11-11).
  it('reads the package the keyboard would type into', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    const home = '    isVisible=false\n  imeLayeringTarget in display# 0 Window{fa7e255 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}\n  imeInputTarget in display# 0 Window{fa7e255 u0 com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity}\n'
    expect(parseImeWindow(home)).toEqual({ shown: false, target: 'com.google.android.apps.nexuslauncher' })
    const layeringOnly = '    isVisible=false\n  imeLayeringTarget in display# 0 Window{136eb2b u0 com.android.settings/com.android.settings.Settings}\n'
    expect(parseImeWindow(layeringOnly)).toEqual({ shown: false, target: 'com.android.settings' })
  })

  it('names no package for a window that has none', async () => {
    const { parseImeWindow } = await import('../AdbWrapper')
    expect(parseImeWindow('    isVisible=false\n  imeInputTarget in display# 0 Window{e0230a5 u0 NotificationShade}\n')).toEqual({ shown: false })
  })
})

describe('parseHomePackage', () => {
  it('reads the launcher from resolve-activity --brief', async () => {
    const { parseHomePackage } = await import('../AdbWrapper')
    expect(parseHomePackage('priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true\ncom.google.android.apps.nexuslauncher/.NexusLauncherActivity\n'))
      .toBe('com.google.android.apps.nexuslauncher')
  })

  it('names none when the system would ask which home to use', async () => {
    const { parseHomePackage } = await import('../AdbWrapper')
    expect(parseHomePackage('priority=0 preferredOrder=0\nandroid/com.android.internal.app.ResolverActivity\n')).toBeNull()
    expect(parseHomePackage('No activity found\n')).toBeNull()
  })

  it('asks a device once, and again after a failed read', async () => {
    const { AdbWrapper } = await import('../AdbWrapper')
    const exec = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('x\ncom.sec.android.app.launcher/.activities.LauncherActivity\n')
    const adb = new AdbWrapper({ exec, execBinary: vi.fn(), listAvds: vi.fn(async () => []) } as AdbRunner)
    expect(await adb.homePackage('emulator-5554')).toBeNull()
    expect(await adb.homePackage('emulator-5554')).toBe('com.sec.android.app.launcher')
    expect(await adb.homePackage('emulator-5554')).toBe('com.sec.android.app.launcher')
    expect(exec).toHaveBeenCalledTimes(2)
  })

  // A serial is reused by whichever emulator comes up next, and that one may have another launcher. Each way the agent
  // learns a serial's new owner is tested alone, since any one of them clearing the cache would hide another that does not.
  const NEXUS = 'x\ncom.google.android.apps.nexuslauncher/.NexusLauncherActivity\n'
  const LAUNCHER3 = 'x\ncom.android.launcher3/.uioverlays.QuickstepLauncher\n'

  // A read that never answers would stay cached, and every keyboard read waits on it.
  it('bounds the read, and asks again after one that timed out', async () => {
    const { AdbWrapper } = await import('../AdbWrapper')
    const execBounded = vi.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValue(NEXUS)
    const exec = vi.fn()
    const adb = new AdbWrapper({ exec, execBounded, execBinary: vi.fn(), listAvds: vi.fn(async () => []) } as AdbRunner)
    expect(await adb.homePackage('emulator-5554')).toBeNull()
    expect(await adb.homePackage('emulator-5554')).toBe('com.google.android.apps.nexuslauncher')
    expect(execBounded.mock.calls[0]![0]).toBeGreaterThan(0)
    expect(exec).not.toHaveBeenCalled()
  })

  it('asks again once tapflow boots another emulator on the serial', async () => {
    const { AdbWrapper } = await import('../AdbWrapper')
    const exec = vi.fn().mockResolvedValueOnce(NEXUS).mockResolvedValueOnce(LAUNCHER3)
    const adb = new AdbWrapper({ exec, execBinary: vi.fn(), listAvds: vi.fn(async () => []) } as AdbRunner)
    adb.setSerial('avd:Pixel_9', 'emulator-5554')
    expect(await adb.homePackage('emulator-5554')).toBe('com.google.android.apps.nexuslauncher')
    adb.setSerial('avd:Other', 'emulator-5554')
    expect(await adb.homePackage('emulator-5554')).toBe('com.android.launcher3')
  })

  it('asks again once the serial is let go', async () => {
    const { AdbWrapper } = await import('../AdbWrapper')
    const exec = vi.fn().mockResolvedValueOnce(NEXUS).mockResolvedValueOnce(LAUNCHER3)
    const adb = new AdbWrapper({ exec, execBinary: vi.fn(), listAvds: vi.fn(async () => []) } as AdbRunner)
    adb.setSerial('avd:Pixel_9', 'emulator-5554')
    expect(await adb.homePackage('emulator-5554')).toBe('com.google.android.apps.nexuslauncher')
    adb.clearSerial('avd:Pixel_9')
    expect(await adb.homePackage('emulator-5554')).toBe('com.android.launcher3')
  })

  it('asks again once the device list finds another emulator on the serial', async () => {
    const { AdbWrapper } = await import('../AdbWrapper')
    let avd = 'Pixel_9'
    const exec = vi.fn(async (...args: string[]) => {
      if (args[0] === 'devices') return 'List of devices attached\nemulator-5554\tdevice\n'
      if (args.includes('emu')) return `${avd}\nOK\n`
      return avd === 'Pixel_9' ? NEXUS : LAUNCHER3
    })
    const adb = new AdbWrapper({ exec, execBinary: vi.fn(), listAvds: vi.fn(async () => ['Pixel_9', 'Other']) } as AdbRunner)
    await adb.listDevices()
    expect(await adb.homePackage('emulator-5554')).toBe('com.google.android.apps.nexuslauncher')
    avd = 'Other'
    await adb.listDevices()
    expect(await adb.homePackage('emulator-5554')).toBe('com.android.launcher3')
  })
})
