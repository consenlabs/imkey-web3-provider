import Prism from 'prismjs'
import 'prismjs/themes/prism-tomorrow.css'
import { Copy } from './ui'

const examples = [
  [
    'Ethereum · EIP-1193',
    `import { ImKeyProvider } from '@imkey/web3-provider'
import { utils } from 'ethers'

const provider = new ImKeyProvider({ chainId: 1 })
const [address] = await provider.request({ method: 'eth_requestAccounts' })
const message = 'Pay Protocol · Order #1001'
const signature = await provider.request({
  method: 'personal_sign',
  params: [utils.hexlify(utils.toUtf8Bytes(message)), address],
})
const verified = utils.verifyMessage(message, signature) === address`,
  ],
  [
    'Tron · Wallet Adapter',
    `import { ImKeyTronAdapter, recoverTronTransactionAddress } from '@imkey/web3-provider/tron'
import { TronWeb } from 'tronweb'

const client = new TronWeb({ fullHost: 'https://nile.trongrid.io' })
const wallet = new ImKeyTronAdapter()
async function pay(recipient) {
  await wallet.connect()
  const tx = await client.transactionBuilder.sendTrx(recipient, 1000000, wallet.address)
  const signed = await wallet.signTransaction(tx)
  if (recoverTronTransactionAddress(signed) !== wallet.address) throw Error('验签失败')
  if (window.confirm('广播到 Nile 测试网？')) {
    return client.trx.sendRawTransaction(signed)
  }
}`,
  ],
  [
    '多链 · 共享 WebUSB 连接',
    `import { createImKeyConnector } from '@imkey/web3-provider'

const connector = createImKeyConnector()
const dialog = document.createElement('dialog')
dialog.textContent = '请在 imKey 上核对并确认'
document.body.append(dialog)
const handleStatus = ({ type, error }) => {
  if (type === 'unresponsive' && !dialog.open) dialog.showModal()
  if (['responsive', 'error', 'disconnected'].includes(type)) dialog.close()
  if (error) console.error(error.code, error.message)
}
connector.on('deviceStatus', handleStatus)
try {
  const [eth] = await connector.eth.request({ method: 'eth_requestAccounts' })
  await connector.tron.connect()
  console.log(eth, connector.tron.address)
  // 在此调用两条链的签名方法
} finally {
  connector.off('deviceStatus', handleStatus)
  await connector.disconnect()
  dialog.remove()
}`,
  ],
]
export default function Guide() {
  return (
    <section className="grid min-w-0 gap-4">
      {examples.map(([name, code], i) => (
        <details className="card min-w-0" key={name} open={i === 0}>
          <summary className="cursor-pointer font-semibold">{name}</summary>
          <div className="mt-4 flex items-center justify-between">
            <span className="hint">
              JavaScript · {['ethers v5', 'TronWeb v6', 'imKey Connector'][i]}
            </span>
            <Copy value={code} />
          </div>
          <pre className="language-javascript !rounded-xl !text-[13px]">
            <code
              dangerouslySetInnerHTML={{
                __html: Prism.highlight(code, Prism.languages.javascript, 'javascript'),
              }}
            />
          </pre>
        </details>
      ))}
    </section>
  )
}
