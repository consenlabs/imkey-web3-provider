import { Buffer } from 'buffer'
import { utils } from 'ethers'
import { Transport, TRON_AID, tronAddressFromPubkey, type TronPreview } from '@imkey/web3-provider'

export interface MockOptions {
  scenario: 'normal' | 'legacy' | 'missing'
  confirm?: (screen: TronPreview) => Promise<boolean>
  log: (apdu: string, response: string) => void
}

type Applet = 'eth' | 'tron'
const ok = Buffer.from('9000', 'hex')
const cancel = Buffer.from('6940', 'hex')
const invalid = Buffer.from('6a80', 'hex')
const missing = Buffer.from('6a82', 'hex')

// Public test seeds only. Never use these simulated accounts for real funds.
function testKey(applet: Applet, path: string) {
  const root = utils.HDNode.fromSeed(utils.id('imKey Connect Studio / test only / ' + applet))
  return new utils.SigningKey(root.derivePath(path).privateKey)
}

// Ethereum uses a two-byte length for tag 1. All other lengths are one byte.
function decode(payload: Buffer, eth = false) {
  const fields = new Map<number, Buffer>()
  for (let i = 0; i < payload.length;) {
    const tag = payload[i++]
    const width = eth && tag === 1 ? 2 : 1
    if (fields.has(tag) || i + width > payload.length) return
    const length = payload.readUIntBE(i, width)
    i += width
    if (i + length > payload.length) return
    fields.set(tag, payload.slice(i, i + length))
    i += length
  }
  return fields
}

/** Implements only the APDU boundary. SDK Transport.send handles status words. */
export class MockImKeyTransport extends Transport {
  private applet?: Applet
  private account?: { path: string; key: utils.SigningKey }
  private packets?: { ins: number; chunks: Buffer[]; complete: boolean }

  constructor(private options: MockOptions) {
    super()
  }

  override async exchange(command: Buffer) {
    const apdu = Buffer.from(command)
    const response = await this.handle(apdu)
    this.options.log(apdu.toString('hex'), response.toString('hex'))
    return response
  }

  private async handle(apdu: Buffer) {
    const [cla, ins, p1, p2, length] = apdu
    if (apdu.length !== length + 6 || apdu[apdu.length - 1] !== 0) return Buffer.from('6700', 'hex')
    const data = apdu.slice(5, -1)
    if (cla === 0 && ins === 0xa4 && p1 === 4 && p2 === 0) {
      this.packets = undefined
      this.account = undefined
      this.applet = undefined
      if (data.toString('ascii') === 'i_eth') {
        this.applet = 'eth'
        return ok
      }
      if (data.toString('hex') !== TRON_AID.toLowerCase() || this.options.scenario === 'missing') {
        return missing
      }
      this.applet = 'tron'
      const version = this.options.scenario === 'legacy' ? '1.0.50' : '1.0.51'
      return Buffer.concat([Buffer.from(version), ok])
    }
    if (!this.applet || cla !== 0x80) return invalid
    const eth = this.applet === 'eth'
    if (ins === (eth ? 0x53 : 0x82)) {
      const path = (eth ? data : decode(data)?.get(1))?.toString('ascii')
      if (!path || !/^m\/44'\/\d+'\/\d+'\/[01]\/\d+$/.test(path)) return invalid
      const key = testKey(this.applet, path)
      this.account = { path, key }
      return Buffer.concat([Buffer.from(utils.arrayify(key.publicKey)), ok])
    }
    if (!this.account) return invalid
    if (!eth && ins === 0x83) {
      const address = data.slice(1, 1 + data[0]).toString('ascii')
      if (address !== tronAddressFromPubkey(this.account.key.publicKey)) return invalid
      return (await this.approve({ payment: 'Verify Address', receiver: address })) ? ok : cancel
    }

    // P1=80 continues a packet sequence, P2=80 marks the final chunk.
    // Tron signs immediately, Ethereum requires a separate command with the path.
    if (eth ? ins === 0x51 || ins === 0x54 : ins === 0x81) {
      if (p1 === 0) this.packets = { ins, chunks: [], complete: false }
      else if (p1 !== 0x80) return invalid
      if (!this.packets || this.packets.ins !== ins || this.packets.complete) return invalid
      if (p2 !== 0 && p2 !== 0x80) return invalid
      this.packets.chunks.push(data)
      this.packets.complete = p2 === 0x80
      if (eth || !this.packets.complete) return ok
    } else if (!eth || (ins !== 0x52 && ins !== 0x55) || this.packets?.ins !== ins - 1) {
      return invalid
    }

    const packets = this.packets
    this.packets = undefined
    if (!packets?.complete) return invalid
    const fields = decode(Buffer.concat(packets.chunks), eth)
    const payload = fields?.get(1)
    const path = eth ? data : fields?.get(2)
    if (!payload || path?.toString('ascii') !== this.account.path) return invalid
    if (!eth && payload.length !== 32) return invalid
    const screen = {
      payment: fields?.get(7)?.toString('ascii') ?? 'Authorize Signature',
      receiver: fields?.get(8)?.toString('ascii') ?? '',
      fee: fields?.get(9)?.toString('ascii'),
    }
    if (!(await this.approve(screen))) return cancel

    const digest = eth ? utils.keccak256(payload) : payload
    const { r, s } = this.account.key.signDigest(digest)
    return Buffer.concat([Buffer.from(utils.concat(['0x41', r, s])), ok])
  }

  private async approve(screen: TronPreview) {
    if (!this.options.confirm) return true
    this.emit('unresponsive')
    try {
      return await this.options.confirm(screen)
    } finally {
      this.emit('responsive')
    }
  }
}
