import { expect } from 'chai'
import { IMKEY_ERROR_CODES, ImKeyError } from '../src/core/ImKeyError'
import { parseTronTx, sanitizePreview } from '../src/hw-app-tron/tronTxParser'

const recipient = 'THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq'
const recipientHex = '41547b45770ee4401494c9157e8263e7a133cbd88d'
const mainnet = '41a614f803b6fd780986a42c78ec9c7f77e6ded13c'
const usdc = 'TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8'
const nile = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
const args = recipientHex.slice(2).padStart(64, '0')
const transfer = 'a9059cbb' + args
const approve = '095ea7b3' + args
const amount = '12d687'.padStart(64, '0')

function tx(type: string, value: object) {
  return { raw_data_hex: '00', raw_data: { contract: [{ type, parameter: { value } }] } }
}

function trigger(contract_address: string, data: string, extra = {}) {
  return tx('TriggerSmartContract', { contract_address, data, ...extra })
}

function invalid(fn: () => unknown) {
  expect(fn).to.throw(ImKeyError).with.property('code', IMKEY_ERROR_CODES.INVALID_PARAMS)
}

describe('Tron transaction preview', () => {
  it('formats sun exactly and supports both visible and hex addresses', () => {
    for (const [amount, payment] of [
      [1, '0.000001 TRX'],
      [2_000_000, '2 TRX'],
      ['9007199254740993', '9007199254.740993 TRX'],
    ]) {
      for (const to_address of [recipient, recipientHex]) {
        expect(parseTronTx(tx('TransferContract', { amount, to_address }))).to.deep.equal({
          payment,
          receiver: recipient,
        })
      }
    }
  })

  it('rejects unsafe TRX amounts and invalid checksums', () => {
    for (const amount of [Number.MAX_SAFE_INTEGER + 1, 0.1, -1, '1e6', '']) {
      invalid(() => parseTronTx(tx('TransferContract', { amount, to_address: recipient })))
    }
    invalid(() =>
      parseTronTx(tx('TransferContract', { amount: 1, to_address: recipient.slice(0, -1) + 'a' })),
    )
  })

  it('recognizes USDT on mainnet and Nile and USDC on mainnet', () => {
    for (const contract of [mainnet.toUpperCase(), nile, usdc]) {
      expect(parseTronTx(trigger(contract, '0x' + transfer + amount))).to.deep.equal({
        payment: contract === usdc ? '1.234567 USDC' : '1.234567 USDT',
        receiver: recipient,
      })
    }
  })

  it('distinguishes approvals from transfers and shows max uint256 explicitly', () => {
    expect(parseTronTx(trigger(mainnet, approve + amount))).to.deep.equal({
      payment: 'Approve 1.234567 USDT',
      receiver: recipient,
    })
    expect(parseTronTx(trigger(mainnet, approve + 'f'.repeat(64))).payment).to.equal(
      'Approve MAX USDT',
    )
    invalid(() => parseTronTx(trigger(mainnet, transfer + 'f'.repeat(64))))
  })

  it('uses custom metadata keyed by Base58Check or hex and preserves full precision', () => {
    const transaction = trigger(recipient, transfer + '20000000000001'.padStart(64, '0'))
    expect(parseTronTx(transaction)).to.equal(null)
    for (const address of [recipient, '0x' + recipientHex.toUpperCase()]) {
      expect(
        parseTronTx(transaction, { [address]: { symbol: 'X', decimals: 18 } }).payment,
      ).to.equal('0.009007199254740993 X')
    }
    invalid(() => parseTronTx(transaction, { [recipient]: { symbol: 'X', decimals: -1 } }))
    invalid(() => parseTronTx(transaction, { [recipient]: { symbol: 'X\nY', decimals: 0 } }))
  })

  it('does not guess a payment from other methods, malformed data or multiple actions', () => {
    const multiple = trigger(mainnet, transfer + amount)
    multiple.raw_data.contract.push(multiple.raw_data.contract[0])
    for (const transaction of [
      tx('Other', {}),
      trigger(mainnet, 'deadbeef' + args + amount),
      trigger(mainnet, transfer + amount + 'ff'),
      trigger(mainnet, transfer),
      trigger(mainnet, transfer + amount, { call_value: 1 }),
      trigger(mainnet, transfer + amount, { call_token_value: 1 }),
      multiple,
    ])
      expect(parseTronTx(transaction)).to.equal(null)
  })

  it('sanitizes explicit preview fields to printable ASCII within firmware limits', () => {
    expect(
      sanitizePreview({ payment: ' 转账\x001\nTRX', receiver: ' A\x7fB ', fee: '\n' }),
    ).to.deep.equal({ payment: '1 TRX', receiver: 'A B' })
    expect(
      sanitizePreview({ payment: 'p'.repeat(49), receiver: 'r'.repeat(101), fee: 'f'.repeat(31) }),
    ).to.deep.equal({ payment: 'p'.repeat(48), receiver: 'r'.repeat(100), fee: 'f'.repeat(30) })
    invalid(() => sanitizePreview({ payment: '金额', receiver: recipient }))
    invalid(() => sanitizePreview({ payment: '1 TRX', receiver: ' ' }))
  })
})
