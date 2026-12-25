import { useState, useMemo } from 'react'
import {
  ArrowRight,
  Check,
  CircleCheck,
  CreditCard,
  LockKeyhole,
  Monitor,
  Pencil,
  ShieldCheck,
  ChevronDown,
  Usb,
} from 'lucide-react'
import { parseTronTx, type TronPreview } from '@imkey/web3-provider'
import { Coin, Copy, Result } from './ui'
import { buildEthTransfer, previewEth, signEth } from './eth'
import { buildTronTransfer, signTron } from './tron'
import type { useStudio } from './session'
import { Device } from './Device'

const recipients = {
  ETH: '0x1234567890123456789012345678901234567890',
  TRX: 'THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq',
}
type Chain = keyof typeof recipients

export default function Checkout({ studio }: { studio: ReturnType<typeof useStudio> }) {
  const {
    connect,
    checkoutProvider,
    props: { busy, ethAddress, connector, run, simulated },
  } = studio
  const [chain, setChain] = useState<Chain>('ETH')
  const [native, setNative] = useState(false)
  const [amount, setAmount] = useState('99.00')
  const [addresses, setAddresses] = useState(recipients)
  const [signed, setSigned] = useState<Record<string, string>>()
  const eth = chain === 'ETH'
  const asset = native ? chain : 'USDT'
  const from = eth ? ethAddress : connector.tron.address
  const to = addresses[chain]
  const details = useMemo<TronPreview | undefined>(() => {
    // A valid placeholder lets us preview the order before connecting.
    // Never use it for a signature.
    const input = { from: from || recipients[chain], amount, to }
    try {
      return eth
        ? previewEth(buildEthTransfer({ ...input, asset: native ? 'ETH' : 'USDT' }))
        : (parseTronTx(buildTronTransfer({ ...input, asset: native ? 'TRX' : 'USDT' })) ??
            undefined)
    } catch {
      return undefined
    }
  }, [from, chain, to, amount, native, eth])
  const verified = signed && signed.from === from
  function sign() {
    if (!from || !details) return
    setSigned(undefined)
    void run(
      eth ? 'eth_signTransaction' : 'tron.signTransaction',
      async () => {
        const result = eth
          ? await signEth(
              checkoutProvider,
              buildEthTransfer({ to, amount, from, asset: native ? 'ETH' : 'USDT' }),
            )
          : await signTron(
              connector.tron,
              buildTronTransfer({ to, amount, from, asset: native ? 'TRX' : 'USDT' }),
            )
        setSigned(result)
      },
      amount + ' ' + asset + ' → ' + to,
      { confirmOnDevice: true },
    )
  }
  function select(network: Chain, isNative: boolean) {
    setChain(network)
    setNative(isNative)
    setSigned(undefined)
    if (isNative !== native || (native && network !== chain))
      setAmount(isNative ? (network === 'ETH' ? '0.03' : '300.00') : '99.00')
  }
  return (
    <div className="checkout">
      <section className="card min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <svg width="29" height="29" viewBox="0 0 32 32" fill="none" aria-hidden="true">
              <path
                d="m2 28 7-24h12c13 0 10 17-1 17h-7l2-7h5c3 0 4-4 0-4h-6L9 28z"
                fill="#1469ff"
              />
              <path d="m12 28 1.6-5.4H20c8 0 11-7 10-12 5 8-2 17.4-10 17.4z" fill="#58b7ff" />
            </svg>
            Pay Protocol
          </h2>
          <span className="font-mono text-xs text-slate-500">#PP-1001</span>
        </div>
        <div className="my-5 flex items-center gap-3 border-y py-5">
          <div className="product">
            <Device />
          </div>
          <div>
            <h3 className="font-semibold">imKey Pro Hardware Wallet</h3>
            <p className="mt-1 text-xs text-slate-500">硬件钱包 · 黑色 × 1</p>
          </div>
        </div>
        <fieldset
          disabled={busy}
          className="grid min-w-0 gap-5"
          onChange={() => setSigned(undefined)}
        >
          <div>
            <div className="mb-2.5 font-medium">支付网络</div>
            <div className="grid grid-cols-2 gap-3">
              {(['ETH', 'TRX'] as const).map((network) => (
                <button
                  key={network}
                  className="network"
                  aria-pressed={chain === network}
                  onClick={() => select(network, native)}
                >
                  <Coin coin={network} size={32} />
                  <div className="min-w-0 text-left">
                    <b>{network === 'ETH' ? 'Ethereum' : 'Tron'}</b>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {native ? network : network === 'ETH' ? 'ERC-20' : 'TRC-20'}
                    </div>
                  </div>
                  {network === chain ? (
                    <CircleCheck size={18} fill="#1469ff" className="ml-auto shrink-0 text-white" />
                  ) : (
                    <span className="ml-auto h-4 w-4 shrink-0 rounded-full border border-slate-300" />
                  )}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="quantity" className="mb-2 flex items-center gap-1.5 font-medium">
              支付金额 <Pencil className="text-slate-400" size={12} />
            </label>
            <div className="amount">
              <input
                id="quantity"
                value={amount}
                inputMode="decimal"
                onChange={(e) => setAmount(e.target.value)}
              />
              <div className="relative flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 font-semibold">
                <Coin coin={asset} size={21} />
                {asset}
                <ChevronDown size={14} />
                <select
                  aria-label="支付币种"
                  className="absolute inset-0 h-full cursor-pointer opacity-0"
                  value={asset}
                  onChange={(e) => select(chain, e.target.value !== 'USDT')}
                >
                  <option>USDT</option>
                  <option>{chain}</option>
                </select>
              </div>
            </div>
          </div>
          <div>
            <label htmlFor="merchant" className="mb-2 block font-medium">
              收款地址
            </label>
            <div className="relative">
              <input
                className="!pr-10 font-mono !text-[13px]"
                spellCheck={false}
                id="merchant"
                value={to}
                onChange={(e) => setAddresses({ ...addresses, [chain]: e.target.value.trim() })}
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2">
                <Copy value={to} />
              </div>
            </div>
          </div>
          {!details && (
            <p className="text-sm text-rose-700">请核对金额、精度和当前网络收款地址。</p>
          )}
          {eth && !native && /^0x0/i.test(to) && (
            <p className="warning">设备会省略代币收款地址前导零，请核对完整地址。</p>
          )}
          {!simulated && eth && (
            <p className="warning">
              将签署 Ethereum 主网交易。签名可能被他人广播，请仅用无资金测试账户。
            </p>
          )}
          <button
            className="btn btn-primary !py-3.5 !text-[15px]"
            disabled={!details}
            onClick={() =>
              from ? sign() : void connect(connector.deviceManager.transport ? chain : undefined)
            }
          >
            {!from ? <Usb size={18} /> : <CreditCard size={18} />}
            {!from ? '连接 imKey' : verified ? '重新签名' : '确认并签名'}
            <ArrowRight size={17} />
          </button>
        </fieldset>
        <p className="hint mt-3 flex items-center justify-center gap-1.5">
          <LockKeyhole size={13} />
          仅签名与本地验证，不发起广播
        </p>
      </section>
      <section className="card min-w-0">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="section-title">
            <Monitor className="text-brand" size={19} />
            设备屏幕预览
          </h2>
          <span className={'status ' + (verified ? 'success' : from ? 'pending' : '')}>
            {verified ? '已验签' : from ? '待签名' : '待连接'}
          </span>
        </div>
        <div className="stage">
          <div className="orbit" />
          <Device details={details} />
        </div>
        <dl className="mt-4 grid gap-3 text-[13px]">
          {Object.entries({
            Payment: details?.payment,
            To: details?.receiver,
            Fee: details?.fee || (!eth ? '由 Tron 网络结算' : undefined),
          }).map(([key, value]) => (
            <div className="flex items-center justify-between gap-4" key={key}>
              <dt className="text-slate-500">{key}</dt>
              <dd className="flex min-w-0 items-center gap-1 text-right font-mono text-xs font-medium">
                <span className="break-all">{value || '—'}</span>
                {key === 'To' && value && <Copy value={value} />}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 border-t pt-5">
          <h3 className="mb-4 font-semibold">签名流程</h3>
          <ol className="steps">
            {['连接设备', '硬件确认', '本地验签'].map((name, i) => (
              <li
                className={
                  verified || (!i && from) ? 'done' : i === Number(!!from) ? 'current' : ''
                }
                key={name}
              >
                <span>{verified || (!i && from) ? <Check size={14} /> : i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
          <div className="mt-5 flex items-start gap-2 text-xs leading-5 text-slate-500">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-brand" />
            {from ? (
              <span className="min-w-0">
                付款账户 <span className="break-all font-mono">{from}</span> <Copy value={from} />
              </span>
            ) : (
              '一次连接即可在 Ethereum 和 Tron 间切换，无需重复授权。'
            )}
          </div>
        </div>
      </section>
      {verified && (
        <div className="col-span-full min-w-0">
          <Result fields={signed} verified />
        </div>
      )}
    </div>
  )
}
