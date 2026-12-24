import { Buffer } from 'buffer'
import { utils } from 'ethers'
import {
  base58ToHex,
  hashTronTransaction,
  hexToBase58,
  recoverTronMessageAddress,
  recoverTronTransactionAddress,
  verifyTronMessage,
  type ImKeyTronAdapter,
  type TronMessageOptions,
  type TronPreview,
  type TronTransaction,
} from '@imkey/web3-provider'
import { resolveEndpoint } from './endpoint'

export const hosts = {
  Mainnet: import.meta.env.VITE_TRON_MAINNET_HOST?.trim() || 'https://api.trongrid.io',
  Nile: import.meta.env.VITE_TRON_NILE_HOST?.trim() || 'https://nile.trongrid.io',
  Shasta: import.meta.env.VITE_TRON_SHASTA_HOST?.trim() || 'https://api.shasta.trongrid.io',
}
export type Network = keyof typeof hosts
export const explorers: Record<Network, string> = {
  Mainnet: 'https://tronscan.org/#/transaction/',
  Nile: 'https://nile.tronscan.org/#/transaction/',
  Shasta: 'https://shasta.tronscan.org/#/transaction/',
}
export type Asset = 'TRX' | 'USDT' | 'USDC' | 'Contract'
export const tokens: Record<Network, Partial<Record<Asset, string>>> = {
  Mainnet: {
    USDT: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    USDC: 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8',
  },
  Nile: { USDT: 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf' },
  Shasta: {},
}

interface Transfer {
  from: string
  to: string
  asset: Asset
  amount: string
  contract?: string
  data?: string
}
interface Reference {
  ref_block_bytes: string
  ref_block_hash: string
  timestamp: number
  expiration: number
}

// Fixed expired reference, so an exported demo transaction cannot be replayed.
const offline: Reference = {
  ref_block_bytes: '0000',
  ref_block_hash: '0000000000000000',
  timestamp: 1700000000000,
  expiration: 1700000060000,
}
const fee_limit = 100_000_000

function address(value: string) {
  if (!value) throw new Error('请填写 Tron 地址')
  return base58ToHex(value.startsWith('T') ? value : hexToBase58(value))
}

function contractValue({ from, to, amount, asset, contract, data }: Transfer) {
  const owner_address = address(from)
  if (asset === 'Contract') {
    if (!data || !/^(?:0x)?[0-9a-f]{8}(?:[0-9a-f]{2})*$/i.test(data)) {
      throw new Error('请填写包含 4 字节方法选择器的十六进制调用数据')
    }
    return {
      owner_address,
      contract_address: address(contract ?? ''),
      data: data.replace(/^0x/i, '').toLowerCase(),
    }
  }
  const to_address = address(to)
  if (!/^\d+(\.\d{1,6})?$/.test(amount)) throw new Error('金额须为正数，最多 6 位小数')
  const units = utils.parseUnits(amount, 6)
  if (units.lte(0)) throw new Error('转账金额需大于 0')
  if (asset === 'TRX') {
    if (units.gt(String(Number.MAX_SAFE_INTEGER))) throw new Error('TRX 金额超出可精确表示的范围')
    return { owner_address, to_address, amount: units.toNumber() }
  }
  const args = utils.defaultAbiCoder.encode(
    ['address', 'uint256'],
    ['0x' + to_address.slice(2), units],
  )
  return {
    owner_address,
    contract_address: address(contract ?? tokens.Mainnet[asset]!),
    data: 'a9059cbb' + args.slice(2),
  }
}

// Minimal protobuf encoder for Transaction.raw (TransferContract and TriggerSmartContract).
// https://github.com/tronprotocol/protocol/blob/master/core/Tron.proto
function varint(n: number): Buffer {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('无效的 Tron 交易参数')
  const bytes = []
  while (n >= 128) {
    bytes.push((n % 128) + 128)
    n = Math.floor(n / 128)
  }
  return Buffer.from([...bytes, n])
}

function field(id: number, value: number | string | Buffer) {
  if (typeof value === 'number') return Buffer.concat([varint(id * 8), varint(value)])
  const bytes = typeof value === 'string' ? Buffer.from(value, 'hex') : value
  return Buffer.concat([varint(id * 8 + 2), varint(bytes.length), bytes])
}

export function buildTronTransfer(input: Transfer, reference = offline) {
  const { ref_block_bytes, ref_block_hash, timestamp, expiration } = reference
  if (!/^[0-9a-f]{4}$/i.test(ref_block_bytes) || !/^[0-9a-f]{16}$/i.test(ref_block_hash)) {
    throw new Error('无效的 Tron 区块引用')
  }
  const value = contractValue(input)
  const native = value.amount !== undefined
  const type = native ? 'TransferContract' : 'TriggerSmartContract'
  const type_url = 'type.googleapis.com/protocol.' + type
  const body = native
    ? [field(2, value.to_address), field(3, value.amount)]
    : [field(2, value.contract_address), field(4, value.data)]
  const payload = Buffer.concat([field(1, value.owner_address), ...body])
  const parameter = Buffer.concat([field(1, Buffer.from(type_url)), field(2, payload)])
  const contract = Buffer.concat([field(1, native ? 1 : 31), field(2, parameter)])
  const raw_data_hex = Buffer.concat([
    field(1, ref_block_bytes),
    field(4, ref_block_hash),
    field(8, expiration),
    field(11, contract),
    field(14, timestamp),
    ...(native ? [] : [field(18, fee_limit)]),
  ]).toString('hex')
  const raw_data = {
    ref_block_bytes,
    ref_block_hash,
    timestamp,
    expiration,
    contract: [{ type, parameter: { type_url, value } }],
    ...(native ? {} : { fee_limit }),
  }
  return {
    visible: false,
    raw_data,
    raw_data_hex,
    txID: hashTronTransaction({ raw_data_hex }).toString('hex'),
  }
}

export function tronHost(value: string) {
  const host = resolveEndpoint(value)
  if (/[?#]/.test(host)) throw new Error('FullNode Host 不能包含查询参数或锚点')
  return host.replace(/\/+$/, '')
}

async function post(host: string, method: string, body: object, apiKey: string) {
  const response = await fetch(tronHost(host) + '/wallet/' + method, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey.trim() && { 'TRON-PRO-API-KEY': apiKey.trim() }),
    },
    redirect: 'error',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok)
    throw new Error('TronGrid HTTP ' + response.status + '，请检查 API Key 或切换离线模式')
  const result = await response.json()
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('Tron 节点返回格式无效')
  }
  const failure = result.result?.result === false ? result.result : result
  if (failure.Error || failure.result === false || failure.code) {
    throw new Error(
      'TronGrid · ' + (failure.Error || failure.code || failure.message || '请求失败'),
    )
  }
  return result
}

interface BalanceRequest {
  host: string
  apiKey: string
  account: string
  contract?: string
  decimals?: number
}

export interface TronBalance {
  trx: string
  inactive: boolean
  token?: string
  tokenError?: string
}

export async function readTronBalance({
  host,
  apiKey,
  account,
  contract,
  decimals = 6,
}: BalanceRequest): Promise<TronBalance> {
  const owner = address(account)
  const token = contract === undefined ? undefined : address(contract)
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error('代币精度应为 0 至 255 的整数')
  }
  const data = await post(host, 'getaccount', { address: owner, visible: false }, apiKey)
  // An unactivated address returns {}. An active account can also omit a zero balance.
  const inactive = Object.keys(data).length === 0
  if (!inactive && !data.address && data.balance === undefined)
    throw new Error('未收到 Tron 账户信息')
  const sun = data.balance === undefined ? 0 : data.balance
  if (!(Number.isSafeInteger(sun) && sun >= 0) && !(typeof sun === 'string' && /^\d+$/.test(sun))) {
    throw new Error('节点返回的 TRX 余额无效或超出精确范围')
  }
  const balance = { trx: utils.formatUnits(String(sun), 6).replace(/\.0$/, ''), inactive }
  if (!token) return balance
  try {
    const result = await post(
      host,
      'triggerconstantcontract',
      {
        owner_address: owner,
        contract_address: token,
        function_selector: 'balanceOf(address)',
        parameter: utils.defaultAbiCoder.encode(['address'], ['0x' + owner.slice(2)]).slice(2),
        visible: false,
      },
      apiKey,
    )
    const raw = Array.isArray(result.constant_result) && result.constant_result[0]
    if (typeof raw !== 'string' || !/^(?:0x)?[a-f\d]{1,64}$/i.test(raw)) {
      throw new Error('未收到有效的代币余额，请核实合约地址')
    }
    const amount = utils.formatUnits('0x' + raw.replace(/^0x/i, ''), decimals)
    return { ...balance, token: amount.replace(/\.0$/, '') }
  } catch (error) {
    // A failing contract call must not hide the account state or native balance.
    return { ...balance, tokenError: (error as Error).message }
  }
}

export async function createOnline(
  network: Network,
  input: Transfer,
  apiKey: string,
  host: string = hosts[network],
) {
  if (input.asset === 'USDT' || input.asset === 'USDC') {
    const contract = input.contract ?? tokens[network][input.asset]
    if (!contract) throw new Error('该网络需要提供代币合约地址')
    input = { ...input, contract }
  }
  const value = contractValue(input)
  const tx =
    value.amount !== undefined
      ? await post(host, 'createtransaction', { ...value, visible: false }, apiKey)
      : (
          await post(
            host,
            'triggersmartcontract',
            {
              owner_address: value.owner_address,
              contract_address: value.contract_address,
              ...(input.asset === 'Contract'
                ? { data: value.data }
                : {
                    function_selector: 'transfer(address,uint256)',
                    parameter: value.data.slice(8),
                  }),
              call_value: 0,
              fee_limit,
              visible: false,
            },
            apiKey,
          )
        ).transaction
  if (!tx?.raw_data || !tx.raw_data_hex || tx.signature?.length) throw new Error('未收到未签名交易')
  // Never display untrusted gateway JSON. Re-encode the requested payment with
  // the gateway's block reference and compare it to the exact bytes to sign.
  const local = buildTronTransfer(input, tx.raw_data)
  if (
    local.raw_data_hex !== tx.raw_data_hex.toLowerCase() ||
    local.txID !== tx.txID?.toLowerCase()
  ) {
    throw new Error('TronGrid 返回的签名载荷与本地交易参数不一致')
  }
  if (local.raw_data.expiration <= Date.now()) throw new Error('交易已过期，请重新构造')
  return local
}

export async function broadcast(
  network: Network,
  signed: TronTransaction,
  apiKey: string,
  host: string = hosts[network],
) {
  const data = signed.raw_data as Reference | undefined
  if (!data || !(data.expiration > Date.now())) throw new Error('交易已过期，请重新在线构造并签名')
  if (signed.signature?.length !== 1) throw new Error('请先完成交易签名')
  const result = await post(host, 'broadcasttransaction', signed, apiKey)
  if (result.result !== true) throw new Error('TronGrid 未确认收到交易')
}

export async function signTron(
  adapter: ImKeyTronAdapter,
  tx: TronTransaction,
  preview?: TronPreview,
): Promise<Record<string, string>> {
  const txID = hashTronTransaction(tx).toString('hex')
  const signed = await adapter.signTransaction({ ...tx, txID }, preview)
  const from = recoverTronTransactionAddress(signed)
  if (from !== adapter.address) throw new Error('交易签名恢复地址与当前设备不一致')
  return {
    from,
    signature: signed.signature[0],
    txID,
    'Signed JSON': JSON.stringify(signed, null, 2),
  }
}

export async function signTronMessage(
  adapter: ImKeyTronAdapter,
  message: string,
  options: TronMessageOptions,
) {
  const signature = await adapter.signMessage(message, options)
  const from = recoverTronMessageAddress(message, signature, options)
  if (
    from !== adapter.address ||
    !verifyTronMessage(message, signature, adapter.address, options)
  ) {
    throw new Error('消息签名恢复地址与当前设备不一致')
  }
  return { from, signature }
}
