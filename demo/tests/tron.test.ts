import { base58ToHex, createImKeyConnector, parseTronTx, hexToBase58 } from '@imkey/web3-provider'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { MockImKeyTransport } from '../src/mock'
import {
  buildTronTransfer,
  createOnline,
  broadcast,
  hosts,
  readTronBalance,
  signTron,
  signTronMessage,
  tokens,
  tronHost,
} from '../src/tron'

const from = hexToBase58('41a1e81654258bf14f63feb2e8d1380075d45b0dac')
const to = 'TAzfL5gZtmuhNs2VaS1PmmGj4tZST9ToXU'
const reference = {
  ref_block_bytes: '0831',
  ref_block_hash: 'b02efdc02638b61e',
  expiration: 1565866902000,
  timestamp: 1565866844064,
}
const input = { from, to, amount: '0.0001', asset: 'TRX' as const }
afterEach(() => vi.unstubAllGlobals())

const json = (obj: object) => new Response(JSON.stringify(obj))
const node = { host: 'https://example.org/node/', apiKey: 'test-key', account: from }

it('uses the configured Nile host by default when creating an online transaction', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://studio.example' } })
  const fetch = vi.fn().mockResolvedValue(json({ Error: 'test rejection' }))
  vi.stubGlobal('fetch', fetch)
  expect(hosts.Nile).toBe(import.meta.env.VITE_TRON_NILE_HOST?.trim() || 'https://nile.trongrid.io')
  await expect(createOnline('Nile', input, '')).rejects.toThrow('test rejection')
  expect(fetch.mock.calls[0][0]).toBe(tronHost(hosts.Nile) + '/wallet/createtransaction')
})

it('allows TLS, loopback HTTP or same-origin Tron node paths and rejects invalid hosts', () => {
  vi.stubGlobal('window', { location: { origin: 'https://studio.example' } })
  expect(tronHost(node.host)).toBe('https://example.org/node')
  expect(tronHost('http://127.0.0.1:8090/')).toBe('http://127.0.0.1:8090')
  expect(tronHost('/rpc/tron-nile')).toBe('https://studio.example/rpc/tron-nile')
  for (const host of [
    '',
    'http://example.org',
    'file:///tmp',
    '//evil.example',
    '/\\evil.example',
    '/rpc?x=1',
    'https://user:pass@example.org',
  ]) {
    expect(() => tronHost(host)).toThrow()
  }
})

it('distinguishes unactivated accounts from active accounts with no TRX field', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(json({ address: base58ToHex(from) }))
  vi.stubGlobal('fetch', fetch)
  expect(await readTronBalance(node)).toEqual({ trx: '0', inactive: true })
  expect(await readTronBalance(node)).toEqual({ trx: '0', inactive: false })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('queries TRX and TRC-20 balances through the configured same-origin node', async () => {
  vi.stubGlobal('window', { location: { origin: 'https://studio.example' } })
  const amount = 9007199254740993000123n
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({ balance: 1234567 }))
    .mockResolvedValueOnce(
      json({ result: { result: true }, constant_result: [amount.toString(16).padStart(64, '0')] }),
    )
  vi.stubGlobal('fetch', fetch)
  const contract = tokens.Nile.USDT!
  const balance = await readTronBalance({ ...node, host: '/rpc/tron-nile/', contract })
  expect(balance).toEqual({ trx: '1.234567', inactive: false, token: '9007199254740993.000123' })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://studio.example/rpc/tron-nile/wallet/getaccount',
    'https://studio.example/rpc/tron-nile/wallet/triggerconstantcontract',
  ])
  for (const [, request] of fetch.mock.calls) {
    expect(request.method).toBe('POST')
    expect(request.headers['TRON-PRO-API-KEY']).toBe(node.apiKey)
  }
  const owner = base58ToHex(from)
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ address: owner, visible: false })
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    owner_address: owner,
    contract_address: base58ToHex(contract),
    function_selector: 'balanceOf(address)',
    parameter: owner.slice(2).padStart(64, '0'),
    visible: false,
  })
})

it('supports custom token precision and preserves TRX on contract failure', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(json({ constant_result: ['0x7b'] }))
    .mockResolvedValueOnce(json({}))
    .mockResolvedValueOnce(json({ result: { result: false, code: 'CONTRACT_EXE_ERROR' } }))
  vi.stubGlobal('fetch', fetch)
  const custom = { ...node, contract: to, decimals: 2 }
  expect(await readTronBalance(custom)).toEqual({ trx: '0', inactive: true, token: '1.23' })
  expect(await readTronBalance(custom)).toEqual({
    trx: '0',
    inactive: true,
    tokenError: expect.stringContaining('CONTRACT_EXE_ERROR'),
  })
})

async function connect() {
  const connector = createImKeyConnector({
    transportFactory: () => new MockImKeyTransport({ scenario: 'normal', log: vi.fn() }),
  })
  await connector.tron.connect()
  return connector
}

it('matches the coin-tron TransferContract protobuf vector from test/Tron.test.ts', () => {
  const tx = buildTronTransfer(input, reference)
  expect(tx.txID).toEqual('dc74fc99076e7638067753c5c9c3aa61f9ce208707ef6940e4ab8a4944b5d69f')
  expect(parseTronTx(tx)).toEqual({ payment: '0.0001 TRX', receiver: to })
})

it('validates amount precision and address checksums before network requests', () => {
  for (const amount of ['-1', '1e-6', '0.0000001', '0']) {
    expect(() => buildTronTransfer({ ...input, amount })).toThrow()
  }
  expect(() => buildTronTransfer({ ...input, to: to.slice(0, -1) + 'A' })).toThrow()
})

it('signs TRX, USDT, USDC, contract calls and messages using the SDK adapter', async () => {
  const connector = await connect()
  const adapter = connector.tron
  try {
    for (const asset of ['TRX', 'USDT', 'USDC', 'Contract'] as const) {
      const tx = buildTronTransfer({
        ...input,
        from: adapter.address!,
        asset,
        amount: '99.010002',
        contract: asset === 'Contract' ? tokens.Mainnet.USDT : undefined,
        data: '0xdeadbeef',
      })
      expect(parseTronTx(tx)).toEqual(
        asset === 'Contract' ? null : { payment: '99.010002 ' + asset, receiver: to },
      )
      const result = await signTron(adapter, tx)
      expect(result.from).toBe(adapter.address)
      expect(JSON.parse(result['Signed JSON'])).toMatchObject({
        ...tx,
        signature: [result.signature],
      })
    }
    expect((await signTronMessage(adapter, '支付测试', { version: 2 })).from).toBe(adapter.address)
  } finally {
    await connector.disconnect()
  }
})

it.each(['TRX', 'USDT'] as const)(
  'checks %s gateway bytes and broadcasts only when called explicitly',
  async (asset) => {
    const connector = await connect()
    onTestFinished(() => connector.disconnect())
    const transfer = {
      ...input,
      from: connector.tron.address!,
      asset,
      contract: tokens.Nile[asset],
    }
    const tx = buildTronTransfer(transfer, {
      ...reference,
      timestamp: Date.now(),
      expiration: Date.now() + 60000,
    })
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json(asset === 'TRX' ? tx : { result: { result: true }, transaction: tx }),
      )
      .mockResolvedValueOnce(json({ result: true }))
    vi.stubGlobal('fetch', fetch)
    const created = await createOnline('Nile', transfer, '', node.host)
    expect(created).toEqual(tx)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe(
      'https://example.org/node/wallet/' +
        (asset === 'TRX' ? 'createtransaction' : 'triggersmartcontract'),
    )
    const body = JSON.parse(fetch.mock.calls[0][1].body)
    if (asset === 'TRX') expect(body.amount).toBe(100)
    else {
      expect(body.parameter).toHaveLength(128)
      expect(body.function_selector).toBe('transfer(address,uint256)')
    }
    const result = await signTron(connector.tron, created)
    const signed = JSON.parse(result['Signed JSON'])
    expect(fetch).toHaveBeenCalledTimes(1)
    await broadcast('Nile', signed, '', node.host)
    expect(fetch.mock.calls[1][0]).toBe('https://example.org/node/wallet/broadcasttransaction')
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual(signed)
  },
)

it('blocks an altered payment and an expired offline transaction', async () => {
  const tx = buildTronTransfer({ ...input, amount: '100' })
  const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(tx)))
  vi.stubGlobal('fetch', fetch)
  await expect(createOnline('Nile', input, '', node.host)).rejects.toThrow('不一致')
  await expect(broadcast('Nile', tx, '')).rejects.toThrow('已过期')
  expect(fetch).toHaveBeenCalledTimes(1)
})
