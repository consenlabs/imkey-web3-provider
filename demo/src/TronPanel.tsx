import { useState } from 'react'
import { Fingerprint, FileSignature, Globe2, Radio, RefreshCw, WalletCards } from 'lucide-react'
import {
  base58ToHex,
  hashTronTransaction,
  parseTronTx,
  sanitizePreview,
  type TronMessageOptions,
  type TronPreview,
  type TronTransaction,
} from '@imkey/web3-provider'
import {
  broadcast,
  buildTronTransfer,
  createOnline,
  explorers,
  hosts,
  readTronBalance,
  signTron,
  signTronMessage,
  tokens,
  tronHost,
  type Asset,
  type Network,
  type TronBalance,
} from './tron'
import { Copy, Result, Value, type StudioProps } from './ui'

const recipient = 'THfuSDVRvSsjNDPFdGjMU19Ha4Kf7acotq'
const modes: Record<string, TronMessageOptions> = {
  'TIP-191 V2 · TronWeb': { version: 2, includeLength: true },
  'V2 Legacy · coin-tron': { version: 2, includeLength: false },
  'V1 · TRON': { version: 1, header: 'TRON' },
  'V1 · ETH': { version: 1, header: 'ETH' },
  'TIP-712': { version: 3 },
}
const hashes =
  '0xf2cee375fa42b42143804025fc449deafd50cc031ca257e0b194a650a912090fc52c0ee5d84264471806290a3f2c4cecfc5490626bf912d01f240d7a274b371e'
type Props = Pick<StudioProps, 'connector' | 'run'> & { ready: boolean }
type NodeProps = { network: Network; host: string; apiKey: string }

function Balance({
  network,
  host,
  apiKey,
  account,
  run,
}: NodeProps & Pick<Props, 'run'> & { account: string }) {
  const [asset, setAsset] = useState<Asset>(tokens[network].USDT ? 'USDT' : 'TRX')
  const [contract, setContract] = useState('')
  const [decimals, setDecimals] = useState('6')
  const [result, setResult] = useState<TronBalance>()
  const custom = asset === 'Contract'

  function query() {
    void run(
      'Tron · 查询余额',
      async () => {
        setResult(undefined)
        setResult(
          await readTronBalance({
            account,
            host,
            apiKey,
            contract: custom ? contract : tokens[network][asset],
            decimals: custom ? Number(decimals) : 6,
          }),
        )
      },
      network,
    )
  }

  return (
    <div
      className="grid min-w-0 gap-3 rounded-xl border bg-slate-50 p-4"
      onChange={() => setResult(undefined)}
    >
      <label className="field">
        余额查询币种
        <select value={asset} onChange={(e) => setAsset(e.target.value as Asset)}>
          <option value="TRX">仅 TRX</option>
          {Object.keys(tokens[network]).map((symbol) => (
            <option key={symbol} value={symbol}>
              TRX + {symbol}
            </option>
          ))}
          <option value="Contract">TRX + 自定义 TRC-20</option>
        </select>
      </label>
      {custom && (
        <>
          <label className="field">
            TRC-20 合约地址
            <input
              className="font-mono"
              value={contract}
              placeholder="Base58 / Hex"
              onChange={(e) => setContract(e.target.value.trim())}
            />
          </label>
          <label className="field">
            代币精度
            <input
              inputMode="numeric"
              value={decimals}
              onChange={(e) => setDecimals(e.target.value)}
            />
          </label>
        </>
      )}
      <button
        className="btn"
        disabled={!host || (custom && (!contract || !/^\d+$/.test(decimals)))}
        onClick={query}
      >
        <RefreshCw size={15} />
        {result ? '刷新余额' : '查询余额'}
      </button>
      {result && (
        <div className="grid min-w-0 gap-1 break-all" aria-live="polite">
          <strong className="font-mono">{result.trx} TRX</strong>
          {result.inactive && <span className="text-xs text-amber-800">账户未激活</span>}
          {result.token && (
            <strong className="font-mono">
              {result.token} {custom ? 'TRC-20' : asset}
            </strong>
          )}
          {result.tokenError && <p className="warning">代币查询失败 · {result.tokenError}</p>}
        </div>
      )}
    </div>
  )
}

function FieldTitle({ label, value, id }: { label: string; value: string; id: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm font-medium">
      <label htmlFor={id}>{label}</label>
      <Copy value={value} />
    </div>
  )
}

function Message({ connector, ready, run }: Props) {
  const [mode, setMode] = useState(Object.keys(modes)[0])
  const [message, setMessage] = useState('Pay Protocol · Confirm order #1001')
  const [digest, setDigest] = useState(hashes)
  const [result, setResult] = useState<Record<string, string>>()
  const options = modes[mode]
  const typed = options.version === 3
  const payload = typed ? digest : message

  function sign() {
    setResult(undefined)
    void run(
      'tron.signMessage',
      async () => {
        if (typed && !/^(?:0x)?[0-9a-f]{128}$/i.test(payload))
          throw new Error('TIP-712 需要两段 32 字节的十六进制哈希')
        setResult(
          await signTronMessage(
            connector.tron,
            typed ? '0x' + payload.replace(/^0x/i, '') : payload,
            options,
          ),
        )
      },
      mode + ' · ' + JSON.stringify(options) + ' · recoverTronMessageAddress + verifyTronMessage',
    )
  }

  return (
    <>
      <label className="field">
        消息格式
        <select
          value={mode}
          onChange={(e) => {
            setMode(e.target.value)
            setResult(undefined)
          }}
        >
          {Object.keys(modes).map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
      </label>
      <Value label="TronMessageOptions" value={JSON.stringify(options)} />
      <div className="grid gap-2">
        <FieldTitle
          label={typed ? 'domainSeparator || hashStruct · 64 bytes' : '消息内容'}
          value={payload}
          id="tron-message"
        />
        <textarea
          id="tron-message"
          className={typed ? 'font-mono' : ''}
          rows={4}
          value={payload}
          onChange={(e) => {
            ;(typed ? setDigest : setMessage)(e.target.value)
            setResult(undefined)
          }}
        />
      </div>
      <p className="hint">
        {typed
          ? '设备签署两段预先计算的哈希。'
          : options.includeLength
            ? '按 UTF-8 文本签名，包括以 0x 开头的内容。'
            : '以 0x 开头的消息会按十六进制字节签名。'}
      </p>
      <button className="btn btn-primary" disabled={!ready || !payload} onClick={sign}>
        <FileSignature size={16} />
        签名消息 · signMessage
      </button>
      {result && <Result fields={result} verified />}
    </>
  )
}

const assets = {
  TRX: 'TRX · TransferContract',
  USDT: 'USDT · TRC-20',
  USDC: 'USDC · TRC-20',
  Contract: '自定义合约 · TriggerSmartContract',
  Raw: '原始 raw_data_hex · 盲签',
}
type Scene = keyof typeof assets

function Transaction({
  connector,
  ready,
  run,
  network,
  host,
  apiKey,
  simulated,
}: Props & NodeProps & { simulated: boolean }) {
  const [scene, setScene] = useState<Scene>('TRX')
  const [to, setTo] = useState(recipient)
  const [amount, setAmount] = useState('1.00')
  const [raw, setRaw] = useState('')
  const [contract, setContract] = useState('')
  const [data, setData] = useState('deadbeef')
  const [draft, setDraft] = useState<{ tx: TronTransaction; online: boolean }>()
  const [override, setOverride] = useState<TronPreview>()
  const [result, setResult] = useState<Record<string, string>>()
  const [sent, setSent] = useState(false)

  const rawOnly = scene === 'Raw'
  const custom = scene === 'Contract'
  const token = scene === 'USDT' || scene === 'USDC'
  const from = connector.tron.address
  const asset: Asset = rawOnly ? 'Contract' : scene
  const input = { from: from ?? '', to, amount, asset, contract, data }
  const mainnetDemo = simulated && network === 'Mainnet'

  function reset() {
    setDraft(undefined)
    setOverride(undefined)
    setResult(undefined)
    setSent(false)
  }

  function offlineTx(): TronTransaction {
    if (!rawOnly) return buildTronTransfer(input)
    const tx = { raw_data_hex: raw.trim().replace(/^0x/i, '') }
    return { ...tx, txID: hashTronTransaction(tx).toString('hex') }
  }

  let preview: TronPreview | null = null
  let problem = ''
  try {
    if (from) preview = parseTronTx(draft?.tx ?? offlineTx())
    if (override) preview = sanitizePreview(override)
  } catch (error) {
    problem = (error as Error).message
  }

  function prepare(online: boolean) {
    const method = scene === 'TRX' ? 'createtransaction' : 'triggersmartcontract'
    setDraft(undefined)
    setResult(undefined)
    setSent(false)
    void run(
      online ? '/wallet/' + method : 'tron.offline',
      async () => {
        const tx = online ? await createOnline(network, input, apiKey, host) : offlineTx()
        parseTronTx(tx)
        setDraft({ tx, online })
      },
      network + ' · ' + scene,
    )
  }

  function sign() {
    if (!draft) return
    setResult(undefined)
    setSent(false)
    void run(
      'tron.signTransaction',
      async () => {
        if (
          draft.online &&
          (draft.tx.raw_data as { expiration: number }).expiration <= Date.now()
        ) {
          throw new Error('交易已过期，请重新在线构造')
        }
        setResult(await signTron(connector.tron, draft.tx, override))
      },
      scene + ' · ' + draft.tx.txID + ' · recoverTronTransactionAddress',
    )
  }

  function send() {
    if (!draft?.online || !result || override || sent || result.from !== from || mainnetDemo) return
    const summary = [
      '确认广播到 ' + network + '？',
      'FullNode ' + new URL(tronHost(host)).origin,
      preview?.payment ?? '未识别的合约调用，请仔细核对载荷。',
      preview?.receiver,
      contract && '合约 ' + contract,
      contract && 'Fee limit 100 TRX',
      'txID ' + result.txID,
      '此操作会把签名交易提交到网络。',
    ]
    if (!window.confirm(summary.filter(Boolean).join('\n'))) return
    void run(
      '/wallet/broadcasttransaction',
      async () => {
        await broadcast(network, { ...draft.tx, signature: [result.signature] }, apiKey, host)
        setSent(true)
      },
      network + ' · ' + result.txID,
    )
  }

  return (
    <>
      <div className="grid gap-4" onChange={reset}>
        <div className="grid gap-4 sm:grid-cols-[1.5fr_1fr]">
          <label className={'field ' + (custom || rawOnly ? 'sm:col-span-2' : '')}>
            交易类型
            <select
              value={scene}
              onChange={(e) => {
                const kind = e.target.value as Scene
                setScene(kind)
                setContract(
                  kind === 'Raw'
                    ? ''
                    : kind === 'Contract'
                      ? (tokens[network].USDT ?? '')
                      : (tokens[network][kind] ?? ''),
                )
                if (kind === 'Raw' && !raw && from) {
                  setRaw(
                    buildTronTransfer({
                      from,
                      to,
                      amount,
                      asset: 'Contract',
                      contract: recipient,
                      data: 'deadbeef',
                    }).raw_data_hex,
                  )
                }
              }}
            >
              {Object.entries(assets).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!custom && !rawOnly && (
            <label className="field">
              金额 · {scene}
              <input
                className="font-mono"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          )}
        </div>
        {rawOnly ? (
          <div className="grid gap-2">
            <FieldTitle label="raw_data_hex" value={raw} id="tron-raw" />
            <textarea
              id="tron-raw"
              rows={3}
              value={raw}
              className="font-mono"
              onChange={(e) => setRaw(e.target.value)}
            />
          </div>
        ) : (
          <>
            {!custom && (
              <div className="grid gap-2">
                <FieldTitle label="收款地址 · Base58 / Hex" value={to} id="tron-to" />
                <input
                  id="tron-to"
                  className="font-mono"
                  value={to}
                  onChange={(e) => setTo(e.target.value.trim())}
                />
              </div>
            )}
            {(custom || token) && (
              <>
                <div className="grid gap-2">
                  <FieldTitle label={'合约地址 · ' + network} value={contract} id="tron-contract" />
                  <input
                    id="tron-contract"
                    className="font-mono"
                    value={contract}
                    readOnly={token && !!tokens[network][scene]}
                    placeholder="请填写该网络上的合约地址"
                    onChange={(e) => setContract(e.target.value.trim())}
                  />
                </div>
                {custom && (
                  <div className="grid gap-2">
                    <FieldTitle label="调用数据 · Data" value={data} id="tron-data" />
                    <textarea
                      id="tron-data"
                      rows={2}
                      className="font-mono"
                      value={data}
                      onChange={(e) => setData(e.target.value)}
                    />
                  </div>
                )}
                <p className="hint">
                  Fee limit 100 TRX
                  {token && !tokens[network][scene] && ' · 仅支持 6 位精度代币，请自行核实合约。'}
                </p>
              </>
            )}
          </>
        )}
      </div>
      <div className="actions">
        <button className="btn" disabled={!ready || !!problem} onClick={() => prepare(false)}>
          {rawOnly ? '载入原始交易' : '离线生成测试未签名交易'}
        </button>
        {!rawOnly && (
          <button
            className="btn"
            disabled={!ready || !!problem || !host}
            onClick={() => prepare(true)}
          >
            <Globe2 size={15} />
            TronGrid 在线构造
          </button>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={!!override}
          disabled={!ready}
          onChange={(e) => {
            setResult(undefined)
            setOverride(
              e.target.checked ? (preview ?? { payment: 'Demo', receiver: to }) : undefined,
            )
          }}
        />{' '}
        自定义显式 preview
      </label>
      {override && (
        <>
          <p className="warning">手动预览只改变屏幕文字，不能证明载荷内容。此模式禁用广播。</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['payment', 'fee', 'receiver'] as const).map((key) => (
              <label key={key} className={'field ' + (key === 'receiver' ? 'sm:col-span-2' : '')}>
                {{ payment: 'Payment', fee: 'Fee', receiver: 'To' }[key]}
                <input
                  className="font-mono"
                  value={override[key] ?? ''}
                  onChange={(e) => {
                    setResult(undefined)
                    setOverride({ ...override, [key]: e.target.value })
                  }}
                />
              </label>
            ))}
          </div>
        </>
      )}
      {!ready ? (
        <p className="notice">请先连接 Tron 账户并确认路径。</p>
      ) : problem ? (
        <p className="warning">{problem}</p>
      ) : preview ? (
        <div className="grid gap-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <h3 className="mb-1 text-sm font-semibold">
            设备预览 · {override ? 'preview' : 'parseTronTx'}
          </h3>
          <Value label="Payment" value={preview.payment} />
          <Value label="To" value={preview.receiver} />
          {preview.fee && <Value label="Fee" value={preview.fee} />}
        </div>
      ) : (
        <p className="warning">
          通用授权确认 · Authorize Signature。设备无法解析此交易，请核实原始字节后再签名。
        </p>
      )}
      {draft && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            {draft.online
              ? 'TronGrid · ' + network
              : rawOnly
                ? '原始字节 · 仅签名'
                : '离线测试 · 已过期，不可广播'}{' '}
            · 未签名交易
          </summary>
          <Value label="raw_data_hex" value={draft.tx.raw_data_hex} />
          <Value label="txID" value={draft.tx.txID!} />
        </details>
      )}
      <div className="actions">
        <button className="btn btn-primary" disabled={!ready || !draft || !!problem} onClick={sign}>
          <FileSignature size={16} />
          硬件签名 · signTransaction
        </button>
        <button
          className="btn"
          disabled={!ready || !draft?.online || !result || !!override || sent || mainnetDemo}
          onClick={send}
        >
          <Radio size={16} />
          广播至 {network}
        </button>
      </div>
      <p className="hint">
        仅支持广播在线构造并验签通过的交易。{mainnetDemo && '模拟器已禁用主网广播。'}
      </p>
      {sent && result && (
        <div className="notice min-w-0">
          节点已接收广播请求，尚未确认上链。{' '}
          <a
            className="font-medium underline"
            href={explorers[network] + result.txID}
            target="_blank"
            rel="noopener noreferrer"
          >
            在 Tronscan 查看
          </a>
          <Value label="txID" value={result.txID} />
        </div>
      )}
      {result && <Result fields={result} verified />}
    </>
  )
}

export default function Tron({ connector, path, setPath, busy, run, simulated }: StudioProps) {
  const [network, setNetwork] = useState<Network>('Mainnet')
  const [endpoint, setEndpoint] = useState<string>(hosts.Mainnet)
  const [apiKey, setApiKey] = useState('')
  const [requested, setRequested] = useState(path)
  const [verified, setVerified] = useState('')
  const [page, setPage] = useState('交易签名')
  const adapter = connector.tron
  const ready = adapter.connected && requested === path
  let hostError = ''
  try {
    tronHost(endpoint)
  } catch (error) {
    hostError = (error as Error).message
  }
  // Keep relative paths intact until fetch, even when an intranet origin uses HTTP.
  const host = hostError ? '' : endpoint

  return (
    <fieldset
      disabled={busy}
      className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]"
    >
      <section className="card grid min-w-0 gap-4">
        <h2 className="section-title">
          <WalletCards size={19} className="text-brand" />
          Tron 账户
        </h2>
        <label className="field">
          网络
          <select
            value={network}
            onChange={(e) => {
              const next = e.target.value as Network
              setNetwork(next)
              setEndpoint(hosts[next])
              setApiKey('')
            }}
          >
            <option>Mainnet</option>
            <option value="Nile">Nile Testnet</option>
            <option value="Shasta">Shasta Testnet</option>
          </select>
        </label>
        <label className="field">
          Custom FullNode Host URL
          <input
            id="tron-host"
            className="font-mono"
            value={endpoint}
            placeholder={hosts[network]}
            onChange={(e) => {
              setEndpoint(e.target.value)
              setApiKey('')
            }}
          />
        </label>
        {hostError && <p className="warning">{hostError}。仍可离线签名。</p>}
        <p className="hint">测试网推荐 Nile。主网建议申请免费 TronGrid Key 或由 Nginx 反代注入。</p>
        <details>
          <summary className="hint cursor-pointer">TronGrid API Key（可选）</summary>
          <p className="hint mt-2">
            TRON-PRO-API-KEY 将发送到上方节点。切换网络或修改节点会清空密钥。
          </p>
          <input
            className="mt-2"
            type="password"
            autoComplete="off"
            aria-label="TronGrid API Key"
            value={apiKey}
            placeholder="仅保留在当前页面"
            onChange={(e) => setApiKey(e.target.value)}
          />
        </details>
        <div className="grid gap-2">
          <FieldTitle label="BIP44 路径" value={requested} id="tron-path" />
          <input
            id="tron-path"
            className="font-mono"
            value={requested}
            onChange={(e) => setRequested(e.target.value.trim())}
          />
        </div>
        <div className="actions">
          <button
            className="btn btn-primary"
            disabled={ready || !requested}
            onClick={() =>
              requested !== path
                ? setPath(requested)
                : run('tron.connect', () => adapter.connect(), path)
            }
          >
            {requested !== path ? '应用路径并连接' : '连接 Tron'}
          </button>
          <button
            className="btn"
            disabled={!adapter.connected}
            onClick={() =>
              run('tron.disconnect', async () => {
                await adapter.disconnect()
                setVerified('')
              })
            }
          >
            断开 Tron
          </button>
        </div>
        {requested !== path && <p className="warning">路径尚未应用，当前账户不会随输入变化。</p>}
        {adapter.address && (
          <>
            <Value label="Base58" value={adapter.address} />
            {ready && (
              <Balance
                key={network + host + adapter.address}
                account={adapter.address}
                {...{ network, host, apiKey, run }}
              />
            )}
            <Value label="Hex" value={base58ToHex(adapter.address)} />
            <Value label="非压缩公钥" value={adapter.publicKey!} />
            <Value label="Tron Applet" value={'v' + adapter.appletVersion} />
            <button
              className="btn"
              disabled={!ready}
              onClick={() =>
                run(
                  'tron.verifyAddressOnDevice',
                  async () => {
                    setVerified('')
                    setVerified(await adapter.verifyAddressOnDevice())
                  },
                  'INS 0x83',
                )
              }
            >
              <Fingerprint size={17} />
              设备屏幕核对地址 · 0x83
            </button>
            {ready && verified === adapter.address && (
              <p className="notice">已在设备显示，请核对完整地址。</p>
            )}
          </>
        )}
      </section>
      <section className="card grid min-w-0 gap-4">
        <h2 className="section-title">
          <FileSignature size={19} className="text-brand" />
          TronWallet 签名验证
        </h2>
        <div className="flex rounded-xl bg-slate-100 p-1">
          {['交易签名', '消息签名'].map((title) => (
            <button
              key={title}
              aria-pressed={title === page}
              className={
                'flex-1 rounded-lg py-2.5 text-xs font-semibold sm:text-sm ' +
                (title === page ? 'bg-white text-brand shadow-sm' : 'text-slate-600')
              }
              onClick={() => setPage(title)}
            >
              {title}
            </button>
          ))}
        </div>
        {!ready && page === '消息签名' && <p className="notice">请先连接 Tron 账户并确认路径。</p>}
        {page === '交易签名' ? (
          <Transaction
            key={network + host + adapter.address + path}
            {...{ connector, ready, run, network, host, apiKey, simulated }}
          />
        ) : (
          <Message key={adapter.address + path} {...{ connector, ready, run }} />
        )}
      </section>
    </fieldset>
  )
}
