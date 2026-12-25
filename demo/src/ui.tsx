import { useState } from 'react'
import type { ImKeyConnector } from '@imkey/web3-provider'
import { Check, CircleAlert, Copy as CopyIcon, ShieldCheck } from 'lucide-react'

export interface StudioProps {
  connector: ImKeyConnector
  ethAddress: string
  path: string
  setPath: (path: string) => Promise<void>
  busy: boolean
  simulated: boolean
  run: (
    method: string,
    work: () => Promise<unknown>,
    summary?: string,
    options?: { confirmOnDevice?: boolean },
  ) => Promise<void>
}

export function Copy({ value }: { value: string }) {
  const [state, setState] = useState('复制')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('已复制')
    } catch {
      setState('复制失败，请手动复制')
    }
    setTimeout(() => setState('复制'), 1800)
  }
  return (
    <button type="button" className="copy" aria-label={state} title={state} onClick={copy}>
      {state === '复制' ? (
        <CopyIcon size={14} />
      ) : state === '已复制' ? (
        <Check className="text-emerald-600" size={15} />
      ) : (
        <CircleAlert size={15} />
      )}
      {state !== '复制' && <span role="status">{state}</span>}
    </button>
  )
}
export function Value({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
        {label}
        <Copy value={value} />
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all font-mono text-xs leading-5 text-slate-700">
        {value}
      </pre>
    </div>
  )
}
export function Result({
  fields,
  verified,
}: {
  fields: Record<string, string>
  verified: boolean
}) {
  return (
    <div className="grid min-w-0 gap-3 rounded-xl border bg-slate-50 p-4" aria-live="polite">
      <div
        className={
          'flex items-center gap-2 font-semibold ' +
          (verified ? 'text-emerald-700' : 'text-rose-700')
        }
      >
        {verified ? <ShieldCheck size={18} /> : <CircleAlert size={18} />}
        {verified ? '本地验签通过' : '验签失败'}
      </div>
      {Object.entries(fields).map(([label, value]) => (
        <Value key={label} label={label} value={value} />
      ))}
    </div>
  )
}
export function Coin({ coin, size = 26 }: { coin: string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" className="shrink-0">
      {coin === 'USDT' ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#26a17b" />
          <path fill="white" d="M8 7h16v4h-6v14h-4V11H8z" />
          <ellipse cx="16" cy="15" rx="10" ry="2" stroke="white" fill="none" />
        </>
      ) : coin === 'ETH' ? (
        <>
          <circle cx="16" cy="16" r="16" fill="#627eea" />
          <path d="m16 3-8 13 8 4zm0 19-8-4 8 11z" fill="white" />
          <path d="M16 3l8 13-8 4zm0 19 8-4-8 11z" fill="#c1ceff" />
          <path d="m8 16 8-4 8 4-8 4z" fill="#627eea" opacity=".4" />
        </>
      ) : (
        <>
          <circle cx="16" cy="16" r="16" fill="#ef1735" />
          <path
            d="m6 6 16 3.3 4 4L14 27zM6 6l11 10 5-6.7M14 27l3-11 9-2.7"
            stroke="white"
            strokeWidth="1.45"
            strokeLinejoin="round"
            fill="none"
          />
        </>
      )}
    </svg>
  )
}
