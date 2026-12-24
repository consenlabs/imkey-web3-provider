import { Buffer } from 'buffer'
import { utils } from 'ethers'
import secp256k1 from 'secp256k1'
import { ImKeyError, IMKEY_ERROR_CODES as Code } from '../core/ImKeyError'
import type { TronTransaction } from './tronTxParser'

export interface TronMessageOptions {
  version?: 1 | 2 | 3
  header?: 'TRON' | 'ETH' | 'NONE'
  /** Set false to reproduce coin-tron's lengthless V2 format. */
  includeLength?: boolean
}

function decodeHex(value: string): Buffer {
  if (typeof value !== 'string' || !/^(?:0x)?(?:[0-9a-f]{2})+$/i.test(value)) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Expected non-empty, even-length hex')
  }
  return Buffer.from(value.replace(/^0x/i, ''), 'hex')
}

export function sha256(data: Uint8Array): Buffer {
  return Buffer.from(utils.sha256(data).slice(2), 'hex')
}

export function keccak256(data: Uint8Array): Buffer {
  return Buffer.from(utils.keccak256(data).slice(2), 'hex')
}

export function base58CheckEncode(data: Uint8Array): string {
  const checksum = sha256(sha256(data)).slice(0, 4)
  return utils.base58.encode(Buffer.concat([data, checksum]))
}

export function base58CheckDecode(value: string): Buffer {
  let data: Buffer
  try {
    data = Buffer.from(utils.base58.decode(value))
  } catch {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid Base58 characters')
  }
  const payload = data.slice(0, -4)
  if (data.length < 5 || base58CheckEncode(payload) !== value) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid Base58Check checksum')
  }
  return payload
}

function checkAddress(bytes: Buffer): Buffer {
  if (bytes.length !== 21 || bytes[0] !== 0x41) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Expected a 21-byte TRON address starting with 41')
  }
  return bytes
}

export function hexToBase58(address: string): string {
  return base58CheckEncode(checkAddress(decodeHex(address)))
}

export function base58ToHex(address: string): string {
  if (typeof address !== 'string' || address.length !== 34) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Expected a 34-character TRON address')
  }
  return checkAddress(base58CheckDecode(address)).toString('hex')
}

export function tronAddressFromPubkey(publicKey: string | Uint8Array): string {
  const key = typeof publicKey === 'string' ? decodeHex(publicKey) : publicKey
  if (key.length !== 65 || key[0] !== 4 || !secp256k1.publicKeyVerify(key)) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Expected an uncompressed secp256k1 public key')
  }
  return base58CheckEncode(Buffer.concat([Buffer.from([0x41]), keccak256(key.slice(1)).slice(-20)]))
}

export function hashTronTransaction(tx: TronTransaction): Buffer {
  const hash = sha256(decodeHex(tx?.raw_data_hex))
  if (tx.txID !== undefined && !hash.equals(decodeHex(tx.txID))) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'txID does not match raw_data_hex')
  }
  return hash
}

/**
 * TronWeb V2 signs strings as UTF-8, even when they look like hex. Pass a
 * Uint8Array for raw bytes. Legacy coin-tron modes decode 0x-prefixed hex.
 */
export function hashTronMessage(
  message: string | Uint8Array,
  { version = 2, header = 'TRON', includeLength = true }: TronMessageOptions = {},
): Buffer {
  if (
    ![1, 2, 3].includes(version) ||
    (header !== 'TRON' && !(version === 1 && (header === 'ETH' || header === 'NONE')))
  ) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid TRON message version or header')
  }
  if (typeof message !== 'string' && !(message instanceof Uint8Array)) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Expected a string or Uint8Array')
  }
  const decode = version !== 2 || includeLength === false
  const bytes =
    typeof message === 'string' && decode && /^0x/i.test(message)
      ? decodeHex(message)
      : Buffer.from(message)
  let prefix: string
  if (version === 3) {
    if (bytes.length !== 64) {
      throw new ImKeyError(
        Code.INVALID_PARAMS,
        'TIP-712 requires domainSeparator || hashStruct (64 bytes)',
      )
    }
    prefix = '\x19\x01'
  } else if (version === 1) {
    prefix = header === 'TRON' ? '\x19TRON Signed Message:\n32' : '\x19Ethereum Signed Message:\n32'
  } else {
    prefix = '\x19TRON Signed Message:\n' + (includeLength === false ? '' : bytes.length.toString())
  }
  return keccak256(Buffer.concat([Buffer.from(prefix, 'ascii'), bytes]))
}

function recoverAddress(hash: Buffer, signature: string): string {
  const bytes = decodeHex(signature)
  const v = bytes[64]
  const recovery = v >= 27 ? v - 27 : v
  if (bytes.length !== 65 || recovery > 3) {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid TRON signature length or recovery ID')
  }
  try {
    return tronAddressFromPubkey(secp256k1.ecdsaRecover(bytes.slice(0, 64), recovery, hash, false))
  } catch {
    throw new ImKeyError(Code.INVALID_PARAMS, 'Invalid TRON signature')
  }
}

export function recoverTronTransactionAddress(
  tx: TronTransaction,
  signature = tx.signature?.[0],
): string {
  return recoverAddress(hashTronTransaction(tx), signature)
}

export function recoverTronMessageAddress(
  message: string | Uint8Array,
  signature: string,
  options?: TronMessageOptions,
): string {
  return recoverAddress(hashTronMessage(message, options), signature)
}

export function verifyTronMessage(
  message: string | Uint8Array,
  signature: string,
  address: string,
  options?: TronMessageOptions,
): boolean {
  try {
    const expected = address.startsWith('T') ? address : hexToBase58(address)
    return recoverTronMessageAddress(message, signature, options) === expected
  } catch {
    return false
  }
}
