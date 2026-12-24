import { Buffer } from 'buffer'
import { Mutex } from 'async-mutex'
import type Transport from '../hw-transport/Transport'
import TransportWebUSB from '../hw-transport-webusb/TransportWebUSB'
import { IMKEY_ERROR_CODES, ImKeyError } from './ImKeyError'
import type { ImKeyDeviceEvent, ImKeyDeviceManagerOptions, TransportFactory } from './types'

export function compareSemver(current: string, minRequired: string): number {
  const parse = (version: string) => {
    if (
      !/^\d+\.\d+\.\d+$/.test(version) ||
      !version.split('.').every(n => Number.isSafeInteger(Number(n)))
    ) {
      throw new ImKeyError(IMKEY_ERROR_CODES.INVALID_PARAMS, 'Invalid applet version')
    }
    return version.split('.').map(Number)
  }
  const have = parse(current)
  const need = parse(minRequired)
  for (let i = 0; i < have.length; i++) {
    if (have[i] !== need[i]) return have[i] > need[i] ? 1 : -1
  }
  return 0
}

export function buildSelectApplet(aidHex: string): Buffer {
  if (!/^(?:[0-9a-f]{2}){1,249}$/i.test(aidHex)) {
    throw new ImKeyError(IMKEY_ERROR_CODES.INVALID_PARAMS, 'Invalid applet AID')
  }
  const aid = Buffer.from(aidHex, 'hex')
  return Buffer.concat([Buffer.from([0, 0xa4, 4, 0, aid.length]), aid, Buffer.from([0])])
}

/** Return the full response, including SW1/SW2. Also validate transports that return raw status words. */
export async function sendApdu(transport: Transport, apdu: Buffer): Promise<Buffer> {
  try {
    const response = await transport.send(apdu)
    if (response.length < 2) throw ImKeyError.fromStatus(0xf001)
    const status = response.readUInt16BE(response.length - 2)
    if (status !== 0x9000) throw ImKeyError.fromStatus(status)
    return response
  } catch (error) {
    throw ImKeyError.from(error)
  }
}

/** The original ETH applet may return only 9000 (no version). Never retry a signing command. */
export async function selectApplet(transport: Transport, aidHex: string): Promise<string> {
  const select = buildSelectApplet(aidHex)
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await sendApdu(transport, select)
      if (response.length > 65) throw ImKeyError.fromStatus(0xf001)
      const version = response.slice(0, -2).toString('latin1').replace(/\0+$/, '')
      if (/[^\x20-\x7e]/.test(version)) throw ImKeyError.fromStatus(0xf001)
      return version
    } catch (error) {
      if (
        !(error instanceof ImKeyError) ||
        error.code !== IMKEY_ERROR_CODES.USB_CHANNEL_OCCUPIED ||
        attempt >= 2
      )
        throw error
      // Only WebUSB transports know how to cancel a stale HID request.
      const usb = transport as Transport & { cancelPendingRequest?(): Promise<void> }
      await usb.cancelPendingRequest?.().catch(error => {
        throw ImKeyError.from(error)
      })
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
}

// Share the USB owner and mutex even when /tron and the root are bundled independently.
const registryKey = Symbol.for('@imkey/web3-provider/device/v1')
interface Registry {
  mutex: Mutex
  device?: ImKeyDeviceManager
  custom: WeakMap<TransportFactory, ImKeyDeviceManager>
}
const scope = globalThis as typeof globalThis & { [registryKey]?: Registry }
const registry: Registry =
  scope[registryKey] ||
  (scope[registryKey] = {
    mutex: new Mutex(),
    custom: new WeakMap(),
  })

type Listener = (event: ImKeyDeviceEvent) => void

export class ImKeyDeviceManager {
  private readonly factory?: TransportFactory
  private readonly listeners = new Set<Listener>()
  private current: Transport | null = null
  private openAttempt: { error?: ImKeyError } = {}

  static getInstance(options: ImKeyDeviceManagerOptions = {}): ImKeyDeviceManager {
    const factory = options.transportFactory
    if (!factory) return registry.device || new ImKeyDeviceManager()
    if (!registry.custom.has(factory)) registry.custom.set(factory, new ImKeyDeviceManager(options))
    return registry.custom.get(factory)
  }

  constructor(options: ImKeyDeviceManagerOptions = {}) {
    this.factory = options.transportFactory
    if (!this.factory) {
      if (registry.device) return registry.device
      registry.device = this
    }
  }

  get transport(): Transport | null {
    return this.current
  }

  isSupported(): boolean {
    return (
      !!this.factory ||
      (typeof navigator !== 'undefined' && typeof (navigator as any).usb?.getDevices === 'function')
    )
  }

  on(_event: 'deviceStatus', listener: Listener): this {
    this.listeners.add(listener)
    return this
  }

  off(_event: 'deviceStatus', listener: Listener): this {
    this.listeners.delete(listener)
    return this
  }

  private emit(event: ImKeyDeviceEvent) {
    // A UI callback must not interrupt packet exchange or hide an unplug from other chains.
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(event)
      } catch (error) {
        console.warn('imKey deviceStatus listener failed', error)
      }
    }
  }

  private unresponsive = () => this.emit({ type: 'unresponsive' })
  private responsive = () => this.emit({ type: 'responsive' })

  private unplug = () => {
    // Invalidate queued work before it can reopen a chooser or reach another wallet.
    this.openAttempt.error = ImKeyError.fromStatus(0xf003)
    this.openAttempt = {}
    this.detach()
  }

  private detach() {
    if (!this.current) return
    const transport = this.current
    this.current = null
    transport.off('unresponsive', this.unresponsive)
    transport.off('responsive', this.responsive)
    transport.off('disconnect', this.unplug)
    this.emit({ type: 'disconnected' })
  }

  private async open(): Promise<Transport> {
    if (this.current) return this.current
    if (!this.isSupported()) throw new ImKeyError(IMKEY_ERROR_CODES.WEBUSB_NOT_SUPPORTED)
    const transport = await (this.factory ? this.factory() : TransportWebUSB.create())
    if (!transport) throw ImKeyError.fromStatus(0xf003)
    this.current = transport
    transport.on('unresponsive', this.unresponsive)
    transport.on('responsive', this.responsive)
    transport.on('disconnect', this.unplug)
    this.emit({ type: 'connected' })
    return transport
  }

  /** Keep SELECT, key derivation and every signing packet in one critical section. */
  withTransport<T>(fn: (transport: Transport) => Promise<T> | T): Promise<T> {
    const attempt = this.openAttempt
    return registry.mutex.runExclusive(async () => {
      // A dismissed chooser rejects every request already queued for that permission.
      if (attempt.error) throw attempt.error
      let transport: Transport
      try {
        transport = await this.open()
        const result = await fn(transport)
        if (transport !== this.current) throw ImKeyError.fromStatus(0xf001)
        return result
      } catch (error) {
        const mapped = ImKeyError.from(error)
        if (!transport) {
          attempt.error = mapped
          this.openAttempt = {}
        }
        this.emit({ type: 'error', error: mapped })
        throw mapped
      }
    })
  }

  disconnect(): Promise<void> {
    return registry.mutex.runExclusive(async () => {
      if (!this.current) return
      try {
        await this.current.close()
      } catch (error) {
        const mapped = ImKeyError.from(error)
        this.emit({ type: 'error', error: mapped })
        throw mapped
      } finally {
        this.detach()
      }
    })
  }
}
