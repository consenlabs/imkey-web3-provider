import { expect, it, vi } from 'vitest'
import { utils } from 'ethers'
import {
  createImKeyConnector,
  recoverTronTransactionAddress,
  recoverTronMessageAddress,
  verifyTronMessage,
  type ImKeyDeviceEvent,
  type TronMessageOptions,
  type TronPreview,
} from '@imkey/web3-provider'
import { MockImKeyTransport, type MockOptions } from '../src/mock'
import { buildTronTransfer } from '../src/tron'

function setup(options: Partial<MockOptions> = {}, path?: string) {
  const log = vi.fn()
  const events: ImKeyDeviceEvent[] = []
  const transportFactory = vi.fn(
    () => new MockImKeyTransport({ scenario: 'normal', log, ...options }),
  )
  const connector = createImKeyConnector({ transportFactory, tron: { path } })
  connector.on('deviceStatus', (event) => events.push(event))
  const commands = () => log.mock.calls.map(([apdu]) => apdu.slice(0, 8))
  return { connector, ...connector, transportFactory, events, log, commands }
}

const recipient = '0x1234567890123456789012345678901234567890'
const tx = {
  gas: '0x5208',
  gasPrice: '0x3b9aca00',
  nonce: '0x0',
  to: recipient,
  value: '0xde0b6b3a7640000',
  data: '0x',
}

it('uses one transport for concurrent ETH + Tron requests and disconnects it', async () => {
  const { connector, eth, tron, events, transportFactory } = setup()
  const [[address]] = await Promise.all([
    eth.request({ method: 'eth_requestAccounts' }),
    tron.connect(),
  ])
  expect(utils.isAddress(address)).toBe(true)
  expect(tron.address).toMatch(/^T.{33}$/)
  expect(tron.appletVersion).toBe('1.0.51')
  expect(await eth.request({ method: 'eth_coinbase' })).toBe(address)
  expect(transportFactory).toHaveBeenCalledOnce()
  await connector.disconnect()
  expect(tron.address).toBeNull()
  expect(events.map((e) => e.type)).toEqual(['connected', 'disconnected'])
})

it.each([0, 2])('signs ETH type %i with the actual payment preview', async (type) => {
  const confirm = vi.fn(async (_screen: TronPreview) => true)
  const { eth, events, commands } = setup({ confirm })
  const [from] = await eth.request({ method: 'eth_accounts' })
  const { raw } = await eth.request({
    method: 'eth_signTransaction',
    params: [{ ...tx, type, from, maxFeePerGas: tx.gasPrice, maxPriorityFeePerGas: '0x1' }],
  })
  const parsed = utils.parseTransaction(raw)
  expect(parsed.from).toBe(from)
  expect(parsed.type ?? 0).toBe(type)
  expect(parsed.hash).toBe(utils.keccak256(raw))
  expect(confirm).toHaveBeenCalledWith({
    payment: '1.0 ETH',
    receiver: recipient,
    fee: '0.000021 ETH',
  })
  expect(commands().slice(-2)).toEqual(['80510080', '80520000'])
  expect(events.map((e) => e.type)).toEqual(['connected', 'unresponsive', 'responsive'])
})

it('decodes the ERC-20 transfer preview from the SDK', async () => {
  const confirm = vi.fn(async (_screen: TronPreview) => true)
  const { eth } = setup({ confirm })
  const [from] = await eth.request({ method: 'eth_accounts' })
  const data =
    '0xa9059cbb' +
    utils.defaultAbiCoder.encode(['address', 'uint256'], [recipient, 99000000]).slice(2)
  const { raw } = await eth.request({
    method: 'eth_signTransaction',
    params: [{ ...tx, from, data, value: '0', to: '0xdac17f958d2ee523a2206206994597c13d831ec7' }],
  })
  expect(utils.parseTransaction(raw).from).toBe(from)
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ payment: '99.0 USDT', receiver: recipient }),
  )
})

it('reassembles a long UTF-8 personal_sign, signs hex and EIP-712 v4', async () => {
  const { eth, commands } = setup()
  const [from] = await eth.request({ method: 'eth_accounts' })
  const message = '支付授权'.repeat(60)
  const signature = await eth.request({ method: 'personal_sign', params: [message, from] })
  expect(utils.verifyMessage(message, signature)).toBe(from)
  expect(commands().slice(-5)).toEqual(['80540000', '80548000', '80548000', '80548080', '80550000'])
  const hex = '0x00ff0100'
  const signedHex = await eth.request({ method: 'personal_sign', params: [hex, from] })
  expect(utils.verifyMessage(utils.arrayify(hex), signedHex)).toBe(from)
  const domain = { name: 'Pay Protocol', chainId: 1 }
  const types = { Payment: [{ name: 'amount', type: 'uint256' }] }
  const payload = utils._TypedDataEncoder.getPayload(domain, types, { amount: '99000000' })
  const typed = await eth.request({
    method: 'eth_signTypedData_v4',
    params: [from, JSON.stringify(payload)],
  })
  expect(utils.verifyTypedData(domain, types, payload.message, typed)).toBe(from)
})

it('signs Tron transactions with both implicit and explicit previews and handles INS 83', async () => {
  const confirm = vi.fn(async (_screen: TronPreview) => true)
  const path = "m/44'/195'/2147483647'/0/2147483647"
  const { tron, commands } = setup({ confirm }, path)
  await tron.connect()
  expect(await tron.verifyAddressOnDevice()).toBe(tron.address)
  expect(commands()).toContain('80830000')
  expect(confirm).toHaveBeenCalledWith({ payment: 'Verify Address', receiver: tron.address })
  const to = 'TAzfL5gZtmuhNs2VaS1PmmGj4tZST9ToXU'
  const transaction = buildTronTransfer({ from: tron.address!, to, asset: 'TRX', amount: '2.5' })
  const signed = await tron.signTransaction(transaction)
  expect(recoverTronTransactionAddress(signed)).toBe(tron.address)
  expect(confirm).toHaveBeenCalledWith({ payment: '2.5 TRX', receiver: to, fee: undefined })
  const usdt = buildTronTransfer({ from: tron.address!, to, asset: 'USDT', amount: '99.00' })
  expect(recoverTronTransactionAddress(await tron.signTransaction(usdt))).toBe(tron.address)
  expect(confirm).toHaveBeenLastCalledWith({ payment: '99 USDT', receiver: to, fee: undefined })
  const preview = { payment: 'P'.repeat(48), receiver: 'R'.repeat(100), fee: 'F'.repeat(30) }
  const explicit = await tron.signTransaction(transaction, preview)
  expect(commands().slice(-2)).toEqual(['80810000', '80818080'])
  expect(confirm).toHaveBeenCalledWith(preview)
  expect(explicit.signature).toEqual(signed.signature)
  const blind = await tron.signTransaction({ raw_data_hex: 'abcd' })
  expect(recoverTronTransactionAddress(blind)).toBe(tron.address)
  expect(confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({ payment: 'Authorize Signature' }),
  )
})

it('keeps a pending manual confirmation exclusive until the user approves', async () => {
  let approve!: (ok: boolean) => void
  const pending = new Promise<boolean>((resolve) => {
    approve = resolve
  })
  const confirm = vi.fn(() => pending)
  const { eth, tron, events, commands } = setup({ confirm })
  await tron.connect()
  const approval = tron.signMessage('authorize')
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  const account = eth.request({ method: 'eth_accounts' })
  expect(events.map((event) => event.type)).toEqual(['connected', 'unresponsive'])
  expect(commands().at(-1)).toBe('80820000')
  approve(true)
  expect(verifyTronMessage('authorize', await approval, tron.address!)).toBe(true)
  await account
  expect(commands().slice(-3)).toEqual(['80810080', '00a40400', '80530000'])
  expect(events.at(-1)?.type).toBe('responsive')
})

const messages: [string, string, TronMessageOptions][] = [
  ['TIP-191 V2', '支付授权', { version: 2, includeLength: true }],
  ['legacy V2', '0x1234', { version: 2, includeLength: false }],
  ['V1 TRON', utils.id('payment'), { version: 1, header: 'TRON' }],
  ['V1 ETH', utils.id('payment'), { version: 1, header: 'ETH' }],
  ['TIP-712', utils.hexConcat([utils.id('domain'), utils.id('payment')]), { version: 3 }],
]
it.each(messages)('recovers and verifies %s', async (_, message, options) => {
  const { tron } = setup()
  await tron.connect()
  const signature = await tron.signMessage(message, options)
  expect(recoverTronMessageAddress(message, signature, options)).toBe(tron.address)
  expect(verifyTronMessage(message, signature, tron.address!, options)).toBe(true)
  expect(verifyTronMessage('changed', signature, tron.address!, options)).toBe(false)
})

it.each([
  ['legacy', 'APPLET_UPGRADE_REQUIRED'],
  ['missing', 'APPLET_NOT_INSTALLED'],
] as const)('reports %s Tron applet without disabling ETH', async (scenario, code) => {
  const { tron, eth, events } = setup({ scenario })
  await expect(tron.connect()).rejects.toMatchObject({ code })
  expect(events.at(-1)?.error?.code).toBe(code)
  expect(tron.connected).toBe(false)
  expect(await eth.request({ method: 'eth_accounts' })).toHaveLength(1)
})

it('returns 6940 on cancellation, propagates USER_REJECTED and releases the shared channel', async () => {
  const confirm = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true)
  const { eth, tron, events, log } = setup({ confirm })
  await tron.connect()
  await expect(tron.signMessage('reject')).rejects.toMatchObject({
    code: 'USER_REJECTED',
    statusCode: '6940',
  })
  expect(events.map((e) => e.type)).toEqual(['connected', 'unresponsive', 'responsive', 'error'])
  expect(log.mock.calls.at(-1)?.[1]).toBe('6940')
  const [from] = await eth.request({ method: 'eth_accounts' })
  await expect(
    eth.request({ method: 'personal_sign', params: ['reject', from] }),
  ).rejects.toMatchObject({ code: 4001 })
  expect(events.at(-1)?.error?.code).toBe('USER_REJECTED')
  expect(verifyTronMessage('accept', await tron.signMessage('accept'), tron.address!)).toBe(true)
})
