import { expect, test } from '@playwright/test'
import { utils } from 'ethers'

test('slow WebUSB account reads stay silent, signing prompts until responsive', async ({
  page,
}) => {
  // Exercise the SDK's own timeout and deviceStatus handling with a fake USB endpoint.
  const publicKey = utils.computePublicKey(utils.id('imKey demo test only'))
  await page.addInitScript(
    (key) => {
      const ok = [0x90, 0]
      const replies: Record<number, number[]> = {
        0xa4: [...new TextEncoder().encode('1.0.51'), ...ok],
        0x53: [...key, ...ok], // ETH public key
        0x82: [...key, ...ok], // Tron public key
        0x51: ok,
        0x52: [0x69, 0x40], // Reject the final ETH signing command.
      }
      const frames: Uint8Array[] = []
      const device = {
        vendorId: 0x096e,
        productId: 0x0891,
        configurations: [
          { interfaces: [{ interfaceNumber: 0, alternates: [{ interfaceClass: 255 }] }] },
        ],
        open() {},
        claimInterface() {},
        releaseInterface() {},
        reset() {},
        close() {},
        async transferOut(_endpoint: number, frame: Uint8Array) {
          // Only the first HID frame contains the instruction. The remaining frames carry data.
          if (frame[4] !== 0xc3) return
          const ins = frame[8]
          const response = replies[ins]
          const first = new Uint8Array(64)
          first.set([0xc3, 0, response.length, ...response.slice(0, 57)], 4)
          frames.push(first)
          if (response.length > 57) {
            const next = new Uint8Array(64)
            next.set(response.slice(57), 5)
            frames.push(next)
          }
          if ([0x53, 0x82, 0x52].includes(ins))
            await new Promise((resolve) => setTimeout(resolve, 2000))
        },
        transferIn() {
          return { data: frames.shift() }
        },
      }
      Object.defineProperty(navigator, 'usb', {
        value: Object.assign(new EventTarget(), { getDevices: async () => [device] }),
      })
    },
    Array.from(utils.arrayify(publicKey)),
  )

  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 1000))
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Real WebUSB' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('button', { name: 'Interactive Simulator' })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await page.getByRole('button', { name: 'Tron', exact: true }).click()
  await page.getByRole('button', { name: /实时日志/ }).click()
  const dialog = page.locator('dialog')
  const slow = page.getByText('unresponsive', { exact: true })
  const resumed = page.getByText('responsive', { exact: true })
  async function expectSilentRead(count: number) {
    await page.clock.fastForward(1500)
    await expect(slow).toHaveCount(count)
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: '读取 Tron 账户' })).toHaveCount(0)
    await page.clock.fastForward(500)
    await expect(resumed).toHaveCount(count)
  }
  const amount = page.getByLabel('金额 · TRX')
  await amount.fill('2.75')
  await page.getByRole('button', { name: '连接 imKey' }).click()
  await expectSilentRead(1)
  await expectSilentRead(2)
  await expect(page.locator('.accounts')).toContainText('v1.0.51')
  await expect(amount).toHaveValue('2.75')
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: '多链收银台' }).click()
  await page.getByRole('button', { name: '确认并签名' }).click()
  // Finish the signing operation's key read, then hold the actual signing APDU.
  await page.clock.fastForward(2000)
  await expect(resumed).toHaveCount(3)
  await expect(dialog).toHaveCount(0)
  await page.clock.fastForward(1499)
  await expect(dialog).toHaveCount(0)
  await page.clock.fastForward(1)
  await expect(slow).toHaveCount(4)
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('请在 imKey 上核对并确认')
  await page.clock.fastForward(500)
  await expect(resumed).toHaveCount(4)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('alert')).toContainText('USER_REJECTED')

  // A rejected signature must not leave confirmation enabled for standalone account reads.
  await page.getByRole('button', { name: '断开连接' }).click()
  await page.getByRole('button', { name: 'Ethereum', exact: true }).click()
  await page.getByRole('button', { name: 'eth_requestAccounts' }).click()
  await expectSilentRead(5)
  await page.getByRole('button', { name: 'Tron', exact: true }).click()
  await page.getByRole('button', { name: '读取 Tron 账户' }).click()
  await expectSilentRead(6)
  await expect(page.locator('.accounts')).toContainText('v1.0.51')
})
