import ImKeyProvider, { IProviderOptions } from '../ImKeyProvider'
import { ImKeyTronAdapter } from '../adapters/ImKeyTronAdapter'
import { ImKeyDeviceManager } from '../core/ImKeyDeviceManager'
import { ImKeyError, IMKEY_ERROR_CODES } from '../core/ImKeyError'
import type { ImKeyDeviceManagerOptions, ImKeyChainAdapter, ImKeyDeviceEvent } from '../core/types'
import type { TronOptions } from '../hw-app-tron/Tron'

export interface ImKeyConnectorOptions extends ImKeyDeviceManagerOptions {
  deviceManager?: ImKeyDeviceManager
  eth?: Omit<IProviderOptions, 'deviceManager'>
  tron?: TronOptions
}

type DeviceListener = (event: ImKeyDeviceEvent) => void

export class ImKeyConnector {
  readonly deviceManager: ImKeyDeviceManager
  readonly eth: ImKeyProvider
  readonly tron: ImKeyTronAdapter
  private readonly adapters = new Map<string, ImKeyChainAdapter>()

  constructor(options: ImKeyConnectorOptions = {}) {
    const deviceManager = options.deviceManager ?? ImKeyDeviceManager.getInstance(options)
    this.deviceManager = deviceManager
    this.eth = new ImKeyProvider({ ...options.eth, deviceManager })
    this.tron = new ImKeyTronAdapter({ ...options.tron, deviceManager })
    this.adapters.set('tron', this.tron)
  }

  on(event: 'deviceStatus', listener: DeviceListener): this {
    this.deviceManager.on(event, listener)
    return this
  }

  off(event: 'deviceStatus', listener: DeviceListener): this {
    this.deviceManager.off(event, listener)
    return this
  }

  registerAdapter<T extends ImKeyChainAdapter>(
    chainKey: string,
    factory: (manager: ImKeyDeviceManager) => T,
  ): T {
    if (!chainKey?.trim() || this.getAdapter(chainKey)) {
      throw new ImKeyError(IMKEY_ERROR_CODES.INVALID_PARAMS, 'Invalid or duplicate chain key')
    }
    const adapter = factory(this.deviceManager)
    this.adapters.set(chainKey, adapter)
    return adapter
  }

  getAdapter(chainKey: 'eth'): ImKeyProvider
  getAdapter(chainKey: 'tron'): ImKeyTronAdapter
  getAdapter<T extends ImKeyChainAdapter = ImKeyChainAdapter>(chainKey: string): T | undefined
  getAdapter(chainKey: string): ImKeyProvider | ImKeyChainAdapter | undefined {
    return chainKey === 'eth' ? this.eth : this.adapters.get(chainKey)
  }

  async disconnect(): Promise<void> {
    // Always release the interface even if a third-party adapter fails to clean up.
    const results = await Promise.allSettled(
      Array.from(this.adapters.values(), async adapter => adapter.disconnect()),
    )
    await this.deviceManager.disconnect()
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
}

export function createImKeyConnector(options?: ImKeyConnectorOptions): ImKeyConnector {
  return new ImKeyConnector(options)
}
