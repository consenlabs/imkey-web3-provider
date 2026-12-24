import { expect } from 'chai'
import { constants } from '../src/common/constants'
import {
  compareSemver,
  ImKeyDeviceManager,
  selectApplet,
  sendApdu,
} from '../src/core/ImKeyDeviceManager'
import { ImKeyError, IMKEY_ERROR_CODES as Code } from '../src/core/ImKeyError'
import type { ImKeyDeviceEvent } from '../src/core/types'
import Transport, { TransportStatusError } from '../src/hw-transport/Transport'
import TransportWebUSB from '../src/hw-transport-webusb/TransportWebUSB'

async function rejects(task: Promise<unknown>, code: Code) {
  const error = await task.then(
    () => null,
    e => e,
  )
  expect(error).to.be.instanceOf(ImKeyError)
  expect(error.code).to.equal(code)
}

describe('ImKeyDeviceManager', () => {
  it('maps APDU status words, retaining transport errors for legacy consumers', () => {
    const cases: [number, Code][] = [
      [0xf003, Code.DEVICE_NOT_FOUND],
      [0xf002, Code.USB_CHANNEL_OCCUPIED],
      [0xf001, Code.COMMUNICATION_ERROR],
      [0xf081, Code.PIN_NOT_VERIFIED],
      [0xf080, Code.IN_MENU_PAGE],
      [0xf000, Code.WALLET_NOT_CREATED],
      [0x6a82, Code.APPLET_NOT_INSTALLED],
      [0x6942, Code.APPLET_UPGRADE_REQUIRED],
      [0x6985, Code.APPLET_UPGRADE_REQUIRED],
      [0x6940, Code.USER_REJECTED],
      [0x6a80, Code.INVALID_PARAMS],
    ]
    for (const [status, code] of cases) {
      const cause = new TransportStatusError(status)
      expect(ImKeyError.from(cause)).to.include({ code, statusCode: cause.statusCode, cause })
      expect(ImKeyError.fromStatus(status).code).to.equal(code)
    }
  })

  it('compares applet versions numerically', () => {
    expect(compareSemver('1.0.51', '1.0.51')).to.equal(0)
    expect(compareSemver('1.0.9', '1.0.51')).to.equal(-1)
    expect(compareSemver('1.10.1', '1.2.99')).to.equal(1)
    expect(() => compareSemver('1.0.x', '1.0.51')).to.throw(ImKeyError)
  })

  it('retries SELECT on BUSY within a bound and never replays a signing command', async () => {
    const transport = new Transport()
    const commands: string[] = []
    transport.send = async apdu => {
      commands.push(apdu.toString('hex'))
      if (commands.length === 1) throw new TransportStatusError(0xf002)
      if (commands.length === 2) return Buffer.from('312e302e35319000', 'hex')
      return Buffer.from('f002', 'hex')
    }
    expect(await selectApplet(transport, constants.TRON_AID)).to.equal('1.0.51')
    expect(commands).to.deep.equal(['00a4040008695f6b315f74727800', '00a4040008695f6b315f74727800'])
    await rejects(selectApplet(transport, constants.ETH_AID), Code.USB_CHANNEL_OCCUPIED)
    expect(commands).to.have.length(5)
    await rejects(
      sendApdu(transport, Buffer.from('808100800000', 'hex')),
      Code.USB_CHANNEL_OCCUPIED,
    )
    expect(commands).to.have.length(6)
  })

  it('cancels stale WebUSB requests only after BUSY and accepts a versionless ETH response', async () => {
    const transport = new TransportWebUSB({ productId: 0x0891 }, 1)
    const commands: string[] = []
    transport.send = async apdu => {
      commands.push(apdu.toString('hex'))
      if (commands.length === 1) throw new TransportStatusError(0xf002)
      if (commands.length === 2) throw new TransportStatusError(0xf001)
      return Buffer.from('9000', 'hex')
    }
    expect(await selectApplet(transport, constants.ETH_AID)).to.equal('')
    expect(commands).to.deep.equal(['00a4040005695f65746800', '0000', '00a4040005695f65746800'])
  })

  it('shares a manager per factory and serializes whole operations, including close, across managers', async () => {
    const trace: string[] = []
    const transportFactory = () => {
      const transport = new Transport()
      transport.close = async () => {
        trace.push('close')
      }
      return transport
    }
    const first = ImKeyDeviceManager.getInstance({ transportFactory })
    const second = new ImKeyDeviceManager({ transportFactory: () => new Transport() })
    expect(first).to.equal(ImKeyDeviceManager.getInstance({ transportFactory }))
    expect(first).not.to.equal(ImKeyDeviceManager.getInstance())
    await Promise.all([
      first.withTransport(async () => {
        trace.push('select')
        await new Promise(resolve => setTimeout(resolve, 5))
        trace.push('sign')
      }),
      second.withTransport(() => trace.push('other')),
      first.disconnect(),
    ])
    expect(trace).to.deep.equal(['select', 'sign', 'other', 'close'])
    await second.disconnect()
  })

  it('recovers from errors, removes stale listeners and discards a result after unplug', async () => {
    const manager = new ImKeyDeviceManager({ transportFactory: () => new Transport() })
    const events: ImKeyDeviceEvent[] = []
    const listener = (event: ImKeyDeviceEvent) => events.push(event)
    manager.on('deviceStatus', listener)
    await rejects(
      manager.withTransport(() => {
        throw new TransportStatusError(0x6940)
      }),
      Code.USER_REJECTED,
    )
    expect(events[1].error?.code).to.equal(Code.USER_REJECTED)
    const first = manager.transport
    await rejects(
      manager.withTransport(t => {
        expect(t).to.equal(first)
        t.emit('unresponsive')
        t.emit('responsive')
        t.emit('disconnect')
        return 'stale'
      }),
      Code.COMMUNICATION_ERROR,
    )
    first.emit('unresponsive')
    expect(manager.transport).to.equal(null)
    expect(await manager.withTransport(t => t)).not.to.equal(first)
    manager.off('deviceStatus', listener)
    await manager.disconnect()
    expect(events.map(e => e.type)).to.deep.equal([
      'connected',
      'error',
      'unresponsive',
      'responsive',
      'disconnected',
      'error',
      'connected',
    ])
  })

  it('does not reopen the chooser for a queued operation after unplug', async () => {
    let opens = 0
    const manager = new ImKeyDeviceManager({
      transportFactory: () => {
        opens++
        return new Transport()
      },
    })
    await Promise.all([
      rejects(manager.withTransport(t => t.emit('disconnect')), Code.COMMUNICATION_ERROR),
      rejects(manager.withTransport(() => expect.fail('stale callback')), Code.DEVICE_NOT_FOUND),
    ])
    expect(opens).to.equal(1)
    await manager.withTransport(() => {})
    expect(opens).to.equal(2)
    await manager.disconnect()
  })

  describe('WebUSB lifecycle', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    const manager = ImKeyDeviceManager.getInstance()
    const mockNavigator = (value: unknown) =>
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value,
      })

    afterEach(async () => {
      try {
        await manager.disconnect()
      } finally {
        if (original) Object.defineProperty(globalThis, 'navigator', original)
        else Reflect.deleteProperty(globalThis, 'navigator')
      }
    })

    it('reports unsupported WebUSB and permits a later retry after user cancellation', async () => {
      mockNavigator({})
      let prompts = 0
      await rejects(
        manager.withTransport(() => {}),
        Code.WEBUSB_NOT_SUPPORTED,
      )
      mockNavigator({
        usb: {
          getDevices: async () => [],
          requestDevice: async () => {
            prompts++
            throw new Error('No device selected')
          },
        },
      })
      const attempt = () =>
        rejects(
          manager.withTransport(() => {}),
          Code.DEVICE_NOT_FOUND,
        )
      await Promise.all([attempt(), attempt()])
      expect(prompts).to.equal(1)
      await attempt()
      expect(prompts).to.equal(2)
      expect(manager.transport).to.equal(null)
    })

    it('requests permission once, releases failed claims and removes only the matching disconnect listener', async () => {
      let claims = 0
      let closes = 0
      let requests = 0
      const listeners = new Set<(event: { device: unknown }) => void>()
      const device = {
        vendorId: 0x096e,
        productId: 0x0891,
        configurations: [
          { interfaces: [{ alternates: [{ interfaceClass: 255 }], interfaceNumber: 1 }] },
        ],
        open: async () => {},
        claimInterface: async () => {
          if (++claims === 1) throw new Error('busy')
        },
        releaseInterface: async () => {},
        reset: async () => {},
        close: async () => {
          closes++
        },
      }
      mockNavigator({
        usb: {
          getDevices: async () => (requests ? [device] : []),
          requestDevice: async () => {
            requests++
            return device
          },
          addEventListener: (_, fn) => listeners.add(fn),
          removeEventListener: (_, fn) => listeners.delete(fn),
        },
      })
      await rejects(
        manager.withTransport(() => {}),
        Code.USB_CHANNEL_OCCUPIED,
      )
      expect(closes).to.equal(1)
      const [a, b] = await Promise.all([
        manager.withTransport(t => t),
        manager.withTransport(t => t),
      ])
      expect(a).to.equal(b)
      expect(requests).to.equal(1)
      expect(claims).to.equal(2)
      expect(listeners.size).to.equal(1)
      listeners.forEach(fn => fn({ device: {} }))
      expect(manager.transport).to.equal(a)
      listeners.forEach(fn => fn({ device }))
      expect(manager.transport).to.equal(null)
      expect(listeners.size).to.equal(0)
      await manager.withTransport(() => {})
      await manager.disconnect()
      expect(listeners.size).to.equal(0)
      expect(closes).to.equal(2)
    })
  })
})
