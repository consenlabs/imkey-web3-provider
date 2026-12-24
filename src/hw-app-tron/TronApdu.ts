import { Buffer } from 'buffer'
import { constants } from '../common/constants'
import { buildSelectApplet } from '../core/ImKeyDeviceManager'
import { ImKeyError, IMKEY_ERROR_CODES as Code } from '../core/ImKeyError'
import { base58ToHex } from './tronUtils'
import { sanitizePreview, TronPreview } from './tronTxParser'

export const TRON_AID = constants.TRON_AID
export const DEFAULT_TRON_PATH = "m/44'/195'/0'/0/0"
const LEN_TXBUF = 400

function pathBytes(path: string): Buffer {
  const match =
    typeof path === 'string' && /^m\/44'\/(\d{1,10})'\/(\d{1,10})'\/[01]\/(\d{1,10})$/.exec(path)
  if (!match || match.slice(1).some(index => Number(index) > 0x7fffffff)) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid BIP44 derivation path')
  }
  return Buffer.from(path, 'ascii')
}

function tlv(tag: number, value: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag, value.length]), value])
}

function command(ins: number, data: Buffer, p1 = 0, p2 = 0): Buffer {
  return Buffer.concat([Buffer.from([0x80, ins, p1, p2, data.length]), data, Buffer.from([0])])
}

export class TronApdu {
  selectApplet(): Buffer {
    return buildSelectApplet(TRON_AID)
  }

  getXPub(path = DEFAULT_TRON_PATH): Buffer {
    return command(0x82, Buffer.concat([Buffer.alloc(2), tlv(1, pathBytes(path))]))
  }

  signPayload(hash: Buffer, path = DEFAULT_TRON_PATH, preview?: TronPreview): Buffer {
    if (hash.length !== 32) {
      throw new ImKeyError(Code.INVALID_PARAMS, 'Expected a 32-byte digest')
    }
    // The WebUSB mode uses an empty binding signature (tag 0, length 0).
    const parts = [Buffer.alloc(2), tlv(1, hash), tlv(2, pathBytes(path))]
    if (preview) {
      const { payment, receiver, fee } = sanitizePreview(preview)
      parts.push(tlv(7, Buffer.from(payment, 'ascii')), tlv(8, Buffer.from(receiver, 'ascii')))
      if (fee) parts.push(tlv(9, Buffer.from(fee, 'ascii')))
    }
    return Buffer.concat(parts)
  }

  /** Split the complete payload, including its binding TLV, into short APDUs. */
  sign(payload: Buffer): Buffer[] {
    if (!payload.length || payload.length > LEN_TXBUF) {
      throw new ImKeyError(Code.INVALID_PARAMS, 'Expected a 1–400 byte signing payload')
    }
    const packets: Buffer[] = []
    for (let offset = 0; offset < payload.length; offset += constants.LC_MAX) {
      const end = offset + constants.LC_MAX
      packets.push(
        command(
          0x81,
          payload.slice(offset, end),
          offset === 0 ? 0 : 0x80,
          end >= payload.length ? 0x80 : 0,
        ),
      )
    }
    return packets
  }

  registerAddress(address: string): Buffer {
    base58ToHex(address)
    return command(
      0x83,
      Buffer.concat([
        Buffer.from([address.length]),
        Buffer.from(address, 'ascii'),
        Buffer.from([3]),
        Buffer.from('TRX'),
      ]),
    )
  }
}
