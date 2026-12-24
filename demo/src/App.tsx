import { lazy, Suspense, useState } from 'react'
import {
  Activity,
  ChevronDown,
  Code2,
  Cpu,
  FlaskConical,
  LoaderCircle,
  Plug,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  Unplug,
  Usb,
  X,
} from 'lucide-react'
import { Coin, Copy } from './ui'
import { useStudio, scenarios } from './session'
import { Confirmation } from './Device'
import Checkout from './Checkout'
import Ethereum from './Ethereum'
import TronPanel from './TronPanel'
const Guide = lazy(() => import('./Guide'))
const usb =
  'usb' in navigator &&
  !!navigator.usb &&
  typeof (navigator.usb as { getDevices?: unknown }).getDevices === 'function'
const tabs = ['多链收银台', 'Ethereum', 'Tron', '快速集成']
const icons = [
  <ShoppingBag size={17} />,
  <Coin coin="ETH" size={18} />,
  <Coin coin="TRX" size={18} />,
  <Code2 size={18} />,
]

function Account({ name, address }: { name: string; address?: string | null }) {
  return (
    <div className="flex items-center gap-2">
      <Coin coin={name} size={19} />
      <b className="text-xs">{name === 'ETH' ? 'ETH' : 'Tron'}</b>
      {address ? (
        <span title={address} className="flex items-center font-mono text-xs">
          {address.slice(0, 6)}…{address.slice(-4)}
          <Copy value={address} />
        </span>
      ) : (
        <span className="text-slate-400">—</span>
      )}
    </div>
  )
}

function Diagnostics({ studio: { logs, clear } }: { studio: ReturnType<typeof useStudio> }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="card mt-5 !p-0">
      <div className="flex items-center gap-3 px-5">
        <button
          className="flex flex-1 items-center gap-2 py-4 text-left font-semibold"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Activity size={18} className="text-brand" />
          实时日志{' '}
          <span className="hidden font-mono text-xs font-normal text-slate-500 sm:inline">
            SDK & APDU
          </span>
          <span className="rounded bg-blue-50 px-2 text-xs leading-5 text-brand">
            {logs.length}
          </span>
          <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
        </button>
        <Copy value={logs.map(({ time, kind, text }) => [time, kind, text].join(' ')).join('\n')} />
        <button className="p-1 text-slate-500 hover:text-rose-600" title="清空日志" onClick={clear}>
          <Trash2 size={16} />
        </button>
      </div>
      {open && (
        <div className="border-t p-4">
          <p className="hint mb-3">
            最新事件在前 · UTC · 仅保留最近 300 条。模拟 APDU 含签名与消息字节，分享前请检查。
          </p>
          <div className="max-h-80 overflow-auto font-mono text-xs leading-5">
            {logs.length === 0
              ? '等待 SDK 调用…'
              : logs.map(({ time, kind, text }, i) => (
                  <div className="flex items-start gap-2 border-t py-2" key={logs.length - i}>
                    <time className="hidden text-slate-500 sm:block">{time}</time>
                    <b
                      className={
                        kind === 'error'
                          ? 'text-rose-600'
                          : kind === 'ok'
                            ? 'text-emerald-700'
                            : 'text-brand'
                      }
                    >
                      {kind}
                    </b>
                    <span className="min-w-0 flex-1 break-all">{text}</span>
                    <Copy value={text} />
                  </div>
                ))}
          </div>
        </div>
      )}
    </section>
  )
}

export default function App() {
  const [tab, setTab] = useState(0)
  const [settings, setSettings] = useState(false)
  const studio = useStudio()
  const { config, change, manual, toggleManual, props, revision } = studio
  const { connector, ethAddress, simulated, busy } = props
  const online = !!connector.deviceManager.transport
  const key = JSON.stringify(config)
  return (
    <>
      <header>
        <div className="wrap bar">
          <div className="flex items-center gap-3">
            <img src={import.meta.env.BASE_URL + 'imkey.svg'} width="43" height="43" alt="" />
            <div>
              <h1 className="text-xl font-bold tracking-tight">imKey Connect Studio</h1>
              <p className="text-xs text-slate-500">ETH + Tron Multi-Chain WebUSB SDK</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="switch">
              {[false, true].map((sim) => (
                <button
                  key={String(sim)}
                  disabled={busy}
                  aria-pressed={sim === simulated}
                  onClick={() => {
                    if (sim !== simulated) {
                      setSettings(false)
                      void change({ simulated: sim })
                    }
                  }}
                >
                  {sim ? <Cpu size={16} /> : <Usb size={16} />}
                  {sim ? 'Interactive Simulator' : 'Real WebUSB'}
                </button>
              ))}
            </div>
            <span className={'status usb-badge flex ' + (usb ? 'success' : 'pending')}>
              WebUSB {usb ? '可用' : '不可用'}
            </span>
          </div>
        </div>
      </header>
      <main className="wrap pb-12">
        <section className="card mt-6 !p-0">
          <div className="connection flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4">
            <div className="flex items-center gap-2 font-semibold">
              <i className={'led ' + (online ? 'bg-emerald-500' : 'bg-slate-400')} />
              {online ? '已连接' : '未连接'}
            </div>
            {simulated && (
              <button
                className="flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800"
                onClick={() => setSettings(!settings)}
                aria-expanded={settings}
                title="模拟器设置"
                aria-label="模拟器设置"
              >
                <FlaskConical size={14} />
                仅演示用测试密钥
                <SlidersHorizontal size={14} className="ml-1" />
                <span className="hidden xl:inline">设置</span>
              </button>
            )}
            <div className="accounts">
              <Account name="ETH" address={ethAddress} />
              <Account name="TRX" address={connector.tron.address} />
              <span className="text-xs text-slate-500">
                Tron Applet{' '}
                <b className="ml-1 font-mono">
                  {connector.tron.appletVersion ? 'v' + connector.tron.appletVersion : '—'}
                </b>
              </span>
            </div>
            <button
              disabled={busy}
              className={'btn ml-auto ' + (online ? '' : 'btn-primary')}
              onClick={() => (online ? studio.disconnect() : studio.connect())}
            >
              {busy ? (
                <LoaderCircle size={16} className="animate-spin" />
              ) : online ? (
                <Unplug size={16} />
              ) : (
                <Plug size={16} />
              )}
              {busy ? '处理中' : online ? '断开连接' : '连接 imKey'}
            </button>
          </div>
          {simulated && settings && (
            <fieldset
              disabled={busy}
              className="grid min-w-0 gap-4 border-t px-5 py-4 sm:grid-cols-2"
            >
              <label className="field">
                Tron 应用场景 · 切换会断开连接
                <select
                  value={config.scenario}
                  onChange={(e) => change({ scenario: e.target.value as keyof typeof scenarios })}
                >
                  {Object.entries(scenarios).map(([id, value]) => (
                    <option key={id} value={id}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                模拟设备确认方式
                <select
                  value={manual ? 'manual' : 'auto'}
                  onChange={(e) => toggleManual(e.target.value === 'manual')}
                >
                  <option value="manual">Manual Confirm · 手动确认</option>
                  <option value="auto">Auto Approve · 自动确认</option>
                </select>
              </label>
            </fieldset>
          )}
        </section>
        {!simulated && !usb && (
          <p className="warning mt-4">
            WebUSB 不可用。请在 HTTPS 或 localhost 使用支持 WebUSB 的 Chrome / Edge。
          </p>
        )}
        {simulated && !settings && (!manual || config.scenario !== 'normal') && (
          <button className="warning mt-3" onClick={() => setSettings(true)}>
            {scenarios[config.scenario]} · {manual ? 'Manual Confirm' : 'Auto Approve'}
          </button>
        )}
        <nav className="tabs">
          {tabs.map((name, i) => (
            <button
              key={name}
              disabled={busy}
              aria-current={tab === i ? 'page' : undefined}
              onClick={() => {
                setTab(i)
                studio.dismiss()
              }}
            >
              {icons[i]}
              {name}
            </button>
          ))}
        </nav>
        {studio.error && (
          <div
            role="alert"
            className="sticky top-2 z-20 mb-4 flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 shadow-sm"
          >
            <span className="break-all">{studio.error}</span>
            <button aria-label="关闭" onClick={studio.dismiss}>
              <X size={18} />
            </button>
          </div>
        )}
        <div hidden={tab !== 0}>
          <Checkout key={key + revision} studio={studio} />
        </div>
        <div hidden={tab !== 1}>
          <Ethereum key={key} {...props} />
        </div>
        <div hidden={tab !== 2}>
          <TronPanel key={key + revision} {...props} />
        </div>
        {tab === 3 && (
          <Suspense fallback="加载示例…">
            <Guide />
          </Suspense>
        )}
        <Diagnostics studio={studio} />
      </main>
      {studio.screen && <Confirmation screen={studio.screen} />}
    </>
  )
}
