import { expect } from 'chai'
import { ImKeyError } from '../src/core/ImKeyError'
import { TronApdu } from '../src/hw-app-tron/TronApdu'

describe('TronApdu (coink1 WebUSB)', () => {
  const apdu = new TronApdu()
  it('selects i_k1_trx and sends empty binding and path TLVs', () => {
    expect(apdu.selectApplet().toString('hex')).to.equal('00a4040008695f6b315f74727800')
    expect(apdu.getXPub().toString('hex')).to.equal(
      '8082000015000001116d2f3434272f313935272f30272f302f3000',
    )
  })

  it('registers the ASCII Base58Check address followed by the TRX label', () => {
    const address = 'THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq'
    expect(apdu.registerAddress(address).toString('hex')).to.equal(
      '80830000272254486675534456527653736a4e44504664476a4d5531394861344b663761636f74710354525800',
    )
  })

  it('marks a single 245-byte packet as final', () => {
    const packets = apdu.sign(Buffer.alloc(245, 0xab))
    expect(packets.map(p => p.toString('hex'))).to.deep.equal([
      '80810080f5' + 'ab'.repeat(245) + '00',
    ])
  })

  it('splits at 245 bytes and sets P1/P2 independently up to the 400-byte buffer', () => {
    for (const extra of [1, 155]) {
      const data = Buffer.concat([Buffer.alloc(245, 0xab), Buffer.alloc(extra, 0xcd)])
      expect(apdu.sign(data).map(p => p.toString('hex'))).to.deep.equal([
        '80810000f5' + 'ab'.repeat(245) + '00',
        '80818080' + (extra === 1 ? '01' : '9b') + 'cd'.repeat(extra) + '00',
      ])
    }
    expect(() => apdu.sign(Buffer.alloc(401))).to.throw(ImKeyError)
    expect(() => apdu.sign(Buffer.alloc(0))).to.throw(ImKeyError)
  })

  it('rejects invalid path, digest and empty payment before encoding', () => {
    for (const path of ["m/44'/195'/0'/0/-1", "m/44'/195'/0'/0/2147483648", 'abc']) {
      expect(() => apdu.getXPub(path)).to.throw(ImKeyError)
    }
    expect(() => apdu.signPayload(Buffer.alloc(31))).to.throw(ImKeyError)
    expect(() =>
      apdu.signPayload(Buffer.alloc(32), undefined, { payment: '\0', receiver: 'A' }),
    ).to.throw(ImKeyError)
  })
})
