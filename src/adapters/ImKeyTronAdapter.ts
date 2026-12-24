import EventEmitter from 'eventemitter3'
import { ImKeyDeviceManager } from '../core/ImKeyDeviceManager'
import { IMKEY_ERROR_CODES, ImKeyError } from '../core/ImKeyError'
import type { ImKeyChainAdapter, ImKeyDeviceEvent, ImKeyDeviceManagerOptions } from '../core/types'
import { Tron, TronMessageOptions, TronOptions } from '../hw-app-tron/Tron'
import type { TronPreview, TronTransaction } from '../hw-app-tron/tronTxParser'

export interface ImKeyTronAdapterOptions extends TronOptions, ImKeyDeviceManagerOptions {
  deviceManager?: ImKeyDeviceManager
}

// Keep the Tron wallet-adapter event contract without importing TronWeb at runtime.
export enum WalletReadyState {
  Loading = 'Loading',
  Found = 'Found',
  NotFound = 'NotFound',
}

export enum AdapterState {
  Loading = 'Loading',
  NotFound = 'NotFound',
  Disconnect = 'Disconnected',
  Connected = 'Connected',
}

export interface ImKeyTronEvents {
  connect(address: string): void
  disconnect(): void
  accountsChanged(address: string, previous: string): void
  readyStateChanged(state: WalletReadyState): void
  stateChanged(state: AdapterState): void
  chainChanged(chainData: { chainId: string }): void
  error(error: ImKeyError): void
}

export class ImKeyTronAdapter extends EventEmitter<ImKeyTronEvents> implements ImKeyChainAdapter {
  readonly name = 'imKey' as 'imKey' & { __brand__: 'AdapterName' }
  readonly url = 'https://imkey.im'
  readonly icon =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="#1469ff"/><path fill="white" d="M10 10h5v5h-5zm0 9h5v19h-5zm10-9h5v11l9-11h6L29 23l12 15h-7l-9-12v12h-5z"/></svg>',
    )
  readonly deviceManager: ImKeyDeviceManager
  private readonly options: TronOptions
  private account: { address: string; publicKey: string; appletVersion: string } | null = null
  private readiness = WalletReadyState.Loading
  private pending: Promise<void> | null = null

  constructor({ deviceManager, transportFactory, ...options }: ImKeyTronAdapterOptions = {}) {
    super()
    this.deviceManager = deviceManager ?? ImKeyDeviceManager.getInstance({ transportFactory })
    this.options = options
    // Detection never requests permission. Let consumers subscribe before the first event.
    Promise.resolve().then(() => this.detect())
  }

  get address(): string | null {
    return this.account?.address ?? null
  }
  get publicKey(): string | null {
    return this.account?.publicKey ?? null
  }
  get appletVersion(): string | null {
    return this.account?.appletVersion ?? null
  }
  get readyState() {
    return this.readiness
  }
  get connected() {
    return this.account !== null
  }
  get connecting() {
    return !!this.pending && !this.connected
  }
  get state(): AdapterState {
    if (this.connected) return AdapterState.Connected
    if (this.readyState === WalletReadyState.Loading) return AdapterState.Loading
    return this.readyState === WalletReadyState.Found
      ? AdapterState.Disconnect
      : AdapterState.NotFound
  }

  private detect() {
    const next = this.deviceManager.isSupported()
      ? WalletReadyState.Found
      : WalletReadyState.NotFound
    if (next !== this.readiness) {
      this.readiness = next
      this.emit('readyStateChanged', next)
      this.emit('stateChanged', this.state)
    }
  }

  private fail(error: unknown): never {
    const mapped = ImKeyError.from(error)
    this.emit('error', mapped)
    throw mapped
  }

  connect(_options?: Record<string, unknown>): Promise<void> {
    if (this.pending) return this.pending
    if (this.connected) return Promise.resolve()
    this.pending = this.deviceManager
      .withTransport(async transport => {
        const account = await new Tron(transport, this.options).getAddress()
        if (this.deviceManager.transport !== transport) throw ImKeyError.fromStatus(0xf001)
        this.deviceManager.on('deviceStatus', this.handleStatus)
        this.account = account
        this.emit('stateChanged', this.state)
        this.emit('connect', account.address)
        this.emit('accountsChanged', account.address, '')
      })
      .catch(error => this.fail(error))
      .finally(() => {
        this.pending = null
      })
    this.detect()
    return this.pending
  }

  private handleStatus = (event: ImKeyDeviceEvent) => {
    if (event.type === 'disconnected') this.clearAccount()
  }

  private clearAccount() {
    if (!this.account) return
    const previous = this.account.address
    this.deviceManager.off('deviceStatus', this.handleStatus)
    this.account = null
    this.emit('accountsChanged', '', previous)
    this.emit('stateChanged', this.state)
    this.emit('disconnect')
  }

  /** Only end this chain's session. The connector owns the shared USB connection. */
  async disconnect(): Promise<void> {
    if (this.pending) await this.pending.catch(() => undefined)
    this.clearAccount()
  }

  private async run<T>(operation: (tron: Tron) => Promise<T>): Promise<T> {
    const account = this.account
    if (!account)
      return this.fail(new ImKeyError(IMKEY_ERROR_CODES.DEVICE_NOT_FOUND, 'Connect imKey first'))
    try {
      return await this.deviceManager.withTransport(transport => {
        if (this.account !== account) throw ImKeyError.fromStatus(0xf003)
        return operation(new Tron(transport, { ...this.options, expectedAddress: account.address }))
      })
    } catch (error) {
      return this.fail(error)
    }
  }

  signTransaction<T extends TronTransaction>(tx: T, preview?: TronPreview) {
    return this.run(tron => tron.signTransaction(tx, preview))
  }

  signMessage(message: string | Uint8Array, options?: TronMessageOptions) {
    return this.run(tron => tron.signMessage(message, options))
  }

  verifyAddressOnDevice() {
    return this.run(tron => tron.verifyAddressOnDevice())
  }

  // Optional wallet-adapter operations. This SDK accepts pre-hashed TIP-712 via signMessage.
  async signTypedData(_typedData: unknown): Promise<never> {
    return this.fail(
      new ImKeyError(
        IMKEY_ERROR_CODES.INVALID_PARAMS,
        'Use signMessage with the 64-byte TIP-712 hashes and version 3',
      ),
    )
  }

  async switchChain(_chainId: string): Promise<never> {
    return this.fail(
      new ImKeyError(IMKEY_ERROR_CODES.INVALID_PARAMS, 'Configure the network in TronWeb'),
    )
  }

  async multiSign(_tx: TronTransaction, _options?: { permissionId?: number }): Promise<never> {
    return this.fail(
      new ImKeyError(
        IMKEY_ERROR_CODES.INVALID_PARAMS,
        'Multi-signature transactions are unsupported',
      ),
    )
  }
}
