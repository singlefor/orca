// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeBotFileImport,
  openBotFileImport,
  requestBotFileImport,
  resetBotFileImportForTests
} from './bot-file-import-open'

const chooseImport = vi.fn()
const discardImport = vi.fn(async () => ({ discarded: true }))

beforeEach(() => {
  resetBotFileImportForTests()
  chooseImport.mockReset()
  discardImport.mockClear()
  Reflect.set(window, 'api', { botFiles: { chooseImport, discardImport } })
  document.body.replaceChildren()
})

describe('bot file import opening', () => {
  it('opens one native picker for a StrictMode replay and discards a stale ready review', async () => {
    let finishFirst: (value: unknown) => void = () => {}
    chooseImport
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          })
      )
      .mockResolvedValueOnce({ status: 'cancelled' })

    openBotFileImport()
    const first = requestBotFileImport(1)
    const replay = requestBotFileImport(1)
    expect(replay).toBe(first)
    expect(chooseImport).toHaveBeenCalledTimes(1)

    openBotFileImport()
    const second = requestBotFileImport(2)
    expect(chooseImport).toHaveBeenCalledTimes(2)
    finishFirst({ status: 'ready', review: { reviewId: 'stale-review' } })
    await Promise.all([first, second])
    await Promise.resolve()

    expect(discardImport).toHaveBeenCalledWith({ reviewId: 'stale-review' })
  })

  it('closes back to the entry control and returns keyboard focus', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'From a file…'
    document.body.append(trigger)
    trigger.focus()
    openBotFileImport()
    chooseImport.mockReturnValueOnce(new Promise(() => {}))
    void requestBotFileImport(1)

    closeBotFileImport()
    await Promise.resolve()
    expect(document.activeElement).toBe(trigger)
  })
})
