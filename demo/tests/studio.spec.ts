import { utils } from 'ethers'
import { test, expect, type Page } from '@playwright/test'

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
const click = async (page: Page, name: string | RegExp) => button(page, name).click()
const expectRealWebUSB = async (page: Page) => {
  await expect(button(page, 'Real WebUSB')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Interactive Simulator')).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, '模拟器设置')).toHaveCount(0)
}
const selectSimulator = async (page: Page) => {
  await click(page, 'Interactive Simulator')
  await expect(button(page, 'Interactive Simulator')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Real WebUSB')).toHaveAttribute('aria-pressed', 'false')
}
const connect = async (page: Page) => {
  await button(page, '连接 imKey').first().click()
  await expect(page.locator('.accounts')).toContainText('v1.0.51')
}
const layout = async (page: Page) => {
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
}
const errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue()
    errors.push('Unexpected URL ' + route.request().url())
    return route.abort()
  })
  await page.goto('./')
  await expect(page.getByText('Pay Protocol', { exact: true })).toBeVisible()
  await expectRealWebUSB(page)
})
test.afterEach(() => expect(errors).toEqual([]))

test('checkout and guide', async ({ page }, testInfo) => {
  await layout(page)
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true })
  await selectSimulator(page)
  await connect(page)
  await click(page, '确认并签名')
  await expect(page.getByRole('dialog')).toContainText('99.0 USDT')
  await page.screenshot({ path: testInfo.outputPath('device.png') })
  await click(page, 'Cancel')
  await expect(page.getByRole('alert')).toContainText('USER_REJECTED')
  await click(page, '确认并签名')
  await click(page, 'imKey OK')
  await expect(page.getByText('本地验签通过', { exact: true })).toBeVisible()
  await expect(page.getByText('txHash', { exact: true })).toBeVisible()
  await click(page, /Tron TRC-20/)
  await page.locator('#quantity').fill('12.35')
  await click(page, '确认并签名')
  await expect(page.getByRole('dialog')).toContainText('12.35 USDT')
  await click(page, 'imKey OK')
  await expect(page.getByText('Signed JSON', { exact: true })).toBeVisible()
  await click(page, /实时日志/)
  await expect(page.getByText('connected', { exact: true })).toHaveCount(1)
  await expect(page.getByText(/8081[\da-f]+ →/).first()).toBeVisible()
  await click(page, '清空日志')
  await expect(page.getByText('等待 SDK 调用…')).toBeVisible()
  await click(page, '快速集成')
  await expect(page.locator('pre code')).toHaveCount(3)
  await click(page, 'Real WebUSB')
  await expectRealWebUSB(page)
  await expect(page.getByText('未连接', { exact: true })).toBeVisible()
  await expect(page.locator('.accounts')).not.toContainText('v1.0.51')
})
test('applet guidance and auto approval in both labs', async ({ page }, testInfo) => {
  await selectSimulator(page)
  await click(page, '模拟器设置')
  const applet = page.getByLabel(/Tron 应用场景/)
  for (const scenario of ['legacy', 'missing']) {
    await applet.selectOption(scenario)
    await button(page, '连接 imKey').first().click()
    await expect(page.getByRole('alert')).toContainText(
      scenario === 'legacy' ? 'APPLET_UPGRADE_REQUIRED' : 'APPLET_NOT_INSTALLED',
    )
  }
  await applet.selectOption('normal')
  await page.getByLabel(/模拟设备确认方式/).selectOption('auto')
  await click(page, '模拟器设置')
  await click(page, 'Ethereum')
  await click(page, 'eth_requestAccounts')
  await click(page, /硬件签名 eth_signTransaction/)
  const result = page.getByText('本地验签通过', { exact: true }).filter({ visible: true })
  await expect(result).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('eth.png'), fullPage: true })
  for (const method of ['personal_sign', 'EIP-712']) {
    await click(page, method)
    await click(page, /硬件签名/)
    await expect(result).toBeVisible()
  }
  await click(page, 'Tron')
  await expect(button(page, '断开连接')).toBeVisible()
  await click(page, '读取 Tron 账户')
  await expect(button(page, '读取 Tron 账户')).toHaveCount(0)
  await click(page, /设备屏幕核对地址/)
  await expect(page.getByText(/已在设备显示/)).toBeVisible()
  await click(page, /离线生成测试未签名交易/)
  await click(page, /硬件签名 · signTransaction/)
  await expect(result).toBeVisible()
  await click(page, '消息签名')
  await page.getByLabel(/消息格式/).selectOption('TIP-712')
  await click(page, /签名消息 · signMessage/)
  await expect(result).toBeVisible()
  await click(page, '断开连接')
  await expect(page.getByText('未连接', { exact: true })).toBeVisible()
})

test('Tron applies a path offline and reuses the shared connection when switching paths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await selectSimulator(page)
  await click(page, 'Tron')
  const path = page.getByLabel('BIP44 路径')
  const apply = button(page, '应用路径')
  const controls = button(page, /^(连接 Tron|断开 Tron|读取 Tron 账户|应用路径)$/)
  const customPath = "m/44'/195'/0'/0/1"
  const originalPath = await path.inputValue()
  await expect(controls).toHaveCount(0)
  await expect(page.getByText(/顶部「连接 imKey」/).first()).toBeVisible()
  await path.fill('')
  await expect(apply).toBeDisabled()
  await path.fill(customPath)
  await layout(page)
  await apply.click()
  await expect(controls).toHaveCount(0)
  await expect(path).toHaveValue(customPath)
  await expect(button(page, '连接 imKey')).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)

  await connect(page)
  await expect(controls).toHaveCount(0)
  const account = page.locator('.accounts').getByTitle(/^T.{33}$/)
  const firstAddress = await account.getAttribute('title')
  await path.fill(originalPath)
  await apply.click()
  await expect(controls).toHaveCount(0)
  await expect(account).toBeVisible()
  await expect(account).not.toHaveAttribute('title', firstAddress!)
  await expect(button(page, '断开连接')).toBeEnabled()
  await layout(page)

  await click(page, /实时日志/)
  await expect(page.getByText('connected', { exact: true })).toHaveCount(1)
  await expect(page.getByText('disconnected', { exact: true })).toHaveCount(0)
  for (const value of [customPath, originalPath]) {
    await expect(page.getByText(Buffer.from(value).toString('hex'))).toHaveCount(1)
  }
})

test('mobile', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await layout(page)
  await selectSimulator(page)
  await layout(page)
  await connect(page)
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), animations: 'disabled' })
  expect(await page.locator('nav').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  for (const name of ['多链收银台', 'Ethereum', 'Tron', '快速集成']) {
    await click(page, name)
    await layout(page)
  }
})

test('explicit ETH broadcast with intercepted Sepolia RPC', async ({ page }) => {
  await selectSimulator(page)
  const methods: string[] = []
  await page.route('**/test-rpc', (route) => {
    const { id, method } = route.request().postDataJSON()
    methods.push(method)
    return route.fulfill({
      json: {
        id,
        jsonrpc: '2.0',
        result: method === 'eth_chainId' ? '0xaa36a7' : '0x' + 'ab'.repeat(32),
      },
    })
  })
  await click(page, '模拟器设置')
  await page.getByLabel(/模拟设备确认方式/).selectOption('auto')
  await click(page, 'Ethereum')
  await page.getByRole('combobox', { name: '网络', exact: true }).selectOption('0xaa36a7')
  await page.getByPlaceholder(/留空使用离线/).fill(new URL('/test-rpc', page.url()).toString())
  await click(page, '添加并切换网络')
  await click(page, 'enable()')
  await click(page, /硬件签名 eth_signTransaction/)
  await expect(page.getByText('本地验签通过', { exact: true })).toBeVisible()
  expect(methods).not.toContain('eth_sendRawTransaction')
  page.once('dialog', (dialog) => dialog.accept())
  await click(page, /签名并广播/)
  await expect(page.getByText('已提交 · txHash')).toBeVisible()
  expect(methods.filter((method) => method === 'eth_sendRawTransaction')).toHaveLength(1)
})

test('WebUSB unavailable, simulator recovery and native currencies', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'usb', { value: undefined }))
  await page.reload()
  await expectRealWebUSB(page)
  const warning = page.getByText(/WebUSB 不可用。请在 HTTPS 或 localhost/)
  await expect(warning).toBeVisible()
  await button(page, '连接 imKey').first().click()
  await expect(page.getByRole('alert')).toContainText('WEBUSB_NOT_SUPPORTED')
  await selectSimulator(page)
  await expect(warning).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await connect(page)
  await page.getByLabel('支付币种').selectOption('ETH')
  for (const payment of ['0.03 ETH', '300 TRX']) {
    if (payment.includes('TRX')) await click(page, /Tron TRX/)
    await click(page, '确认并签名')
    await expect(page.getByRole('dialog')).toContainText(payment)
    await click(page, '设备确认')
    await expect(page.getByText('本地验签通过', { exact: true })).toBeVisible()
  }
})

test('mobile Sepolia proxy reads balances, syncs fees and submits a custom ERC-20 only on confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await selectSimulator(page)
  const methods: string[] = []
  const contract = '0x' + '11'.repeat(20)
  let raw = ''
  await page.route('**/rpc/eth-sepolia', (route) => {
    const { id, method, params } = route.request().postDataJSON()
    methods.push(method)
    const results: Record<string, unknown> = {
      eth_chainId: '0xaa36a7',
      eth_getBalance: utils.parseEther('0.125').toHexString(),
      eth_getTransactionCount: '0x12',
      eth_getBlockByNumber: { baseFeePerGas: utils.parseUnits('12', 9).toHexString() },
      eth_maxPriorityFeePerGas: utils.parseUnits('1.25', 9).toHexString(),
      eth_estimateGas: '0xc350',
      eth_gasPrice: utils.parseUnits('13', 9).toHexString(),
      '0x95d89b41': utils.defaultAbiCoder.encode(['string'], ['DEMO']),
      '0x313ce567': utils.defaultAbiCoder.encode(['uint8'], [8]),
      '0x70a08231': utils.defaultAbiCoder.encode(['uint256'], [123456789]),
    }
    if (method === 'eth_sendRawTransaction') {
      raw = params[0]
      results[method] = utils.keccak256(raw)
    }
    const key = method === 'eth_call' ? params[0].data.slice(0, 10) : method
    return route.fulfill({ json: { jsonrpc: '2.0', id, result: results[key] } })
  })
  await click(page, 'Ethereum')
  await expect(button(page, '查询余额')).toBeDisabled()
  await page.getByRole('combobox', { name: '网络', exact: true }).selectOption('0xaa36a7')
  await click(page, '填入推荐节点')
  const rpc = page.getByPlaceholder(/留空使用离线/)
  await expect(rpc).not.toHaveValue('')
  await click(page, '清空 RPC')
  await expect(rpc).toHaveValue('')
  await rpc.fill('/rpc/eth-sepolia')
  expect(methods).toEqual([])
  await click(page, '添加并切换网络')
  await page.getByLabel('转账类型').selectOption('ERC20')
  await page.locator('#eth-contract').fill(contract)
  await expect(button(page, '查询余额')).toBeDisabled()
  await connect(page)
  await expect(page.locator('#eth-contract')).toHaveValue(contract)
  await expect(button(page, '查询余额')).toBeEnabled()
  await click(page, 'Tron')
  await click(page, 'Ethereum')
  expect(methods).toEqual(['eth_chainId'])
  await click(page, '查询余额')
  await expect(page.getByText('0.125 ETH', { exact: true })).toBeVisible()
  await expect(page.getByText('1.23456789 DEMO')).toBeVisible()
  await expect(page.locator('#eth-decimals')).toHaveValue('8')
  await click(page, '刷新余额')
  await page.getByLabel('交易格式').selectOption('0')
  await click(page, '同步 Nonce & Gas')
  await expect(page.locator('#eth-gasPrice')).toHaveValue('13')
  await page.getByLabel('交易格式').selectOption('2')
  await click(page, '同步 Nonce & Gas')
  await expect(page.locator('#eth-nonce')).toHaveValue('18')
  await expect(page.locator('#eth-maxFee')).toHaveValue('25.25')
  await expect(page.locator('#eth-priority')).toHaveValue('1.25')
  await expect(page.locator('#eth-gas')).toHaveValue('60000')
  await layout(page)
  await click(page, /硬件签名 eth_signTransaction/)
  await click(page, 'imKey OK')
  await expect(button(page, /签名并广播/)).toBeEnabled()
  await click(page, '同步 Nonce & Gas')
  await expect(page.getByText('本地验签通过', { exact: true })).toHaveCount(0)
  await expect(button(page, /签名并广播/)).toBeDisabled()
  await click(page, /硬件签名 eth_signTransaction/)
  await click(page, 'imKey OK')
  expect(raw).toBe('')
  page.once('dialog', (dialog) => dialog.accept())
  await click(page, /签名并广播/)
  await click(page, 'imKey OK')
  const link = page.getByRole('link', { name: /Etherscan/ })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute(
    'href',
    'https://sepolia.etherscan.io/tx/' + utils.keccak256(raw),
  )
  expect(utils.parseTransaction(raw)).toMatchObject({
    to: contract,
    chainId: 11155111,
    nonce: 18,
    data: expect.stringMatching(/^0xa9059cbb/),
  })
  await layout(page)
})

test('mobile Nile proxy checks TRX activation and TRC-20 balances on demand', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await selectSimulator(page)
  const requests: string[] = []
  let active = false
  await page.route('**/rpc/tron-nile/wallet/*', (route) => {
    const request = route.request()
    const method = new URL(request.url()).pathname.split('/').pop()!
    requests.push(method)
    const account = active ? { balance: 1234567 } : {}
    const token = {
      result: { result: true },
      constant_result: [(12340000).toString(16).padStart(64, '0')],
    }
    return route.fulfill({ json: method === 'getaccount' ? account : token })
  })
  await connect(page)
  await click(page, 'Tron')
  await page.getByRole('combobox', { name: '网络', exact: true }).selectOption('Nile')
  const host = page.getByLabel('Custom FullNode Host URL')
  await expect(host).not.toHaveValue('')
  await host.fill('/rpc/tron-nile')
  await click(page, 'Ethereum')
  await click(page, 'Tron')
  expect(requests).toEqual([])
  await click(page, '查询余额')
  await expect(page.getByText('0 TRX', { exact: true })).toBeVisible()
  await expect(page.getByText('账户未激活')).toBeVisible()
  await expect(page.getByText('12.34 USDT', { exact: true })).toBeVisible()
  await layout(page)
  active = true
  await click(page, '刷新余额')
  await expect(page.getByText('1.234567 TRX', { exact: true })).toBeVisible()
  await expect(page.getByText('账户未激活')).toHaveCount(0)
  await expect(page.getByText('12.34 USDT', { exact: true })).toBeVisible()
  expect(requests).toEqual([
    'getaccount',
    'triggerconstantcontract',
    'getaccount',
    'triggerconstantcontract',
  ])
  await host.fill('http://example.org')
  await expect(button(page, '查询余额')).toBeDisabled()
  await expect(page.getByText('1.234567 TRX', { exact: true })).toHaveCount(0)
  await layout(page)
})
