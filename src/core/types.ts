import type Transport from '../hw-transport/Transport'
import type { ImKeyError } from './ImKeyError'

export type TransportFactory = () => Transport | Promise<Transport>

export interface ImKeyDeviceManagerOptions {
  transportFactory?: TransportFactory
}

export interface ImKeyDeviceEvent {
  type: 'connected' | 'disconnected' | 'unresponsive' | 'responsive' | 'error'
  error?: ImKeyError
}

export interface ImKeyChainAdapter {
  readonly name: string
  connect?(): Promise<unknown>
  disconnect(): Promise<void>
}
