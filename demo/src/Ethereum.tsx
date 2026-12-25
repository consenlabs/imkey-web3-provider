import { useEffect, useState } from 'react'
import { Braces, FileSignature, Layers, RefreshCw, Send, Wallet } from 'lucide-react'
import { Copy, Result, Value, type StudioProps } from './ui'
import {
  buildEthTransfer,
  checkRPC,
  networkParams,
  paymentExample,
  previewEth,
  readBalances,
  recommendedRPC,
  signEth,
  signEthMessage,
  syncTransaction,
  tokens,
  type Asset,
  type Balances,
} from './eth'

const chains = { '0x1': 'Ethereum Mainnet', '0xaa36a7': 'Sepolia' }
const methods = [
  'eth_requestAccounts',
  'eth_accounts',
  'eth_coinbase',
  'eth_getChainId',
  'enable()',
]
const sections = ['交易签名', 'personal_sign', 'EIP-712'] as const
const recipient = '0x1234567890123456789012345678901234567890'
type Network = { chainId: number; rpc: string; input: string }

export default function Ethereum(props: StudioProps) {
  const {
    connector: { eth },
    ethAddress,
    busy,
    run,
  } = props
  const [section, setSection] = useState<(typeof sections)[number]>('交易签名')
  const [preset, setPreset] = useState('0x1')
  const [custom, setCustom] = useState('0x539')
  const [rpc, setRPC] = useState('')
  const [network, setNetwork] = useState<Network>({ chainId: 1, rpc: '', input: '' })
  const [response, setResponse] = useState({ label: '', value: '' })
  useEffect(() => {
    if (!ethAddress) setResponse({ label: '', value: '' })
  }, [ethAddress])
  const id = preset === 'custom' ? custom : preset
  const synced = network.chainId === Number(id) && network.input === rpc.trim()
  const active = '0x' + network.chainId.toString(16)

  function applyNetwork() {
    void run(
      'wallet_addEthereumChain → wallet_switchEthereumChain',
      async () => {
        const config = networkParams(id, rpc)
        const input = rpc.trim()
        const next = { chainId: Number(config.chainId), rpc: input ? config.rpcUrls[0] : '', input }
        if (next.rpc) await checkRPC(next)
        // This provider also activates the chain on registration.
        await eth.request({ method: 'wallet_addEthereumChain', params: [config] })
        setNetwork(next)
        await eth.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: config.chainId }],
        })
        setResponse({ label: 'chainChanged', value: config.chainId })
      },
      id + (rpc.trim() ? ' · RPC' : ' · offline'),
    )
  }

  function query(method: string) {
    void run(
      method,
      async () => {
        setResponse({ label: '', value: '' })
        const result = method === 'enable()' ? await eth.enable() : await eth.request({ method })
        setResponse({
          label: method,
          value: typeof result === 'string' ? result : JSON.stringify(result),
        })
      },
      active,
    )
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <div className="grid min-w-0 gap-5">
        <section className="card space-y-4">
          <h2 className="section-title">
            <Wallet size={19} className="text-brand" />
            账户与连接
          </h2>
          {ethAddress && <Value label="Ethereum" value={ethAddress} />}
          <div className="actions">
            {methods.map((method) => (
              <button
                key={method}
                className={`btn font-mono !text-xs ${method === 'eth_requestAccounts' ? 'btn-primary' : ''}`}
                disabled={busy || (method === 'enable()' && (!synced || !network.rpc))}
                onClick={() => query(method)}
              >
                {method}
              </button>
            ))}
          </div>
          <p className="hint">
            enable() 会请求 eth_chainId，需先配置 RPC。其余账户接口和签名均支持离线使用。
          </p>
          {response.label && <Value {...response} />}
        </section>
        <fieldset className="card min-w-0 space-y-4" disabled={busy}>
          <h2 className="section-title">
            <Layers size={19} className="text-brand" />
            网络设置
          </h2>
          <p className="notice">
            当前网络 · {chains[active as keyof typeof chains] ?? '自定义'} · {active} ·{' '}
            {network.rpc ? 'RPC 已验证' : '离线'}
          </p>
          <label className="field">
            网络
            <select
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value)
                setRPC('')
              }}
            >
              {Object.entries(chains).map(([value, name]) => (
                <option key={value} value={value}>
                  {name} · {value}
                </option>
              ))}
              <option value="custom">自定义网络</option>
            </select>
          </label>
          {preset === 'custom' && (
            <label className="field">
              Chain ID
              <input
                className="font-mono"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
              />
            </label>
          )}
          <label className="field">
            RPC URL（选填）
            <input
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="留空使用离线签名"
              value={rpc}
              onChange={(e) => setRPC(e.target.value)}
            />
          </label>
          <div className="actions">
            {recommendedRPC[preset] && (
              <button className="btn flex-1" onClick={() => setRPC(recommendedRPC[preset])}>
                填入推荐节点
              </button>
            )}
            <button className="btn flex-1" onClick={() => setRPC('')} disabled={!rpc}>
              清空 RPC
            </button>
          </div>
          <p className="hint">支持 HTTPS、本地 HTTP 或 /rpc/… 同源路径。留空并应用可离线签名。</p>
          <button className="btn w-full" onClick={applyNetwork}>
            添加并切换网络
          </button>
          <p className="hint break-words font-mono">
            wallet_addEthereumChain → wallet_switchEthereumChain
          </p>
          {!synced && <p className="warning">新设置尚未应用，请先切换网络。</p>}
        </fieldset>
      </div>
      <section className="card min-w-0 space-y-5">
        <h2 className="section-title">
          <FileSignature size={19} className="text-brand" />
          EIP-1193 签名验证
        </h2>
        <div className="flex rounded-xl bg-slate-100 p-1">
          {sections.map((name) => (
            <button
              key={name}
              disabled={busy}
              aria-pressed={section === name}
              className={`flex-1 rounded-lg py-2.5 text-xs font-semibold sm:text-sm ${section === name ? 'bg-white text-brand shadow-sm' : 'text-slate-600'}`}
              onClick={() => setSection(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {!ethAddress && (
          <p className="notice">请先连接 imKey 或点击 eth_requestAccounts 获取账户。</p>
        )}
        <fieldset className="min-w-0" disabled={busy || !synced} key={active + network.rpc}>
          {section === '交易签名' ? (
            <Transaction {...props} network={network} />
          ) : (
            <Message
              key={section}
              {...props}
              chainId={network.chainId}
              typed={section === 'EIP-712'}
            />
          )}
        </fieldset>
      </section>
    </div>
  )
}

function Transaction({
  connector: { eth },
  ethAddress,
  run,
  simulated,
  network,
}: StudioProps & { network: Network }) {
  const [asset, setAsset] = useState<Asset>('ETH')
  const [type, setType] = useState<'0' | '2'>('2')
  const [fields, setFields] = useState({
    to: recipient,
    amount: '0.01',
    gas: '21000',
    nonce: '0',
    gasPrice: '20',
    maxFee: '25',
    priority: '1.5',
    data: '0x12345678',
    contract: '',
    decimals: '6',
  })
  const [result, setSigned] = useState<Record<string, string>>()
  const signed = result?.from === ethAddress ? result : undefined
  const [hash, setHash] = useState('')
  const [balances, setBalances] = useState<Balances>()
  const [syncWarning, setSyncWarning] = useState('')
  useEffect(() => {
    setSigned(undefined)
    setHash('')
    setBalances(undefined)
    setSyncWarning('')
  }, [ethAddress])

  const presetToken = asset === 'USDT' || asset === 'USDC'
  const customToken = asset === 'ERC20'
  const token = presetToken || customToken
  const sampleOnly = presetToken && network.chainId !== 1
  const symbol = customToken ? balances?.symbol || 'ERC-20' : presetToken ? asset : 'ETH'
  const explorer =
    network.chainId === 1
      ? 'https://etherscan.io'
      : network.chainId === 11155111
        ? 'https://sepolia.etherscan.io'
        : ''
  const canQuery = !!ethAddress && !!network.rpc && !sampleOnly
  const params = { ...fields, from: ethAddress, chainId: network.chainId, type, asset }
  const summary = `${fields.amount} ${symbol} → ${fields.to} · Type ${type} · Chain ${network.chainId}`
  const data = (() => {
    if (!token) return fields.data
    try {
      return buildEthTransfer({ ...params, from: ethAddress || recipient }).data
    } catch {
      return ''
    }
  })()

  function input(name: keyof typeof fields, label: string) {
    return (
      <div className="field min-w-0">
        <div className="flex items-center justify-between">
          <label className="break-all" htmlFor={'eth-' + name}>
            {label}
          </label>
          {name === 'to' && <Copy value={fields.to} />}
        </div>
        <input
          id={'eth-' + name}
          className="font-mono"
          value={fields[name]}
          spellCheck={false}
          onChange={(e) => {
            if (name === 'contract' || name === 'decimals') setBalances(undefined)
            setFields({
              ...fields,
              ...(name === 'contract' && { decimals: '6' }),
              [name]: e.target.value,
            })
          }}
        />
      </div>
    )
  }

  function clearSignature() {
    setSigned(undefined)
    setHash('')
  }

  function queryBalances() {
    void run('eth_getBalance' + (token ? ' + eth_call' : ''), async () => {
      setBalances(undefined)
      const next = await readBalances(network.rpc, params)
      if (customToken && next.decimals && next.decimals !== fields.decimals) {
        clearSignature()
        setSyncWarning('')
        setFields({ ...fields, decimals: next.decimals })
      }
      setBalances(next)
    })
  }

  function sync() {
    void run(
      '同步 Nonce & Gas',
      async () => {
        const quote = await syncTransaction(network.rpc, params)
        clearSignature()
        setSyncWarning(quote.warning || '')
        setFields({ ...fields, ...quote.fields })
      },
      summary,
    )
  }

  function sign() {
    void run(
      'eth_signTransaction',
      async () => {
        clearSignature()
        setSigned(await signEth(eth, buildEthTransfer(params)))
      },
      summary,
      { confirmOnDevice: true },
    )
  }

  function broadcast() {
    if (!signed || !network.rpc || sampleOnly) return
    const tx = buildEthTransfer(params)
    const { payment, fee } = previewEth(tx)
    const amount = customToken
      ? `${fields.amount} ${symbol} · 精度 ${fields.decimals}\n合约 ${tx.to}\n收款人`
      : payment
    if (
      !window.confirm(
        `将再次请求硬件签名并立即广播。\nChain ID ${network.chainId} · ${new URL(network.rpc).host}\n${amount} → ${fields.to}\n最高费用 ${fee}\n确认发送？`,
      )
    )
      return
    void run(
      'eth_sendTransaction',
      async () => {
        await checkRPC(network)
        setHash(await eth.request({ method: 'eth_sendTransaction', params: [tx] }))
      },
      summary,
      { confirmOnDevice: true },
    )
  }

  return (
    <div
      className="space-y-4"
      onChange={() => {
        clearSignature()
        setSyncWarning('')
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="field">
          转账类型
          <select
            value={asset}
            onChange={(e) => {
              const next = e.target.value as Asset
              setAsset(next)
              setBalances(undefined)
              setFields({
                ...fields,
                amount: next === 'ETH' ? '0.01' : next === 'Data' ? '0' : '99',
                gas: next === 'ETH' ? '21000' : '80000',
                to: recipient,
              })
            }}
          >
            <option value="ETH">ETH 原生转账</option>
            {network.chainId !== 1 && <option value="ERC20">ERC-20 · 自定义代币</option>}
            <option value="USDT">ERC-20 · USDT</option>
            <option value="USDC">ERC-20 · USDC</option>
            <option value="Data">自定义合约 Data</option>
          </select>
        </label>
        <label className="field">
          交易格式
          <select value={type} onChange={(e) => setType(e.target.value as '0' | '2')}>
            <option value="2">EIP-1559 · Type 2</option>
            <option value="0">Legacy · Type 0</option>
          </select>
        </label>
      </div>
      {presetToken && <Value label={asset + ' · Mainnet 合约'} value={tokens[asset]} />}
      {sampleOnly && (
        <p className="warning">代币模板使用以太坊主网地址。在此网络仅用于签名测试，已禁用广播。</p>
      )}
      {customToken && (
        <>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem]">
            {input('contract', 'ERC-20 合约地址')}
            {input('decimals', '精度 · Decimals')}
          </div>
          <p className="hint">
            查询余额时自动读取代币符号和精度。若读取失败，请手动核对精度，默认 6 位。
          </p>
        </>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-slate-50 p-3">
        <div className="min-w-0 flex-1 space-y-1" aria-live="polite">
          <p className="hint">账户余额 · Latest</p>
          {balances ? (
            <div className="flex flex-wrap gap-x-4 break-all font-mono text-sm font-semibold">
              <span>{balances.eth} ETH</span>
              {balances.token && (
                <span>
                  {balances.token} {symbol}
                </span>
              )}
            </div>
          ) : (
            <p className="hint">
              {sampleOnly
                ? '请选择自定义代币查询余额'
                : canQuery
                  ? '点击查询当前链上余额'
                  : '需连接账户并应用有效 RPC'}
            </p>
          )}
        </div>
        <button className="btn" disabled={!canQuery} onClick={queryBalances}>
          <RefreshCw size={14} />
          {balances ? '刷新余额' : '查询余额'}
        </button>
      </div>
      {balances?.warning && <p className="warning">{balances.warning}</p>}
      {input('to', asset === 'Data' ? 'To · 合约地址' : 'To · 收款地址')}
      {presetToken && /^0x0/i.test(fields.to) && (
        <p className="warning">设备省略代币收款地址的前导零，请核对完整地址。</p>
      )}
      <div className="grid grid-cols-2 gap-4">
        {input('amount', 'Value · ' + symbol)}
        {input('nonce', 'Nonce')}
      </div>
      <div className={`grid grid-cols-2 gap-4 ${type === '2' ? 'sm:grid-cols-3' : ''}`}>
        {input('gas', 'Gas Limit')}
        {type === '0' ? (
          input('gasPrice', 'Gas Price · Gwei')
        ) : (
          <>
            {input('maxFee', 'Max Fee · Gwei')}
            {input('priority', 'Priority Fee · Gwei')}
          </>
        )}
      </div>
      <button className="btn w-full" disabled={!canQuery} onClick={sync}>
        <RefreshCw size={15} />
        同步 Nonce &amp; Gas
      </button>
      {syncWarning && (
        <p className="warning" role="status">
          {syncWarning}
        </p>
      )}
      {customToken && (
        <p className="warning">
          设备仅显示合约地址和 0 ETH。请独立核对精度、代币金额、收款地址与 Data。
        </p>
      )}
      {token && data && <Value label="Data · transfer(address,uint256)" value={data} />}
      {asset === 'Data' && (
        <>
          <div className="flex items-center justify-between text-sm font-medium">
            <label htmlFor="eth-data">Data · Hex</label>
            <Copy value={data} />
          </div>
          <textarea
            id="eth-data"
            className="font-mono"
            rows={3}
            spellCheck={false}
            value={data}
            onChange={(e) => setFields({ ...fields, data: e.target.value })}
          />
          <p className="warning">
            设备仅显示合约地址和 ETH 金额，无法解析任意 Data。请独立核对调用内容。
          </p>
        </>
      )}
      <button disabled={!ethAddress} className="btn btn-primary w-full flex-wrap" onClick={sign}>
        <FileSignature size={16} />
        硬件签名 <span className="font-mono text-xs">eth_signTransaction</span>
      </button>
      {signed && <Result fields={signed} verified />}
      <div className="space-y-2 border-t border-slate-100 pt-4">
        <button
          className="btn w-full flex-wrap"
          disabled={
            !signed || !network.rpc || sampleOnly || !!hash || (simulated && network.chainId === 1)
          }
          onClick={broadcast}
        >
          <Send size={15} />
          签名并广播 <span className="font-mono text-xs">eth_sendTransaction</span>
        </button>
        <p className="hint">
          需有效 RPC 和本次验签通过。广播时将重新签名，请核对 Nonce 和费用。
          {simulated && '模拟器禁用以太坊主网广播。'}
        </p>
        {hash && <Value label="已提交 · txHash" value={hash} />}
        {hash && explorer && (
          <a
            className="inline-block text-sm font-medium text-brand hover:underline"
            href={explorer + '/tx/' + encodeURIComponent(hash)}
            target="_blank"
            rel="noopener noreferrer"
          >
            在 Etherscan 查看交易 ↗
          </a>
        )}
      </div>
    </div>
  )
}

function Message({
  connector: { eth },
  ethAddress,
  run,
  typed,
  chainId,
}: StudioProps & { typed: boolean; chainId: number }) {
  const [mode, setMode] = useState<'UTF-8' | 'Hex'>('UTF-8')
  const [content, setContent] = useState(
    typed ? paymentExample(chainId) : 'Pay Protocol · Confirm order PP-1001',
  )
  const [signed, setSigned] = useState<Record<string, string>>()
  useEffect(() => setSigned(undefined), [ethAddress])
  const method = typed ? 'eth_signTypedData_v4' : 'personal_sign'

  function sign() {
    void run(
      method,
      async () => {
        setSigned(undefined)
        setSigned(await signEthMessage(eth, ethAddress, typed ? 'EIP-712' : mode, content))
      },
      (typed ? 'EIP-712' : mode) + ' · ' + content.length + ' chars',
      { confirmOnDevice: true },
    )
  }

  return (
    <div className="space-y-4">
      {!typed && (
        <label className="field">
          消息编码
          <select
            value={mode}
            onChange={(e) => {
              const next = e.target.value as typeof mode
              setMode(next)
              setContent(next === 'Hex' ? '0x696d4b6579' : 'Pay Protocol · Confirm order PP-1001')
              setSigned(undefined)
            }}
          >
            <option>UTF-8</option>
            <option>Hex</option>
          </select>
        </label>
      )}
      <div className="flex items-center justify-between text-sm font-medium">
        <label htmlFor="eth-message">{typed ? 'Pay Protocol 支付授权 · JSON' : '消息内容'}</label>
        <Copy value={content} />
      </div>
      <textarea
        id="eth-message"
        className="font-mono !text-xs !leading-5"
        rows={typed ? 16 : 6}
        value={content}
        spellCheck={false}
        onChange={(e) => {
          setContent(e.target.value)
          setSigned(undefined)
        }}
      />
      <p className="hint">请先核对完整内容。设备将提示 Authorize Signature。</p>
      <button className="btn btn-primary w-full flex-wrap" disabled={!ethAddress} onClick={sign}>
        <Braces size={16} />
        硬件签名 <span className="font-mono text-xs">{method}</span>
      </button>
      {signed?.from === ethAddress && <Result verified fields={signed} />}
    </div>
  )
}
