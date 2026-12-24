import { expect } from 'chai'
import Provider, {
  createImKeyConnector,
  ImKeyProvider,
  ImKeyDeviceEvent,
  ImKeyDeviceManager,
  ImKeyError,
  Transport,
} from '../src'
import { ImKeyDeviceManager as TronManager } from '../src/tron'

const publicKey =
  '04daac763b1b3492720e404c53d323baf29391996f7dd5fa27ef0d12f7d50d694700684a32ad97ff4c09bf9cf0b9d0ac7f0091d9c6cb8be9bb6a1106da557285d8'

describe('ImKeyConnector', () => {
  it('serializes both chains on one transport, forwards status and releases exactly once', async () => {
    let opens = 0
    let closes = 0
    const commands: string[] = []
    const transport = new Transport()
    transport.close = async () => {
      closes++
    }
    transport.exchange = async apdu => {
      commands.push(apdu.toString('hex'))
      await new Promise(resolve => setTimeout(resolve, 2))
      if (apdu[1] === 0xa4) {
        if (apdu[4] === 8) return Buffer.from('312e302e35319000', 'hex')
        transport.emit('unresponsive')
        transport.emit('responsive')
        return Buffer.from('9000', 'hex')
      }
      return Buffer.from(publicKey + '00'.repeat(32) + '9000', 'hex')
    }
    const connector = createImKeyConnector({
      eth: { chainId: 56 },
      transportFactory: async () => {
        opens++
        return transport
      },
    })
    expect(Provider).to.equal(ImKeyProvider)
    expect(connector.eth).to.be.instanceOf(Provider)
    expect(connector.getAdapter('eth')).to.equal(connector.eth)
    expect(connector.getAdapter('tron')).to.equal(connector.tron)
    expect(await connector.eth.request({ method: 'eth_getChainId' })).to.equal(56)
    expect(opens).to.equal(0)

    const events: string[] = []
    const listener = (event: ImKeyDeviceEvent) => events.push(event.type)
    connector.on('deviceStatus', listener)
    const legacy: string[] = []
    connector.eth.on('deviceStatus', status => legacy.push(status))
    const [accounts] = await Promise.all([
      connector.eth.request({ method: 'eth_requestAccounts' }),
      connector.tron.connect(),
    ])
    expect(accounts[0].toLowerCase()).to.equal('0x547b45770ee4401494c9157e8263e7a133cbd88d')
    expect(connector.tron.address).to.equal('THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq')
    expect(commands).to.deep.equal([
      '00a4040005695f65746800',
      '80530000106d2f3434272f3630272f30272f302f3000',
      '00a4040008695f6b315f74727800',
      '8082000015000001116d2f3434272f313935272f30272f302f3000',
    ])
    expect(opens).to.equal(1)
    expect(closes).to.equal(0)
    expect(events).to.deep.equal(['connected', 'unresponsive', 'responsive'])
    connector.off('deviceStatus', listener)
    transport.emit('responsive')
    connector.on('deviceStatus', listener)
    await connector.disconnect()
    await connector.disconnect()
    expect(events).to.deep.equal(['connected', 'unresponsive', 'responsive', 'disconnected'])
    expect(connector.tron.connected).to.equal(false)
    expect(closes).to.equal(1)
    // The EIP-1193 provider retains its existing asynchronous event-emitter-es6 contract.
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(legacy).to.deep.equal(['ImKeyUnresponsive', 'ImKeyResponsive'])
  })

  it('preserves enable, sendAsync and stop on the default ETH provider', async () => {
    const transport = new Transport()
    transport.exchange = async apdu =>
      Buffer.from(apdu[1] === 0xa4 ? '9000' : publicKey + '9000', 'hex')
    const manager = new ImKeyDeviceManager({ transportFactory: () => transport })
    const eth = new Provider({ deviceManager: manager })
    eth.callInnerProviderApi = async request => {
      expect(request.method).to.equal('eth_chainId')
      return '0x1'
    }
    const connected = new Promise(resolve => eth.once('connect', resolve))
    const disconnected = new Promise(resolve => eth.once('disconnect', resolve))
    const accounts = await eth.enable()
    expect(await connected).to.deep.equal({ chainId: 1 })
    const response = await new Promise((resolve, reject) =>
      eth.sendAsync(
        { id: 19, jsonrpc: '2.0', method: 'eth_accounts', params: [] },
        (error, value) => (error ? reject(error) : resolve(value)),
      ),
    )
    expect(response).to.deep.equal({ id: 19, jsonrpc: '2.0', result: accounts })
    await eth.stop()
    await disconnected
    expect(manager.transport).to.equal(null)
  })

  it('shares the default device manager and accepts an injected manager for custom chains', async () => {
    expect(ImKeyDeviceManager.getInstance()).to.equal(TronManager.getInstance())
    const deviceManager = new ImKeyDeviceManager({ transportFactory: () => new Transport() })
    const connector = createImKeyConnector({ deviceManager })
    let disconnected = false
    const adapter = connector.registerAdapter('btc', manager => ({
      name: 'btc',
      manager,
      async disconnect() {
        disconnected = true
      },
    }))
    expect(adapter.manager).to.equal(deviceManager)
    expect(connector.getAdapter('btc')).to.equal(adapter)
    expect(connector.getAdapter('unknown')).to.equal(undefined)
    expect(() => connector.registerAdapter('eth', () => adapter)).to.throw(ImKeyError)
    expect(() => connector.registerAdapter('btc', () => adapter)).to.throw(ImKeyError)
    await connector.disconnect()
    expect(disconnected).to.equal(true)
  })

  it('cleans up the USB session even if a custom adapter fails to close', async () => {
    const connector = createImKeyConnector({ transportFactory: () => new Transport() })
    await connector.deviceManager.withTransport(() => {})
    connector.registerAdapter('custom', () => ({
      name: 'custom',
      async disconnect() {
        throw new Error('custom failure')
      },
    }))
    const error = await connector.disconnect().catch(e => e)
    expect(error.message).to.equal('custom failure')
    expect(connector.deviceManager.transport).to.equal(null)
  })

  it('keeps localized EIP-1193 errors alongside structured device errors', async () => {
    const transport = new Transport()
    transport.send = async () => Buffer.from('6940', 'hex')
    const connector = createImKeyConnector({
      transportFactory: () => transport,
      eth: { language: 'zh' },
    })
    const events: ImKeyDeviceEvent[] = []
    connector.on('deviceStatus', e => events.push(e))
    const error = await connector.eth.request({ method: 'eth_accounts' }).catch(e => e)
    expect(error).to.deep.equal({ code: 4001, message: 'imKey 的操作已取消' })
    expect(events[1].error.code).to.equal('USER_REJECTED')
    await connector.disconnect()
  })
})
