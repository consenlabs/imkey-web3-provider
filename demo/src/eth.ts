import type { ImKeyProvider } from '@imkey/web3-provider'
import { BigNumber, constants, utils } from 'ethers'
import { resolveEndpoint } from './endpoint'

export const recommendedRPC: Record<string, string> = {
  '0x1': import.meta.env.VITE_ETH_MAINNET_RPC?.trim() || 'https://ethereum-rpc.publicnode.com',
  '0xaa36a7':
    import.meta.env.VITE_ETH_SEPOLIA_RPC?.trim() || 'https://ethereum-sepolia-rpc.publicnode.com',
}

export const tokens = {
  USDT: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
  USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
}
const transfer = new utils.Interface([
  'function transfer(address to, uint256 amount)',
  'function balanceOf(address owner) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
])
export type Asset = 'ETH' | keyof typeof tokens | 'ERC20' | 'Data'
interface TransferOptions {
  from: string
  to: string
  amount: string
  asset: Asset
  contract?: string
  decimals?: string
  chainId?: number
  type?: '0' | '2'
  gas?: string
  nonce?: string
  gasPrice?: string
  maxFee?: string
  priority?: string
  data?: string
}

function units(value: string, decimals: number, label: string, allowZero = false) {
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error(`请检查 ${label} 的数值`)
  const result = utils.parseUnits(value, decimals)
  if (!allowZero && result.isZero()) throw new Error(`${label} 必须大于 0`)
  if (result.gt(constants.MaxUint256)) throw new Error(`${label} 超出 uint256 范围`)
  return result
}

function precision(value = '6') {
  if (!/^\d{1,3}$/.test(value) || Number(value) > 255)
    throw new Error('代币精度应为 0 至 255 的整数')
  return Number(value)
}

function tokenAddress({ asset, contract }: Pick<TransferOptions, 'asset' | 'contract'>) {
  if (asset === 'USDT' || asset === 'USDC') return tokens[asset]
  if (asset === 'ERC20') {
    if (!contract || !utils.isAddress(contract)) throw new Error('请填写有效的 ERC-20 合约地址')
    return utils.getAddress(contract)
  }
}

function buildCall(input: TransferOptions) {
  const { from, to, amount, asset, data = '0x' } = input
  const token = tokenAddress(input)
  const receiver = utils.getAddress(to)
  const decimals = asset === 'ERC20' ? precision(input.decimals) : token ? 6 : 18
  const value = units(amount, decimals, '金额', asset === 'Data')
  if (asset === 'Data' && (!/^0x(?:[0-9a-f]{2})+$/i.test(data) || !data.startsWith('0x'))) {
    throw new Error('Data 请输入 0x 开头的完整十六进制字节')
  }

  return {
    from: utils.getAddress(from),
    to: token ?? receiver,
    // The SDK uses decimal "0" to enter its built-in ERC-20 metadata lookup.
    // Hex zero keeps arbitrary contracts on the ETH preview path.
    value: asset === 'ERC20' || value.isZero() ? '0x0' : token ? '0' : value.toString(),
    data: token
      ? transfer.encodeFunctionData('transfer', [receiver, value])
      : asset === 'Data'
        ? data
        : '0x',
  }
}

export function buildEthTransfer(input: TransferOptions) {
  const {
    chainId = 1,
    type = '2',
    gas = input.asset === 'ETH' ? '21000' : '80000',
    nonce = '0',
    gasPrice = '20',
    maxFee = '25',
    priority = '1.5',
  } = input
  // Supply every fee field and a truthy zero nonce to avoid implicit RPC calls.
  const tx = {
    ...buildCall(input),
    gas: units(gas, 0, 'Gas limit').toString(),
    nonce: units(nonce, 0, 'Nonce', true).toNumber().toString(),
    chainId,
  }
  if (type === '0') {
    return { ...tx, type, gasPrice: units(gasPrice, 9, 'Gas price').toString() }
  }
  const cap = units(maxFee, 9, 'Max fee')
  const tip = units(priority, 9, 'Priority fee', true)
  if (tip.gt(cap)) throw new Error('Priority fee 不可超过 Max fee')
  return { ...tx, type, maxFeePerGas: cap.toString(), maxPriorityFeePerGas: tip.toString() }
}

type EthTx = ReturnType<typeof buildEthTransfer>

export function previewEth(tx: EthTx) {
  const wei = BigNumber.from(tx.gas).mul(tx.type === '0' ? tx.gasPrice : tx.maxFeePerGas)
  const gwei = wei.add(999999999).div(1000000000)
  const fee = utils.formatUnits(gwei, 9) + ' ETH'
  if (tx.value === '0') {
    const [receiver, amount] = transfer.decodeFunctionData('transfer', tx.data)
    const token = tx.to === tokens.USDT ? 'USDT' : 'USDC'
    // Mirror the SDK's deleteZero for the OLED only. Calldata always has the full address.
    return {
      payment: utils.formatUnits(amount, 6) + ' ' + token,
      receiver: receiver.toLowerCase().replace(/^0x0+/, '0x'),
      fee,
    }
  }
  return { payment: utils.formatEther(tx.value) + ' ETH', receiver: tx.to, fee }
}

function verified(from: string | undefined, account: string) {
  if (!from || utils.getAddress(from) !== utils.getAddress(account)) {
    throw new Error('本地验签失败，恢复地址与 imKey 账户不一致')
  }
  return from
}

export async function signEth(provider: ImKeyProvider, tx: EthTx): Promise<Record<string, string>> {
  const { raw } = await provider.request({ method: 'eth_signTransaction', params: [tx] })
  // Hash the entire envelope, including the EIP-1559 type byte.
  const parsed = utils.parseTransaction(raw)
  const from = verified(parsed.from, tx.from)
  if (parsed.chainId !== tx.chainId || !parsed.hash || !parsed.r || !parsed.s || parsed.v == null) {
    throw new Error('已签名交易的链号或签名字段无效')
  }
  return { from, txHash: parsed.hash, raw, r: parsed.r, s: parsed.s, v: String(parsed.v) }
}

export function paymentExample(chainId: number) {
  return JSON.stringify(
    {
      domain: { name: 'Pay Protocol Demo', version: '1', chainId },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        Payment: [
          { name: 'orderId', type: 'string' },
          { name: 'merchant', type: 'address' },
          { name: 'amount', type: 'uint256' },
          { name: 'currency', type: 'string' },
        ],
      },
      primaryType: 'Payment',
      message: {
        orderId: 'PP-1001',
        merchant: '0x1234567890123456789012345678901234567890',
        amount: '99000000',
        currency: 'USDT',
      },
    },
    null,
    2,
  )
}

export async function signEthMessage(
  provider: ImKeyProvider,
  account: string,
  mode: 'UTF-8' | 'Hex' | 'EIP-712',
  input: string,
) {
  if (mode === 'EIP-712') {
    const {
      domain,
      types: { EIP712Domain, ...types },
      message,
      primaryType,
    } = JSON.parse(input)
    if (!EIP712Domain || utils._TypedDataEncoder.getPrimaryType(types) !== primaryType) {
      throw new Error('请检查 EIP712Domain 和 primaryType')
    }
    const digest = utils._TypedDataEncoder.hash(domain, types, message)
    const signature: string = await provider.request({
      method: 'eth_signTypedData_v4',
      params: [account, input],
    })
    return {
      from: verified(utils.verifyTypedData(domain, types, message, signature), account),
      signature,
      digest,
    }
  }
  // Encode text explicitly so a literal "0x..." message stays UTF-8.
  const bytes = mode === 'UTF-8' ? utils.toUtf8Bytes(input) : utils.arrayify(input)
  const signature: string = await provider.request({
    method: 'personal_sign',
    params: [utils.hexlify(bytes), account],
  })
  return {
    from: verified(utils.verifyMessage(bytes, signature), account),
    signature,
    digest: utils.hashMessage(bytes),
  }
}

export function networkParams(id: string, endpoint: string) {
  const chainId = Number(id)
  if (!/^(?:\d+|0x[\da-f]+)$/i.test(id) || !Number.isSafeInteger(chainId) || chainId < 1) {
    throw new Error('请输入有效的十进制或十六进制 Chain ID')
  }
  const rpc = endpoint.trim()
  return {
    chainId: utils.hexValue(chainId),
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    // wallet_addEthereumChain requires a URL even for fully offline signing.
    rpcUrls: [rpc ? resolveEndpoint(rpc) : 'https://offline.invalid'],
  }
}

async function requestRPC(rpc: string, method: string, params: unknown[] = []) {
  if (!rpc) throw new Error('请先应用有效的 RPC')
  const response = await fetch(rpc, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(method + ' · RPC HTTP ' + response.status)
  const { result, error } = await response.json()
  if (error || result == null) throw new Error(method + ' · ' + (error?.message || '无有效响应'))
  return result
}

function quantity(value: unknown) {
  if (typeof value !== 'string' || !/^0x[\da-f]{1,64}$/i.test(value)) {
    throw new Error('RPC 返回了无效数值')
  }
  return BigNumber.from(value)
}

export async function checkRPC({ chainId, rpc }: { chainId: number; rpc: string }) {
  if (!quantity(await requestRPC(rpc, 'eth_chainId')).eq(String(chainId))) {
    throw new Error('RPC 未返回匹配的 Chain ID，请检查网络与节点地址')
  }
}

export interface Balances {
  eth: string
  token?: string
  symbol?: string
  decimals?: string
  warning?: string
}

export async function readBalances(
  rpc: string,
  input: Pick<TransferOptions, 'from' | 'asset' | 'contract' | 'decimals'>,
): Promise<Balances> {
  const from = utils.getAddress(input.from)
  const to = tokenAddress(input)
  const wei = quantity(await requestRPC(rpc, 'eth_getBalance', [from, 'latest']))
  const balances: Balances = { eth: utils.formatEther(wei) }
  if (!to) return balances

  async function call(method: string, args: string[] = []) {
    const data = transfer.encodeFunctionData(method, args)
    const result = await requestRPC(rpc, 'eth_call', [{ to, data }, 'latest'])
    return transfer.decodeFunctionResult(method, result)[0]
  }
  if (input.asset === 'ERC20') {
    const [symbol, decimals] = await Promise.all([
      call('symbol').catch(() => undefined),
      call('decimals').catch(() => undefined),
    ])
    if (typeof symbol === 'string' && /^[^\s\x00-\x1f\u202a-\u202e]{1,24}$/u.test(symbol)) {
      balances.symbol = symbol
    }
    if (decimals !== undefined) balances.decimals = String(decimals)
    if (!balances.symbol || !balances.decimals) {
      balances.warning = '代币信息读取不完整，请核对合约和精度后再签名。'
    }
  } else {
    balances.symbol = input.asset
    balances.decimals = '6'
  }
  const decimals = precision(balances.decimals ?? input.decimals)
  try {
    balances.token = utils.formatUnits(await call('balanceOf', [from]), decimals)
  } catch {
    balances.warning = '代币余额查询失败，请检查网络和合约地址，核对代币精度。'
  }
  return balances
}

const gwei = (wei: BigNumber) => utils.formatUnits(wei, 9).replace(/\.0$/, '')

async function feeQuote(rpc: string, type: TransferOptions['type']) {
  const gasPrice = async () => {
    const price = quantity(await requestRPC(rpc, 'eth_gasPrice'))
    if (price.isZero()) throw new Error('节点返回的 Gas Price 为 0，请手动设置')
    return price
  }
  if (type === '0') return { gasPrice: gwei(await gasPrice()) }

  const block = await requestRPC(rpc, 'eth_getBlockByNumber', ['latest', false]).catch(() => null)
  if (block?.baseFeePerGas == null) {
    const price = await gasPrice()
    const tip = utils.parseUnits('1.5', 9)
    return {
      maxFee: gwei(price),
      priority: gwei(price.lt(tip) ? price : tip),
      warning: '节点未提供 Base Fee，已参考 eth_gasPrice，请确认网络支持 Type 2 或切换 Type 0。',
    }
  }
  const base = quantity(block.baseFeePerGas)
  let priority: BigNumber
  let warning: string | undefined
  try {
    priority = quantity(await requestRPC(rpc, 'eth_maxPriorityFeePerGas'))
  } catch {
    const price = await gasPrice()
    priority = price.gt(base) ? price.sub(base) : constants.Zero
    warning = '节点未提供 Priority Fee，已根据 eth_gasPrice 和 Base Fee 估算，请核对。'
  }
  const max = base.mul(2).add(priority)
  if (max.isZero()) throw new Error('节点返回的 Max Fee 为 0，请手动设置')
  return { maxFee: gwei(max), priority: gwei(priority), warning }
}

export async function syncTransaction(rpc: string, input: TransferOptions) {
  // Only estimate the call payload. Stale or empty fee fields must not prevent a fresh quote.
  const call = buildCall(input)
  const [count, fees] = await Promise.all([
    requestRPC(rpc, 'eth_getTransactionCount', [call.from, 'pending']),
    feeQuote(rpc, input.type),
  ])
  const nonce = quantity(count).toNumber().toString()
  const { warning, ...quote } = fees
  const fields = { nonce, ...quote }
  try {
    const estimate = quantity(
      await requestRPC(rpc, 'eth_estimateGas', [
        { ...call, value: utils.hexValue(BigNumber.from(call.value)) },
      ]),
    )
    if (estimate.isZero()) throw new Error('无效的 Gas 估算')
    const limit = input.asset === 'ETH' ? estimate : estimate.mul(120).add(99).div(100)
    return { fields: { ...fields, gas: limit.lt(21000) ? '21000' : limit.toString() }, warning }
  } catch {
    return {
      fields,
      warning: [
        warning,
        'Gas Limit 估算失败，已保留原值。请检查余额、地址及合约参数，手动核对 Gas Limit。',
      ]
        .filter(Boolean)
        .join(' '),
    }
  }
}
