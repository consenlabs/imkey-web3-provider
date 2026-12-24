import { Buffer } from 'buffer'
import Transport, { TransportStatusError } from '../hw-transport/Transport'
import { Observer, DescriptorEvent, Subscription } from '../hw-transport/Transport'
import hidFraming from './hid-framing'
import { identifyUSBProductId } from './imKeyDevice'
import { DeviceModel } from './imKeyDevice'

import { DisconnectedDevice } from '../errors'
import {
  getImKeyDevices,
  getFirstImKeyDevice,
  requestImKeyDevice,
  isSupported,
} from './imKeyDevice'

const configurationValue = 1
const endpointNumberIn = 5
const endpointNumberOut = 4
/**
 * WebUSB Transport implementation
 * @example
 * import TransportWebUSB from "@imkeyhq/hw-transport-webusb";
 * ...
 * TransportWebUSB.create().then(transport => ...)
 */
export default class TransportWebUSB extends Transport {
  device: any
  deviceModel: DeviceModel
  channel = 0x3f
  packetSize = 64
  interfaceNumber: number

  constructor(device: any, interfaceNumber: number) {
    super()
    this.device = device
    this.interfaceNumber = interfaceNumber
    this.deviceModel = identifyUSBProductId(device.productId)
  }

  /**
   * Check if WebUSB transport is supported.
   */
  static isSupported = isSupported

  /**
   * List the WebUSB devices that was previously authorized by the user.
   */
  static list = getImKeyDevices

  /**
   * Actively listen to WebUSB devices and emit ONE device
   * that was either accepted before, if not it will trigger the native permission UI.
   *
   * Important: it must be called in the context of a UI click!
   */
  static listen = (observer: Observer<DescriptorEvent<any>>): Subscription => {
    let unsubscribed = false
    getFirstImKeyDevice().then(
      device => {
        if (!unsubscribed) {
          const deviceModel = identifyUSBProductId(device.productId)
          observer.next({ type: 'add', descriptor: device, deviceModel })
          observer.complete()
        }
      },
      () => observer.error(new TransportStatusError(0xf003)),
    )

    function unsubscribe() {
      unsubscribed = true
    }

    return { unsubscribe }
  }

  /**
   * Similar to create() except it will always display the device permission (even if some devices are already accepted).
   */
  static async request() {
    const device = await requestImKeyDevice()
    return TransportWebUSB.open(device)
  }

  /**
   * Similar to create() except it will never display the device permission (it returns a Promise<?Transport>, null if it fails to find a device).
   */
  static async openConnected() {
    const devices = await getImKeyDevices()
    if (devices.length === 0) return null
    return TransportWebUSB.open(devices[0])
  }

  static async open(device: any) {
    await device.open()
    try {
      if (device.configuration === null) await device.selectConfiguration(configurationValue)
      const iface = device.configurations[0].interfaces.find(({ alternates }) =>
        alternates.some(a => a.interfaceClass === 255),
      )
      if (!iface) throw new TransportStatusError(0xf002)
      try {
        await device.claimInterface(iface.interfaceNumber)
      } catch {
        throw new TransportStatusError(0xf002)
      }
      const transport = new TransportWebUSB(device, iface.interfaceNumber)
      // Keep a single native listener for the lifetime of the shared transport.
      ;(navigator as any).usb.addEventListener('disconnect', transport.onDisconnect)
      return transport
    } catch (error) {
      await device.close().catch(() => undefined)
      throw error
    }
  }

  private onDisconnect = (event: { device: unknown }) => {
    if (event.device === this.device) this._emitDisconnect(new DisconnectedDevice())
  }

  private removeDisconnectListener() {
    ;(navigator as any).usb.removeEventListener('disconnect', this.onDisconnect)
  }

  /** 0000 encodes a HID CANCEL frame. Idle devices report F001, busy ones F002. */
  async cancelPendingRequest(): Promise<void> {
    try {
      await this.send(Buffer.alloc(2))
    } catch (error) {
      if (
        !(error instanceof TransportStatusError) ||
        !['f001', 'f002'].includes(error.statusCode)
      ) {
        throw error
      }
    }
  }

  _disconnectEmitted = false
  _emitDisconnect = (e: Error) => {
    if (this._disconnectEmitted) return
    this._disconnectEmitted = true
    this.removeDisconnectListener()
    this.emit('disconnect', e)
  }

  /**
   * Release the transport device
   */
  async close(): Promise<void> {
    await this.exchangeBusyPromise
    this.removeDisconnectListener()
    try {
      await this.device.releaseInterface(this.interfaceNumber)
      await gracefullyResetDevice(this.device)
    } finally {
      await this.device.close()
    }
  }

  /**
   * Exchange with the device using APDU protocol.
   * @param apdu
   * @returns a promise of apdu response
   */
  exchange = async (apdu: Buffer): Promise<Buffer> => {
    const b = await this.exchangeAtomicImpl(async () => {
      const { channel, packetSize } = this
      const framing = hidFraming(channel, packetSize)

      // Write...
      const blocks = framing.makeBlocks(apdu)
      for (let i = 0; i < blocks.length; i++) {
        await this.device.transferOut(endpointNumberOut, blocks[i])
      }

      // Read...
      let result
      let acc
      while (!(result = framing.getReducedResult(acc))) {
        const r = await this.device.transferIn(endpointNumberIn, packetSize)
        const buffer = Buffer.from(r.data.buffer)
        acc = framing.reduceResponse(acc, buffer)
      }
      return result
    }).catch(async e => {
      if (e && e.message && e.message.includes('disconnected')) {
        this._emitDisconnect(e)
        // throw new DisconnectedDeviceDuringOperation(e.message)
        throw new TransportStatusError(0xf001)
      }

      throw e
    })
    return b as Buffer
  }
}
async function gracefullyResetDevice(device: any) {
  try {
    await device.reset()
  } catch (err) {
    console.warn(err)
  }
}
