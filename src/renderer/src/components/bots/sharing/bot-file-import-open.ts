import { useSyncExternalStore } from 'react'
import type { BotFileImportResult } from '../../../../../shared/bots/bot-file-transfer'

let opened = 0
let current: number | null = null
let returnFocus: HTMLElement | null = null
const listeners = new Set<() => void>()
const pending = new Map<number, Promise<BotFileImportResult>>()

function publish(next: number | null): void {
  current = next
  for (const listener of listeners) {
    listener()
  }
}

export function openBotFileImport(): void {
  // Keep the entry control that opened the flow so closing returns keyboard focus to it, even
  // though the shared menu closes before the native picker finishes.
  if (current === null && typeof document !== 'undefined') {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  opened += 1
  publish(opened)
}

export function closeBotFileImport(): void {
  pending.clear()
  publish(null)
  queueMicrotask(() => {
    const target = returnFocus
    returnFocus = null
    if (target?.isConnected) {
      target.focus()
    }
  })
}

/** Starts the one native picker for this opening. React StrictMode replays the mount effect, so
 *  re-subscribing to the same token joins the in-flight promise instead of opening a second dialog. */
export function requestBotFileImport(token: number): Promise<BotFileImportResult> {
  let request = pending.get(token)
  if (!request) {
    for (const stale of pending.keys()) {
      if (stale !== token) {
        pending.delete(stale)
      }
    }
    request = window.api.botFiles.chooseImport()
    pending.set(token, request)
    // A cancelled check, or a newer opening, still finishes in main: release the review it made
    // instead of leaving it in the cache until the window closes. StrictMode replays share the same
    // token, so `current === token` keeps the review for the active mount.
    void request.then(
      (result) => {
        if (result.status === 'ready' && current !== token) {
          void window.api.botFiles
            .discardImport({ reviewId: result.review.reviewId })
            .catch(() => undefined)
        }
      },
      () => undefined
    )
  }
  return request
}

/** Test-only reset; production opens a new token on every entry. */
export function resetBotFileImportForTests(): void {
  opened = 0
  current = null
  returnFocus = null
  pending.clear()
  listeners.clear()
}

export function useBotFileImportRequest(): number | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current
  )
}
