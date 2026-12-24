import { expect } from 'chai'
import { IMKEY_ERROR_CODES as Code, ImKeyError } from '../src/core/ImKeyError'
import { Tron, TronMessageOptions, TronOptions } from '../src/hw-app-tron/Tron'
import {
  base58ToHex,
  hashTronMessage,
  hexToBase58,
  recoverTronMessageAddress,
  recoverTronTransactionAddress,
  tronAddressFromPubkey,
  verifyTronMessage,
} from '../src/hw-app-tron/tronUtils'
import { RecordStore, Queue } from '../src/hw-transport-mocker/RecordStore'
import { createTransportReplayer } from '../src/hw-transport-mocker/createTransportReplayer'

// Fixed coin-tron address.rs and signer.rs test vectors, with synthetic chain code and SE trailer.
const addressKey =
  '04daac763b1b3492720e404c53d323baf29391996f7dd5fa27ef0d12f7d50d694700684a32ad97ff4c09bf9cf0b9d0ac7f0091d9c6cb8be9bb6a1106da557285d8'
const address = 'THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq'
const hexAddress = '41547b45770ee4401494c9157e8263e7a133cbd88d'
const coreKey =
  '047b5253c24ce2a293566f9e066051366cda5073e4a43b25f07c990d7c9ac0aab5d5817aa93876317bd32af1565fd8a5c996540eb14231c257feb01022587a9037'
const coreAddress = 'TY2uroBeZ5trA9QT96aEWj32XLkAAhQ9R2'
const mockKey =
  '041b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f70beaf8f588b541507fed6a642c5ab42dfdf8120a7f639de5122d47a69a8e8d1'
const mockAddress = 'TCNkawTmcQgYSU8nP8cHswT1QPjharxJr7'
const select = '00a4040008695f6b315f74727800'
const version = '312e302e35319000'
const path = '6d2f3434272f313935272f30272f302f30'
const xpub = '808200001500000111' + path + '00'
const trailer = 'ab'.repeat(32) + 'cd'.repeat(70) + '9000'
const ascii = (value: string) => Buffer.from(value, 'ascii').toString('hex')

function signingQueue(key: string, digest: string, sig: string, preview = ''): Queue {
  const payload = '00000120' + digest + '0211' + path + preview
  return [
    [select, version],
    [xpub, key + trailer],
    [
      '80810080' + (payload.length / 2).toString(16) + payload + '00',
      '41' + sig.slice(0, 128) + '00abcd9000',
    ],
  ]
}

async function rejects(promise: Promise<unknown>, code: Code) {
  const result = await promise.catch(error => error)
  expect(result).to.be.instanceOf(ImKeyError).and.have.property('code', code)
}

describe('Tron WebUSB replay', () => {
  let store: RecordStore
  function replay(queue: Queue, options?: TronOptions) {
    store = new RecordStore(queue)
    const Replayer = createTransportReplayer(store)
    return new Tron(new Replayer(), options)
  }
  afterEach(() => store?.ensureQueueEmpty())

  it('derives the coin-tron address and validates Base58Check', () => {
    expect(tronAddressFromPubkey(addressKey)).to.equal(address)
    expect(base58ToHex(address)).to.equal(hexAddress)
    expect(hexToBase58('0x' + hexAddress)).to.equal(address)
    expect(() => base58ToHex(address.slice(0, -1) + '1')).to.throw(ImKeyError)
    expect(() => hexToBase58('42' + hexAddress.slice(2))).to.throw(ImKeyError)
  })

  it('reads the applet version and uncompressed public key', async () => {
    const tron = replay([
      [select, version],
      [xpub, addressKey + trailer],
    ])
    expect(await tron.getAddress()).to.deep.equal({
      address,
      publicKey: addressKey,
      appletVersion: '1.0.51',
    })
  })

  it('uses a custom BIP44 path and registers the derived address on the device', async () => {
    const tron = replay([
      [select, version],
      ['808200001600000112' + ascii("m/44'/195'/2'/1/12") + '00', addressKey + trailer],
      ['808300002722' + ascii(address) + '0354525800', '9000'],
    ])
    expect(await tron.verifyAddressOnDevice("m/44'/195'/2'/1/12")).to.equal(address)
  })

  for (const [status, code] of [
    ['312e302e35309000', Code.APPLET_UPGRADE_REQUIRED],
    ['6a82', Code.APPLET_NOT_INSTALLED],
    ['6942', Code.APPLET_UPGRADE_REQUIRED],
    ['6985', Code.APPLET_UPGRADE_REQUIRED],
    ['6940', Code.USER_REJECTED],
  ] as const) {
    it('maps SELECT response ' + status, async () => {
      await rejects(replay([[select, status]]).getAddress(), code)
    })
  }

  for (const options of [{ minAppletVersion: '1.0.49' }, { skipVersionCheck: true }]) {
    it('accepts a debug override ' + JSON.stringify(options), async () => {
      const tron = replay(
        [
          [select, '312e302e35309000'],
          [xpub, addressKey + trailer],
        ],
        options,
      )
      expect((await tron.getAddress()).address).to.equal(address)
    })
  }

  it('rejects truncated public keys and prevents signing after account changes', async () => {
    await rejects(
      replay([
        [select, version],
        [xpub, '04019000'],
      ]).getAddress(),
      Code.COMMUNICATION_ERROR,
    )
    const tron = replay(
      [
        [select, version],
        [xpub, addressKey + trailer],
      ],
      { expectedAddress: coreAddress },
    )
    await rejects(tron.signMessage('hello'), Code.ADDRESS_MISMATCH)
  })

  it('signs the coin-tron raw TransferContract and displays the TRX amount and recipient', async () => {
    const raw =
      '0a0208312208b02efdc02638b61e40f083c3a7c92d5a65080112610a2d747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e5472616e73666572436f6e747261637412300a1541a1e81654258bf14f63feb2e8d1380075d45b0dac1215410b3e84ec677b3e63c99affcadb91a6b4e086798f186470a0bfbfa7c92d'
    const txID = 'dc74fc99076e7638067753c5c9c3aa61f9ce208707ef6940e4ab8a4944b5d69f'
    const sig =
      'c65b4bde808f7fcfab7b0ef9c1e3946c83311f8ac0a5e95be2d8b6d2400cfe8b5e24dc8f0883132513e422f2aaad8a4ecc14438eae84b2683eefa626e3adffc61c'
    const value = { amount: 100, to_address: '410b3e84ec677b3e63c99affcadb91a6b4e086798f' }
    const tx = {
      txID,
      raw_data_hex: raw,
      raw_data: { contract: [{ type: 'TransferContract', parameter: { value } }] },
    }
    const preview =
      '070a' + ascii('0.0001 TRX') + '0822' + ascii('TAzfL5gZtmuhNs2VaS1PmmGj4tZST9ToXU')
    const signed = await replay(signingQueue(coreKey, txID, sig, preview)).signTransaction(tx)
    expect(signed).to.deep.equal({ ...tx, signature: [sig] })
    expect(tx).not.to.have.property('signature')
    expect(recoverTronTransactionAddress(signed)).to.equal(coreAddress)
  })

  it('shows TRC-20 USDT transfer amount and Base58 recipient', async () => {
    const digest = '9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a'
    const sig =
      '75dfcc7b90192b7b017bd5a5a8579eef7b103d40e1a003a6999e346bdddaa53243b012ad4b738c60eab29305892760efb00976e040d0ce1ca788230062a4bf021c'
    const value = {
      contract_address: '41a614f803b6fd780986a42c78ec9c7f77e6ded13c',
      data: 'a9059cbb' + hexAddress.slice(2).padStart(64, '0') + 'f4240'.padStart(64, '0'),
    }
    const tx = {
      raw_data_hex: '01020304',
      raw_data: { contract: [{ type: 'TriggerSmartContract', parameter: { value } }] },
    }
    const preview = '0706' + ascii('1 USDT') + '0822' + ascii(address)
    const signed = await replay(signingQueue(mockKey, digest, sig, preview)).signTransaction(tx)
    expect(signed.signature).to.deep.equal([sig])
    expect(recoverTronTransactionAddress(signed)).to.equal(mockAddress)
  })

  const custom = {
    raw_data_hex: 'ff00',
    raw_data: {
      contract: [{ type: 'TriggerSmartContract', parameter: { value: { data: 'cafe' } } }],
    },
  }
  const digest = 'ea5dbf9596d187e9500f23e9a680109475341cf4e81f7e043f7d97152c10772f'
  const sig =
    '631d83d24ad4756414755a375fc56d82a9676faf3ddbb228b804ea2e4829b79a53c902a09447243d691242b9ef0b9e84d868198b9953e79200507f204980b1b61c'

  it('omits all preview TLVs for a custom contract', async () => {
    const signed = await replay(signingQueue(mockKey, digest, sig)).signTransaction(custom)
    expect(signed.signature).to.deep.equal([sig])
  })

  it('truncates explicit preview TLVs to 48/100/30 bytes', async () => {
    // A longer BIP44 account index brings the complete payload to 247 bytes.
    const customPath = "m/44'/195'/123456789'/1/0"
    const preview = '0730' + '41'.repeat(48) + '0864' + '42'.repeat(100) + '091e' + '43'.repeat(30)
    const payload = '00000120' + digest + '0219' + ascii(customPath) + preview
    const tron = replay(
      [
        [select, version],
        ['808200001d00000119' + ascii(customPath) + '00', mockKey + trailer],
        ['80810000f5' + payload.slice(0, 490) + '00', '9000'],
        ['8081808002434300', '41' + sig.slice(0, 128) + '009000'],
      ],
      { path: customPath },
    )
    const signed = await tron.signTransaction(custom, {
      payment: 'A'.repeat(50),
      receiver: 'B'.repeat(110),
      fee: 'C'.repeat(32),
    })
    expect(signed.signature).to.deep.equal([sig])
  })

  it('rejects malformed hex and mismatched transaction IDs before transport I/O', async () => {
    const tron = replay([])
    for (const raw_data_hex of ['abz0', 'abc', '']) {
      await rejects(tron.signTransaction({ raw_data_hex }), Code.INVALID_PARAMS)
    }
    await rejects(tron.signTransaction({ ...custom, txID: 'ff'.repeat(32) }), Code.INVALID_PARAMS)
  })

  it('uses UTF-8 byte lengths in TronWeb V2 and normalizes high-S signatures', async () => {
    const hash = '34cb8adf3b105bda7e930f7466eb978d754e41499944b1c4b065ea815d6a38cf'
    const r = '603360ea618c4b0bf76d6df9aa9b005a593622ea291e58acc4d76838a703cb9c'
    const highS = '8f8d96d5e7425e75a21df6d1373140569e74fb07ebcb5525afe738fbcf9dc6cd'
    const signature = await replay(signingQueue(mockKey, hash, r + highS)).signMessage('你好')
    expect(signature).to.equal(
      '0x' + r + '7072692a18bda18a5de2092ec8cebfa81c39e1dec37d4b160feb259100987a741c',
    )
    expect(verifyTronMessage('你好', signature, mockAddress)).to.equal(true)
    expect(verifyTronMessage('different', signature, mockAddress)).to.equal(false)
    expect(verifyTronMessage('你好', signature.slice(2, -2), mockAddress)).to.equal(false)
    expect(hashTronMessage('0xab')).to.deep.equal(hashTronMessage(Buffer.from('0xab')))
  })

  const vectors: [TronMessageOptions, string, string, string][] = [
    [
      { version: 1, header: 'TRON' },
      'hello world',
      '2b260ec73854abf6c236882e2843fd90165ddf6503df167e02670242d383e826',
      '8686cc3cf49e772d96d3a8147a59eb3df2659c172775f3611648bfbe7e3c48c11859b873d9d2185567a4f64a14fa38ce78dc385a7364af55109c5b6426e4c0f61b',
    ],
    [
      { version: 1, header: 'ETH' },
      'hello world',
      'b6ef93a738678b2450bf164db225c8acadb16146eb60fbc1111beb34a8c32940',
      'e14f6aab4b87af398917c8a0fd6d065029df9ecc01afbc4d789eefd6c2de1e243272d630992b470c2bbb7f52024280af9bbd2e62d96ecab333c91f527b059ffe1c',
    ],
    [
      { version: 2, includeLength: false },
      'hello world',
      'f22a44a72fc663ab1e242bd72022025ed7391935ce4763f616670ec376959a6e',
      'bca12bfcc9f0e23ff1d3567c4ef04ff83ac93346d6b3062d56922cc15b7669436c1aaa6a3f1ec4013545ba7d3bb79ab4b1125159d251a910f92ea198cbc469a21c',
    ],
    [
      { version: 3, header: 'TRON' },
      '0xf2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090fc52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e',
      'be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2',
      '90125790eae4cb484dbb7470f9a9aafcb95c166843ae319d9876399481e5d350738a86b971532c51b2cf74108e43b32a1ed8658031869471c0e0414fd5aa3cd81b',
    ],
  ]
  for (const [options, message, hash, signature] of vectors) {
    it('recovers the coin-tron signer for ' + JSON.stringify(options), async () => {
      const result = await replay(signingQueue(coreKey, hash, signature)).signMessage(
        message,
        options,
      )
      expect(result).to.equal('0x' + signature)
      expect(recoverTronMessageAddress(message, result, options)).to.equal(coreAddress)
      if (options.header === 'ETH')
        expect(
          verifyTronMessage(message, result, coreAddress, { version: 1, header: 'NONE' }),
        ).to.equal(true)
    })
  }

  it('rejects incorrect TIP-712 headers and lengths before transport I/O', async () => {
    const tron = replay([])
    for (const length of [0, 32, 63, 65]) {
      await rejects(
        tron.signMessage(Buffer.alloc(length), { version: 3, header: 'TRON' }),
        Code.INVALID_PARAMS,
      )
    }
    await rejects(
      tron.signMessage(Buffer.alloc(64), { version: 3, header: 'ETH' }),
      Code.INVALID_PARAMS,
    )
  })

  it('rejects a compact signature that cannot recover the supplied public key', async () => {
    await rejects(
      replay(signingQueue(addressKey, digest, sig)).signTransaction(custom),
      Code.ADDRESS_MISMATCH,
    )
  })
})
