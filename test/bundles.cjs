// Run after yarn build:rollup. Exercise the package export map as a consumer.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const pkg = require('../package.json')

const signature =
  '0x603360ea618c4b0bf76d6df9aa9b005a593622ea291e58acc4d76838a703cb9c' +
  '7072692a18bda18a5de2092ec8cebfa81c39e1dec37d4b160feb259100987a741c'

function verify(root, tron) {
  assert.equal(root.default, root.ImKeyProvider)
  assert.equal(tron.default, tron.ImKeyTronAdapter)
  const connector = root.createImKeyConnector()
  assert(connector.eth instanceof root.ImKeyProvider)
  assert.equal(connector.deviceManager, tron.ImKeyDeviceManager.getInstance())
  for (const api of [root, tron]) {
    assert.equal(api.recoverTronMessageAddress('你好', signature), 'TCNkawTmcQgYSU8nP8cHswT1QPjharxJr7')
    assert.equal(new api.TronApdu().selectApplet().toString('hex'), '00a4040008695f6b315f74727800')
  }
}

async function main() {
  verify(require(pkg.name), require(pkg.name + '/tron'))
  verify(await import(pkg.name), await import(pkg.name + '/tron'))

  // No ambient Node process, require, Buffer or external library globals.
  const browser = vm.createContext({ console, setTimeout, clearTimeout, crypto: globalThis.crypto })
  browser.window = browser.self = browser
  for (const key of ['./tron', '.']) {
    const files = pkg.exports[key]
    for (const file of [files.types, files.browser.import, files.browser.require]) {
      assert(fs.statSync(path.join(__dirname, '..', file)).size > 0)
    }
    const source = fs.readFileSync(path.join(__dirname, '..', files.browser.require), 'utf8')
    vm.runInContext(source, browser)
  }
  verify(browser['imkey-web3-provider'], browser['imkey-tron'])
  console.log('CJS, ESM, UMD and declaration entry points passed')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
