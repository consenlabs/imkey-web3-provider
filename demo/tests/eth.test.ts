import { createImKeyConnector, type TronPreview } from '@imkey/web3-provider'
import { utils } from 'ethers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MockImKeyTransport } from '../src/mock'
import {
  buildEthTransfer,
  networkParams,
  paymentExample,
  previewEth,
  readBalances,
  syncTransaction,
  tokens,
  signEth,
  signEthMessage,
} from '../src/eth'

const to = '0x1234567890123456789012345678901234567890'
const example = { from: to, to, amount: '1' }

async function session() {
  const screens: TronPreview[] = []
  const connector = createImKeyConnector({
    transportFactory: () =>
      new MockImKeyTransport({
        scenario: 'normal',
        log: () => {},
        confirm: async (screen) => {
          screens.push(screen)
          return true
        },
      }),
  })
  const provider = connector.eth
  const rpc = vi
    .spyOn(provider, 'callInnerProviderApi')
    .mockRejectedValue(new Error('Unexpected RPC'))
  const [from] = await provider.request({ method: 'eth_requestAccounts' })
  return { connector, from, provider, rpc, screens }
}

describe('Ethereum demo', () => {
  it('matches device preview and hashes the entire signed Type 2 envelope', async () => {
    const { connector, provider, from, screens, rpc } = await session()
    try {
      for (const asset of ['ETH', 'USDT', 'USDC', 'Data'] as const) {
        const tx = buildEthTransfer({
          from,
          to,
          amount: asset === 'Data' ? '0' : '99.00',
          asset,
          data: '0x12345678',
        })
        const result = await signEth(provider, tx)
        expect(result.from).toBe(from)
        expect(result.txHash).toBe(utils.keccak256(result.raw))
        expect(screens.at(-1)).toEqual(previewEth(tx))
        expect(utils.parseTransaction(result.raw).data).toBe(tx.data)
      }
      expect(rpc).not.toHaveBeenCalled()
    } finally {
      await connector.disconnect()
    }
  })

  it('adds and switches Sepolia, signs a legacy transaction and verifies editable messages without RPC', async () => {
    const { connector, provider, from, rpc } = await session()
    try {
      const config = networkParams('0xaa36a7', '')
      await provider.request({ method: 'wallet_addEthereumChain', params: [config] })
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: config.chainId }],
      })
      const chainId = await provider.request({ method: 'eth_getChainId' })
      expect(chainId).toBe(11155111)
      expect(await provider.request({ method: 'eth_coinbase' })).toBe(from)
      expect(await provider.request({ method: 'eth_accounts' })).toEqual([from])
      const tx = buildEthTransfer({ from, to, amount: '0.0123', asset: 'ETH', type: '0', chainId })
      const { raw } = await signEth(provider, tx)
      expect(utils.parseTransaction(raw).chainId).toBe(chainId)
      const plain = await signEthMessage(provider, from, 'UTF-8', '0xabcd')
      const hex = await signEthMessage(provider, from, 'Hex', '0xabcd')
      expect(plain.digest).not.toBe(hex.digest)
      expect((await signEthMessage(provider, from, 'EIP-712', paymentExample(chainId))).from).toBe(
        from,
      )
      expect(rpc).not.toHaveBeenCalled()
    } finally {
      await connector.disconnect()
    }
  })

  it('preserves leading zeros in token calldata and mirrors the shortened SDK display', async () => {
    const { connector, provider, from, screens } = await session()
    try {
      const receiver = '0x00' + to.slice(4)
      const tx = buildEthTransfer({ from, to: receiver, amount: '1.05', asset: 'USDC' })
      const { raw } = await signEth(provider, tx)
      expect(utils.parseTransaction(raw).data.slice(34, 74)).toBe(receiver.slice(2))
      expect(screens.at(-1)).toEqual(previewEth(tx))
    } finally {
      await connector.disconnect()
    }
  })

  it('only broadcasts on eth_sendTransaction via explicitly stubbed JSON-RPC', async () => {
    const { connector, provider, from, rpc } = await session()
    try {
      rpc.mockResolvedValueOnce('0x1')
      expect(await provider.enable()).toEqual([from])
      const tx = buildEthTransfer({ from, to, amount: '0.2', asset: 'ETH' })
      const signed = await signEth(provider, tx)
      expect(rpc).toHaveBeenCalledTimes(1)
      rpc.mockResolvedValueOnce(signed.txHash)
      expect(await provider.request({ method: 'eth_sendTransaction', params: [tx] })).toBe(
        signed.txHash,
      )
      expect(rpc).toHaveBeenLastCalledWith(
        expect.objectContaining({
          method: 'eth_sendRawTransaction',
          params: [signed.raw],
        }),
      )
    } finally {
      await connector.disconnect()
    }
  })

  it('validates endpoints, chain IDs and transaction inputs', () => {
    expect(networkParams('1337', 'http://localhost:8545').chainId).toBe('0x539')
    expect(() => networkParams('0', '')).toThrow()
    expect(() => networkParams('1', 'file:///rpc')).toThrow()
    expect(() => buildEthTransfer({ ...example, asset: 'ETH', priority: '26' })).toThrow()
    expect(() => buildEthTransfer({ ...example, asset: 'USDT', amount: '0.0000001' })).toThrow()
    expect(() => buildEthTransfer({ ...example, asset: 'Data', data: '0xabc' })).toThrow()
  })
})

describe('Ethereum RPC', () => {
  const endpoint = 'https://studio.example/rpc/eth-sepolia'
  const contract = '0x' + '11'.repeat(20)
  const custom = { ...example, asset: 'ERC20' as const, chainId: 11155111, contract }
  const encode = (type: string, value: string | number) =>
    utils.defaultAbiCoder.encode([type], [value])
  const baseFeePerGas = utils.parseUnits('10', 9).toHexString()
  const replies = {
    eth_getTransactionCount: '0x2a',
    eth_gasPrice: utils.parseUnits('12.000000001', 9).toHexString(),
    eth_getBlockByNumber: { baseFeePerGas },
    eth_maxPriorityFeePerGas: utils.parseUnits('1.25', 9).toHexString(),
    eth_estimateGas: '0xc351',
  }

  function mockRPC(results: Record<string, unknown>) {
    const calls: { method: string; params: unknown[] }[] = []
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      expect(url).toBe(endpoint)
      expect(options.method).toBe('POST')
      const { method, params } = JSON.parse(String(options.body))
      calls.push({ method, params })
      const key = method === 'eth_call' ? params[0].data.slice(0, 10) : method
      return Response.json(
        key in results ? { result: results[key] } : { error: { message: 'unsupported' } },
      )
    })
    return calls
  }
  afterEach(() => vi.unstubAllGlobals())

  it('resolves root-relative endpoints without accepting network paths or remote HTTP', () => {
    vi.stubGlobal('window', { location: { origin: 'https://studio.example' } })
    expect(networkParams('11155111', '/rpc/eth-sepolia').rpcUrls).toEqual([endpoint])
    for (const value of [
      '//other.example',
      '/\\other.example',
      'http://other.example',
      'rpc/eth',
    ]) {
      expect(() => networkParams('1', value)).toThrow()
    }
  })

  it('reads latest ETH and preset ERC-20 balances without losing precision', async () => {
    const calls = mockRPC({
      eth_getBalance: utils.parseEther('1.000000000000000001').toHexString(),
      '0x70a08231': encode('uint256', '1234567890123456789'),
    })
    expect(await readBalances(endpoint, { from: to, asset: 'USDT' })).toMatchObject({
      eth: '1.000000000000000001',
      token: '1234567890123.456789',
      symbol: 'USDT',
    })
    expect(calls).toEqual([
      { method: 'eth_getBalance', params: [to, 'latest'] },
      {
        method: 'eth_call',
        params: [{ to: tokens.USDT, data: '0x70a08231' + to.slice(2).padStart(64, '0') }, 'latest'],
      },
    ])
  })

  it('reads token metadata, then signs a Sepolia transfer with the same decimals and no additional RPC', async () => {
    const calls = mockRPC({
      eth_getBalance: '0x0',
      '0x70a08231': encode('uint256', 123456789),
      '0x95d89b41': encode('string', 'DEMO'),
      '0x313ce567': encode('uint8', 8),
    })
    const balances = await readBalances(endpoint, custom)
    expect(balances).toEqual({ eth: '0.0', token: '1.23456789', symbol: 'DEMO', decimals: '8' })
    const { connector, provider, from, rpc, screens } = await session()
    try {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [networkParams('11155111', endpoint)],
      })
      const tx = buildEthTransfer({
        ...custom,
        from,
        amount: balances.token!,
        decimals: balances.decimals,
      })
      const { raw } = await signEth(provider, tx)
      const parsed = utils.parseTransaction(raw)
      expect(parsed.to).toEqual(contract)
      expect(parsed.chainId).toBe(11155111)
      expect(parsed.value.isZero()).toBe(true)
      expect(parsed.data).toBe(
        '0xa9059cbb' +
          utils.defaultAbiCoder.encode(['address', 'uint256'], [to, 123456789]).slice(2),
      )
      expect(screens.at(-1)).toEqual(previewEth(tx))
      expect(rpc).not.toHaveBeenCalled()
      expect(calls).toHaveLength(4)
    } finally {
      await connector.disconnect()
    }
  })

  it('allows a manual precision with a default of six when metadata is unavailable', async () => {
    mockRPC({ eth_getBalance: '0x0', '0x70a08231': encode('uint256', 1234567) })
    expect(await readBalances(endpoint, custom)).toMatchObject({
      token: '1.234567',
      warning: expect.stringContaining('精度'),
    })
    expect(await readBalances(endpoint, { ...custom, decimals: '4' })).toMatchObject({
      token: '123.4567',
    })
    expect(() => buildEthTransfer({ ...custom, decimals: '256' })).toThrow('精度')
  })

  it('syncs pending Nonce and Type 0 gas price with a 21000 floor, ignoring old fees', async () => {
    const calls = mockRPC({ ...replies, eth_estimateGas: '0x5000' })
    const { fields } = await syncTransaction(endpoint, {
      ...example,
      asset: 'ETH',
      type: '0',
      gasPrice: '',
      nonce: '',
    })
    expect(fields).toEqual({ nonce: '42', gasPrice: '12.000000001', gas: '21000' })
    expect(calls).toEqual([
      { method: 'eth_getTransactionCount', params: [to, 'pending'] },
      { method: 'eth_gasPrice', params: [] },
      {
        method: 'eth_estimateGas',
        params: [{ from: to, to, value: '0xde0b6b3a7640000', data: '0x' }],
      },
    ])
  })

  it('quotes Type 2 fees and rounds up 20% over the estimate for the actual token call', async () => {
    const calls = mockRPC(replies)
    const { fields } = await syncTransaction(endpoint, custom)
    expect(fields).toEqual({ nonce: '42', maxFee: '21.25', priority: '1.25', gas: '60002' })
    expect(calls).toContainEqual({ method: 'eth_getBlockByNumber', params: ['latest', false] })
    expect(calls.at(-1)).toEqual({
      method: 'eth_estimateGas',
      params: [{ from: to, to: contract, value: '0x0', data: buildEthTransfer(custom).data }],
    })
  })

  it('falls back to gasPrice and preserves the original gas limit when estimation fails', async () => {
    mockRPC({
      eth_getBlockByNumber: { baseFeePerGas },
      eth_gasPrice: replies.eth_gasPrice,
      eth_getTransactionCount: '0x0',
    })
    const { fields, warning } = await syncTransaction(endpoint, custom)
    expect(fields).toEqual({ nonce: '0', maxFee: '22.000000001', priority: '2.000000001' })
    expect(warning).toContain('Gas Limit 估算失败')
    expect(warning).toContain('eth_gasPrice')
    mockRPC({ ...replies, eth_getBlockByNumber: {} })
    expect((await syncTransaction(endpoint, custom)).fields).toMatchObject({
      maxFee: '12.000000001',
      priority: '1.5',
    })
  })
})
