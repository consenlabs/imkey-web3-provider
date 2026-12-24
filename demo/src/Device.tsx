import { useEffect, useRef } from 'react'
import { Check, ChevronDown, ChevronUp, Fingerprint, X } from 'lucide-react'
import type { Screen } from './session'
import { Copy } from './ui'

export function Device({ details, answer }: Screen) {
  const address = details?.receiver
  return (
    <div className="device" aria-hidden={!answer}>
      <svg viewBox="0 0 330 200" className="absolute inset-0">
        <path
          fill="none"
          stroke="#bc9b68"
          strokeWidth="1.4"
          d="M-15 101q14 19 42 36l70 42q11 7 11 26M-6 47q0-42 30-55m3 0Q-2 23 21 66q8 14 29 26l65 40q28 20 28 74M64 -9l30 36v25l-16 10v23l21 13q36-17 36-61 0-31-20-48m-115 163 27 16-9 9m29 27 12-21-30-19"
        />
        <circle cx="17" cy="182" r="9" fill="#d6e3fc" stroke="#14151a" strokeWidth="4" />
      </svg>
      <strong>imKey</strong>
      <div className="oled">
        {details ? (
          <>
            {address && (
              <small>{details.payment === 'Verify Address' ? 'ADDRESS' : 'PAYMENT'}</small>
            )}
            <b>{details.payment === 'Authorize Signature' ? 'Authorize' : details.payment}</b>
            {!address && details.payment === 'Authorize Signature' && <span>Signature</span>}
            {address && (
              <span>
                {address.slice(0, 7)}…{address.slice(-6)}
              </span>
            )}
          </>
        ) : (
          <b>imKey</b>
        )}
      </div>
      <div className="keys">
        <i>
          {answer ? (
            <button aria-label="设备取消" onClick={() => answer(false)}>
              C
            </button>
          ) : (
            'C'
          )}
        </i>
        <i>
          <ChevronUp />
        </i>
        <i>
          <ChevronDown />
        </i>
        <i>
          {answer ? (
            <button aria-label="设备确认" onClick={() => answer(true)}>
              OK
            </button>
          ) : (
            'OK'
          )}
        </i>
      </div>
    </div>
  )
}

export function Confirmation({ screen }: { screen: Screen }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  const { details, answer } = screen
  return (
    <dialog
      className="confirmation"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        answer?.(false)
      }}
      aria-label="imKey 硬件确认"
    >
      <div className="mb-5 flex items-center justify-center gap-2 font-semibold text-amber-700">
        <Fingerprint size={21} />
        {answer ? '模拟 imKey · 等待确认' : '请在 imKey 上核对并确认'}
      </div>
      <Device details={details} answer={answer} />
      {details ? (
        <div className="my-6 grid gap-2 rounded-xl bg-slate-900 p-5 font-mono text-sm text-cyan-100">
          {details.receiver ? (
            <>
              <div>
                {details.payment === 'Verify Address' ? '' : 'Payment · '}
                {details.payment}
              </div>
              <div className="flex items-center gap-2">
                <span className="break-all">
                  {details.payment === 'Verify Address' ? '' : 'To · '}
                  {details.receiver}
                </span>
                <Copy value={details.receiver} />
              </div>
              {details.fee && <div>Fee · {details.fee}</div>}
            </>
          ) : (
            details.payment
          )}
        </div>
      ) : (
        <p className="hint mt-6 text-center">请以硬件屏幕为准，按 OK 确认或按 C 取消。</p>
      )}
      {answer && (
        <div className="grid grid-cols-2 gap-3">
          <button className="btn !py-3" onClick={() => answer(false)}>
            <X size={17} />
            Cancel
          </button>
          <button className="btn btn-primary !py-3" onClick={() => answer(true)}>
            <Check size={17} />
            imKey OK
          </button>
        </div>
      )}
    </dialog>
  )
}
