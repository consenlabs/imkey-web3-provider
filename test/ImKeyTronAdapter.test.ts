import { expect } from 'chai'
import secp256k1 from 'secp256k1'
import {
  AdapterState,
  ImKeyTronAdapter,
  IMKEY_ERROR_CODES,
  Transport,
  WalletReadyState,
  verifyTronMessage,
  recoverTronTransactionAddress,
} from '../src/tron'

class MockTronDevice extends Transport {
  key = Buffer.alloc(32, 1)
  instructions: number[] = []
  reject = false

  async exchange(apdu: Buffer) {
    const ins = apdu[1]
    this.instructions.push(ins)
    const ok = Buffer.from('9000', 'hex')
    switch (ins) {
      case 0xa4:
        return Buffer.concat([Buffer.from('1.0.51'), ok])
      case 0x82:
        return Buffer.concat([secp256k1.publicKeyCreate(this.key, false), Buffer.alloc(32), ok])
      case 0x83:
        return ok
      case 0x81: {
        if (this.reject) return Buffer.from('6940', 'hex')
        const { signature } = secp256k1.ecdsaSign(apdu.slice(9, 41), this.key)
        return Buffer.concat([Buffer.from([65]), signature, Buffer.from([0]), ok])
      }
      default:
        throw new Error('unexpected APDU')
    }
  }
}

describe('ImKeyTronAdapter', () => {
  const address = 'TCNkawTmcQgYSU8nP8cHswT1QPjharxJr7'
  let device: MockTronDevice
  let adapter: ImKeyTronAdapter

  beforeEach(() => {
    device = new MockTronDevice()
    adapter = new ImKeyTronAdapter({ transportFactory: () => device })
  })
  afterEach(async () => {
    await adapter.deviceManager.disconnect()
  })

  it('coalesces connect, publishes the account and clears it once on unplug', async () => {
    const events: string[] = []
    adapter
      .on('connect', value => events.push(value))
      .on('accountsChanged', (next, prev) => events.push(prev + '->' + next))
      .on('disconnect', () => events.push('disconnect'))
    const pending = adapter.connect()
    expect(adapter.connecting).to.equal(true)
    expect(adapter.connect()).to.equal(pending)
    await pending
    await adapter.connect()
    expect(adapter.readyState).to.equal(WalletReadyState.Found)
    expect(adapter.state).to.equal(AdapterState.Connected)
    expect(adapter.connecting).to.equal(false)
    expect(adapter.address).to.equal(address)
    expect(adapter.publicKey).to.match(/^04[0-9a-f]{128}$/)
    expect(adapter.appletVersion).to.equal('1.0.51')
    expect(device.instructions).to.deep.equal([0xa4, 0x82])
    expect(await adapter.verifyAddressOnDevice()).to.equal(address)
    expect(device.instructions.slice(-3)).to.deep.equal([0xa4, 0x82, 0x83])
    device.emit('disconnect')
    expect(adapter.connected).to.equal(false)
    expect(adapter.address).to.equal(null)
    expect(adapter.publicKey).to.equal(null)
    expect(adapter.appletVersion).to.equal(null)
    await adapter.disconnect()
    expect(events).to.deep.equal([address, '->' + address, address + '->', 'disconnect'])
  })

  it('detects readiness without prompting and handles disconnect during connect', async () => {
    let opens = 0
    const wallet = new ImKeyTronAdapter({
      transportFactory: () => {
        opens++
        return device
      },
    })
    const events: WalletReadyState[] = []
    wallet.on('readyStateChanged', state => events.push(state))
    await Promise.resolve()
    expect(events).to.deep.equal([WalletReadyState.Found])
    expect(opens).to.equal(0)
    await Promise.all([wallet.connect(), wallet.disconnect()])
    expect(wallet.state).to.equal(AdapterState.Disconnect)
    await wallet.deviceManager.disconnect()
  })

  it('signs via the selected key and recovers the connected address', async () => {
    await adapter.connect()
    const message = '支付'
    const signature = await adapter.signMessage(message)
    expect(verifyTronMessage(message, signature, address)).to.equal(true)
    const tx = { raw_data_hex: '0a020831' }
    const signed = await adapter.signTransaction(tx, { payment: '1 TRX', receiver: address })
    expect(recoverTronTransactionAddress(signed)).to.equal(address)
    expect(tx).not.to.have.property('signature')
  })

  it('emits errors for disconnected, rejected and mismatched accounts without signing on a new device', async () => {
    const errors: string[] = []
    adapter.on('error', error => errors.push(error.code))
    const fail = (promise: Promise<unknown>) =>
      promise.then(
        () => expect.fail('should reject'),
        e => e.code,
      )
    expect(await fail(adapter.signMessage('hello'))).to.equal(IMKEY_ERROR_CODES.DEVICE_NOT_FOUND)
    expect(device.instructions).to.be.empty
    await adapter.connect()
    device.reject = true
    expect(await fail(adapter.signMessage('hello'))).to.equal(IMKEY_ERROR_CODES.USER_REJECTED)
    device.key = Buffer.alloc(32, 2)
    expect(await fail(adapter.signMessage('hello'))).to.equal(IMKEY_ERROR_CODES.ADDRESS_MISMATCH)
    expect(device.instructions.filter(ins => ins === 0x81)).to.have.length(1)
    expect(errors).to.deep.equal(['DEVICE_NOT_FOUND', 'USER_REJECTED', 'ADDRESS_MISMATCH'])
    await adapter.disconnect()
    expect(adapter.connected).to.equal(false)
  })
})
