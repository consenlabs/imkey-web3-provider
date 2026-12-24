import { utils } from 'ethers'
import { IMKEY_ERROR_CODES, ImKeyError } from '../core/ImKeyError'
import { base58ToHex, hexToBase58 } from './tronUtils'

export interface TronTransaction {
  raw_data_hex: string
  raw_data?: {
    contract?: ReadonlyArray<{ type: string; parameter?: { value?: unknown } }>
  }
  signature?: string[]
  txID?: string
}

export interface TronPreview {
  payment: string
  receiver: string
  fee?: string
}

/** Contract addresses may be Base58Check or 41-prefixed hex. */
export type TokenMap = Record<string, { symbol: string; decimals: number }>

const tokens: TokenMap = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: { symbol: 'USDT', decimals: 6 },
  TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: { symbol: 'USDC', decimals: 6 },
  TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf: { symbol: 'USDT', decimals: 6 }, // Nile
}
const PAYMENT_LIMIT = 48

function invalid(message: string): never {
  throw new ImKeyError(IMKEY_ERROR_CODES.INVALID_PARAMS, message)
}

function ascii(text: string, limit: number): string {
  if (typeof text !== 'string') invalid('Invalid preview field')
  return text
    .replace(/[^\x20-\x7e]+/g, ' ')
    .trim()
    .slice(0, limit)
    .trimEnd()
}

export function sanitizePreview(preview: TronPreview): TronPreview {
  const payment = ascii(preview?.payment, PAYMENT_LIMIT)
  const receiver = ascii(preview?.receiver, 100)
  if (!payment || !receiver) invalid('Preview requires a payment and receiver')
  const fee = preview.fee === undefined ? '' : ascii(preview.fee, 30)
  return fee ? { payment, receiver, fee } : { payment, receiver }
}

function address(value: unknown): string {
  if (typeof value !== 'string') invalid('Missing Tron address')
  if (!value.startsWith('T')) return hexToBase58(value)
  base58ToHex(value) // Validate the checksum even for a visible TronWeb transaction.
  return value
}

function findToken(contract: string, custom: TokenMap) {
  const hex = base58ToHex(contract)
  const hexKey = Object.keys(custom).find(key => key.toLowerCase().replace(/^0x/, '') === hex)
  return custom[contract] ?? (hexKey ? custom[hexKey] : tokens[contract])
}

function formatAmount(amount: string, decimals: number): string {
  return utils.formatUnits(amount, decimals).replace(/\.0$/, '')
}

/**
 * Derive display fields from the gateway's TronWeb JSON. Callers must ensure it
 * describes the same transaction as raw_data_hex, the bytes actually signed.
 */
export function parseTronTx(tx: TronTransaction, custom: TokenMap = {}): TronPreview | null {
  const contracts = tx.raw_data?.contract
  if (!Array.isArray(contracts) || contracts.length !== 1) return null
  const contract = contracts[0]
  const parameter = contract?.parameter?.value
  if (!parameter || typeof parameter !== 'object') return null
  const value = parameter as Record<string, unknown>

  if (contract.type === 'TransferContract') {
    const { amount, to_address } = value
    if (
      !(typeof amount === 'string' || Number.isSafeInteger(amount)) ||
      !/^\d{1,19}$/.test(String(amount))
    )
      invalid('Invalid TRX amount, use an integer string for large amounts')
    return { payment: formatAmount(String(amount), 6) + ' TRX', receiver: address(to_address) }
  }

  if (contract.type !== 'TriggerSmartContract' || typeof value.data !== 'string') return null
  // Do not display a token-only preview if the call also sends TRX or TRC-10.
  if (String(value.call_value ?? 0) !== '0' || String(value.call_token_value ?? 0) !== '0')
    return null
  const data = value.data.toLowerCase().replace(/^0x/, '')
  const match = /^(a9059cbb|095ea7b3)0{22}(?:00|41)([\da-f]{40})([\da-f]{64})$/.exec(data)
  if (!match) return null
  const [, selector, recipient, amount] = match
  const token = findToken(address(value.contract_address), custom)
  if (!token) return null
  const { symbol, decimals } = token
  if (
    typeof symbol !== 'string' ||
    !/^[\x21-\x7e]+$/.test(symbol) ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  )
    invalid('Invalid TRC-20 token metadata')

  const approve = selector === '095ea7b3'
  const quantity = approve && /^f{64}$/.test(amount) ? 'MAX' : formatAmount('0x' + amount, decimals)
  const payment = (approve ? 'Approve ' : '') + quantity + ' ' + symbol
  // Truncating a generated amount could silently change its magnitude.
  if (payment.length > PAYMENT_LIMIT) invalid('Token amount exceeds device display limit')
  return { payment, receiver: hexToBase58('41' + recipient) }
}
