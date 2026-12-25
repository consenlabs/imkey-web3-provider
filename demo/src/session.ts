import { useRef, useState, useEffect } from 'react'
import {
  createImKeyConnector,
  DEFAULT_TRON_PATH,
  ImKeyProvider,
  type ImKeyDeviceEvent,
  type Transport,
  type TronPreview,
} from '@imkey/web3-provider'
import { MockImKeyTransport, type MockOptions } from './mock'
import type { StudioProps } from './ui'

const guidance: Record<string, string> = {
  USER_REJECTED: '已取消，可重新签名 · Rejected on device',
  WEBUSB_NOT_SUPPORTED: '请通过 HTTPS 或 localhost 使用 Chrome / Edge · WebUSB unavailable',
  DEVICE_NOT_FOUND: '请插入 imKey 并在浏览器中授权 · Select your device',
  APPLET_NOT_INSTALLED: '请通过 imKey Manager 安装 Tron 应用 · Install Tron applet',
  APPLET_UPGRADE_REQUIRED:
    '请通过 imKey Manager 将 Tron 应用升级至 v1.0.51 或更高 · Update Tron applet',
  USB_CHANNEL_OCCUPIED: '请关闭其他占用设备的应用 · USB channel busy',
  COMMUNICATION_ERROR: '请检查 USB 连接后重试 · Check connection',
  ADDRESS_MISMATCH: '请重新连接并核对账户 · Check wallet address',
  PIN_NOT_VERIFIED: '请先在设备上解锁 · Unlock imKey',
  IN_MENU_PAGE: '请返回设备主页 · Return to home screen',
  WALLET_NOT_CREATED: '请先在设备上创建钱包 · Set up wallet',
  INVALID_PARAMS: '请检查输入参数 · Check parameters',
}
function describe(error: unknown) {
  const { code, message, statusCode } = (error || {}) as {
    code?: string
    message?: unknown
    statusCode?: string
  }
  return [code, statusCode?.toUpperCase(), code && guidance[code], String(message ?? error)]
    .filter(Boolean)
    .join(' · ')
}
export type LogItem = { time: string; kind: string; text: string }
export type Screen = { details?: TronPreview; answer?: (ok: boolean) => void }
export const scenarios = {
  normal: 'Normal · v1.0.51',
  legacy: 'Legacy Applet · v1.0.50',
  missing: 'Applet Not Installed · 6A82',
}
type Config = { simulated: boolean; scenario: keyof typeof scenarios; path: string }
const tracedTransports = new WeakSet<Transport>()

export function useStudio() {
  const [logs, setLogs] = useState<LogItem[]>([])
  const [busy, setBusy] = useState(false)
  const [ethAddress, setAddress] = useState('')
  const [error, setError] = useState('')
  const [screen, setScreen] = useState<Screen>()
  const [revision, reset] = useState(0)
  const [manual, setManual] = useState(true)
  const active = useRef(false)
  const expectConfirmRef = useRef(false)
  const deviceError = useRef('')
  const confirm: MockOptions['confirm'] = (details) =>
    new Promise((answer) => setScreen({ details, answer }))
  function log(kind: string, text: string) {
    const time = new Date().toISOString().slice(11, 23)
    setLogs((entries) => [{ time, kind, text }, ...entries].slice(0, 300))
  }
  function create(
    config: Config,
    shared?: { connector: StudioProps['connector']; options: MockOptions },
  ) {
    const options: MockOptions = shared?.options ?? {
      scenario: config.scenario,
      confirm: manual ? confirm : undefined,
      log: (command, response) => log('APDU', command + ' → ' + response),
    }
    const connector = createImKeyConnector({
      ...(shared
        ? { deviceManager: shared.connector.deviceManager }
        : config.simulated
          ? { transportFactory: () => new MockImKeyTransport(options) }
          : {}),
      tron: { path: config.path },
    })
    // The checkout always uses chain 1 independently of the Provider lab.
    const checkoutProvider = new ImKeyProvider({
      deviceManager: connector.deviceManager,
      chainId: 1,
    })
    function status({ type, error }: ImKeyDeviceEvent) {
      log('deviceStatus', type + (error ? ' · ' + describe(error) : ''))
      if (type === 'connected' && !config.simulated) {
        // Only trace the command header and status on physical devices.
        const transport = connector.deviceManager.transport!
        if (tracedTransports.has(transport)) return
        tracedTransports.add(transport)
        transport.setExchangeUnresponsiveTimeout(1500)
        const exchange = transport.exchange.bind(transport)
        transport.exchange = async (command) => {
          const header = command.slice(0, 5).toString('hex')
          try {
            const response = await exchange(command)
            log('APDU', header + ' … → ' + response.slice(-2).toString('hex'))
            return response
          } catch (e) {
            log('APDU', header + ' … → ' + describe(e))
            throw e
          }
        }
      }
      // Slow public key reads also emit unresponsive, but need no button press.
      if (type === 'unresponsive' && expectConfirmRef.current) setScreen((current) => current ?? {})
      if (type === 'responsive' || type === 'error' || type === 'disconnected') setScreen(undefined)
      if (error) deviceError.current = describe(error)
      if (type === 'disconnected') {
        setAddress('')
        reset((n) => n + 1)
      }
    }
    function accounts({ accounts }: { accounts: string[] }) {
      if (connector.deviceManager.transport) setAddress(accounts[0] || '')
    }
    connector.eth.on('accountsChanged', accounts)
    connector.on('deviceStatus', status)
    let detached = false
    function detach() {
      if (detached) return
      detached = true
      connector.off('deviceStatus', status)
      connector.eth.off('accountsChanged', accounts)
    }
    return { config, connector, options, checkoutProvider, detach }
  }
  const [session, setSession] = useState(() =>
    create({ simulated: false, scenario: 'normal', path: DEFAULT_TRON_PATH }),
  )
  const { config, connector, checkoutProvider } = session
  useEffect(() => () => session.detach(), [session])
  const run: StudioProps['run'] = async (method, work, summary, options) => {
    if (active.current) return
    active.current = true
    expectConfirmRef.current = options?.confirmOnDevice === true
    deviceError.current = ''
    setBusy(true)
    setError('')
    log('call', [method, summary].filter(Boolean).join(' · '))
    const start = performance.now()
    const duration = () => Math.round(performance.now() - start) + ' ms'
    try {
      await work()
      log('ok', method + ' · ' + duration())
    } catch (e) {
      const detail = deviceError.current || describe(e)
      log('error', method + ' · ' + duration() + ' · ' + detail)
      setError(detail)
    } finally {
      expectConfirmRef.current = false
      active.current = false
      setBusy(false)
      setScreen(undefined)
    }
  }
  async function connect(chain?: 'ETH' | 'TRX') {
    await run(
      'connect',
      async () => {
        if (chain !== 'TRX' && !ethAddress) {
          log('SDK', 'eth_requestAccounts')
          const [address] = await connector.eth.request({ method: 'eth_requestAccounts' })
          setAddress(address)
        }
        if (chain !== 'ETH' && !connector.tron.connected) {
          log('SDK', 'tron.connect · ' + config.path)
          await connector.tron.connect()
        }
      },
      chain || 'ETH + Tron',
    )
  }
  function change(patch: Partial<Config>) {
    const pathOnly = patch.path !== undefined
    return run(
      pathOnly && connector.deviceManager.transport ? 'tron.connect' : 'session',
      async () => {
        if (pathOnly) await connector.tron.disconnect()
        else await connector.disconnect()
        session.detach()
        const next = create({ ...config, ...patch }, pathOnly ? session : undefined)
        setSession(next)
        if (pathOnly && next.connector.deviceManager.transport) await next.connector.tron.connect()
      },
      JSON.stringify(patch),
    )
  }
  return {
    logs,
    clear: () => setLogs([]),
    screen,
    revision,
    error,
    dismiss: () => setError(''),
    manual,
    toggleManual: (on: boolean) => {
      session.options.confirm = on ? confirm : undefined
      setManual(on)
      log('mode', on ? 'Manual Confirm' : 'Auto Approve')
    },
    config,
    change,
    checkoutProvider,
    connect,
    disconnect: () => run('connector.disconnect', () => connector.disconnect()),
    props: {
      busy,
      connector,
      run,
      ethAddress,
      simulated: config.simulated,
      path: config.path,
      setPath: (path: string) => change({ path }),
    } satisfies StudioProps,
  }
}
