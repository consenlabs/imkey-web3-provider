import { Buffer } from 'buffer'
import secp256k1 from 'secp256k1'
import type Transport from '../hw-transport/Transport'
import { compareSemver, selectApplet, sendApdu } from '../core/ImKeyDeviceManager'
import { ImKeyError, IMKEY_ERROR_CODES as Code } from '../core/ImKeyError'
import { DEFAULT_TRON_PATH, TRON_AID, TronApdu } from './TronApdu'
import { parseTronTx, TokenMap, TronPreview, TronTransaction } from './tronTxParser'
import {
  hashTronMessage,
  hashTronTransaction,
  hexToBase58,
  tronAddressFromPubkey,
  TronMessageOptions,
} from './tronUtils'

export type { TronMessageOptions } from './tronUtils'

export interface TronOptions {
  path?: string
  minAppletVersion?: string
  skipVersionCheck?: boolean
  tokens?: TokenMap
  /** Pin the session to the account returned at connect time. */
  expectedAddress?: string
}

const apdu = new TronApdu()

function normalizeSignature(response: Buffer, hash: Buffer, publicKey: string): string {
  // The device may append additional bytes, e.g. an SE signature, before SW.
  if (response.length < 1 + 64 + 2 || response[0] !== 0x41) {
    throw new ImKeyError(Code.COMMUNICATION_ERROR, 'Invalid TRON signing response')
  }

  let compact: Buffer
  try {
    compact = Buffer.from(secp256k1.signatureNormalize(Buffer.from(response.slice(1, 65))))
  } catch {
    throw new ImKeyError(Code.COMMUNICATION_ERROR, 'Invalid compact signature')
  }
  for (let i = 0; i < 4; i++) {
    try {
      const key = secp256k1.ecdsaRecover(compact, i, hash, false)
      if (Buffer.from(key).toString('hex') === publicKey) {
        return compact.toString('hex') + (i + 27).toString(16)
      }
    } catch {
      // This recovery ID has no corresponding public key.
    }
  }
  throw new ImKeyError(Code.ADDRESS_MISMATCH, 'Signature does not match the device public key')
}

/** One chain operation per ImKeyDeviceManager.withTransport callback. */
export class Tron {
  private readonly path: string

  constructor(
    private readonly transport: Transport,
    private readonly options: TronOptions = {},
  ) {
    this.path = options.path ?? DEFAULT_TRON_PATH
  }

  async getAddress(path = this.path) {
    const request = apdu.getXPub(path)
    const appletVersion = await selectApplet(this.transport, TRON_AID)
    const minimum = this.options.minAppletVersion ?? '1.0.51'
    if (
      !this.options.skipVersionCheck &&
      (!appletVersion || compareSemver(appletVersion, minimum) < 0)
    ) {
      throw new ImKeyError(
        Code.APPLET_UPGRADE_REQUIRED,
        'TRON applet ' + minimum + ' or newer required',
      )
    }
    const response = await sendApdu(this.transport, request)
    const key = response.slice(0, 65)
    if (response.length < 65 + 2 || key[0] !== 4 || !secp256k1.publicKeyVerify(key)) {
      throw new ImKeyError(Code.COMMUNICATION_ERROR, 'Invalid TRON public key response')
    }
    const address = tronAddressFromPubkey(key)
    const expected = this.options.expectedAddress
    if (expected && (expected.startsWith('T') ? expected : hexToBase58(expected)) !== address) {
      throw new ImKeyError(Code.ADDRESS_MISMATCH, 'The device account changed')
    }
    return { address, publicKey: key.toString('hex'), appletVersion }
  }

  async verifyAddressOnDevice(path = this.path): Promise<string> {
    const { address } = await this.getAddress(path)
    await sendApdu(this.transport, apdu.registerAddress(address))
    return address
  }

  async signTransaction<T extends TronTransaction>(
    tx: T,
    preview?: TronPreview,
    path = this.path,
  ): Promise<T & { signature: string[] }> {
    const hash = hashTronTransaction(tx)
    const details = preview ?? parseTronTx(tx, this.options.tokens)
    return { ...tx, signature: [await this.sign(hash, path, details)] }
  }

  async signMessage(
    message: string | Uint8Array,
    options?: TronMessageOptions,
    path = this.path,
  ): Promise<string> {
    return '0x' + (await this.sign(hashTronMessage(message, options), path))
  }

  private async sign(hash: Buffer, path: string, preview?: TronPreview): Promise<string> {
    const packets = apdu.sign(apdu.signPayload(hash, path, preview))
    const { publicKey } = await this.getAddress(path)
    let response: Buffer
    for (const packet of packets) response = await sendApdu(this.transport, packet)
    return normalizeSignature(response, hash, publicKey)
  }
}
