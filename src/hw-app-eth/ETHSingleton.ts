import { ImKeyDeviceManager } from '../core/ImKeyDeviceManager'
import Eth, { Transaction } from './Eth'

/** A façade per session. Only the manager owns the transport and its lock. */
export class ETHSingleton {
  private static instances = new WeakMap<ImKeyDeviceManager, ETHSingleton>()

  private constructor(private readonly manager: ImKeyDeviceManager) {}

  static getInstance(manager = ImKeyDeviceManager.getInstance()): ETHSingleton {
    let instance = this.instances.get(manager)
    if (!instance) {
      instance = new ETHSingleton(manager)
      this.instances.set(manager, instance)
    }
    return instance
  }

  get transport() {
    return this.manager.transport
  }

  async init() {
    await this.manager.withTransport(async () => {})
  }

  close() {
    return this.manager.disconnect()
  }

  withEth<T>(fn: (eth: Eth) => Promise<T>): Promise<T> {
    return this.manager.withTransport(transport => fn(new Eth(transport)))
  }

  getAddress(path: string) {
    return this.withEth(eth => eth.getAddress(path))
  }

  signMessage(path: string, message: string, sender: string, isPersonalSign: boolean) {
    return this.withEth(eth => eth.signMessage(path, message, sender, isPersonalSign))
  }

  signTransaction(transaction: Transaction) {
    return this.withEth(eth => eth.signTransaction(transaction))
  }
}
