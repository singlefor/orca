// Import states of a local Bot file, at the narrow and desktop widths, without booting Electron.
import { StrictMode, useEffect, useState, type ReactNode } from 'react'
import { toast, Toaster } from 'sonner'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import type { BotFileImportResult } from '../../../../../shared/bots/bot-file-transfer'
import type { BotShareReview } from '../../../../../shared/bots/bot-share-received'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { BotFileImportFlow } from './BotFileImportFlow'
import {
  openBotFileImport,
  resetBotFileImportForTests,
  useBotFileImportRequest
} from './bot-file-import-open'
import { assertDialogFits, LongLocaleCleanup, speakLong } from './bot-files-long-locale'

type Viewport = 320 | 375 | 760

const never = (): Promise<never> => new Promise(() => {})

const review: BotShareReview = {
  reviewId: 'review-file-1',
  origin: 'file',
  shareId: null,
  versionId: 'v1',
  publisher: null,
  publishedAt: '2026-12-18T00:00:00.000Z',
  bot: {
    schemaVersion: 1,
    name: 'Release notes',
    purpose: 'Writes release notes from merged pull requests.',
    agentHint: 'claude',
    skills: [{ name: 'changelog' }],
    tools: [
      {
        id: 't1',
        name: 'Issues',
        url: 'https://issues.example.com/mcp',
        headerNames: ['Authorization']
      }
    ],
    connectors: [],
    schedules: [
      {
        id: 's1',
        name: 'Weekly digest',
        prompt: 'Post the weekly digest.',
        rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9',
        results: 'chat'
      }
    ],
    eventSuggestions: [],
    memory: [{ topic: 'people' }],
    setupNote: 'Connect Issues before the first digest.'
  },
  files: [
    { path: 'MEMORY.md', text: '# Memory\n', flags: [] },
    {
      path: 'SOUL.md',
      text: '# Release notes\nDraft from merged pull requests.\n',
      flags: []
    },
    {
      path: 'skills/changelog/SKILL.md',
      text: '---\nname: changelog\ndescription: Release note style\n---\nKeep it short.\n',
      flags: []
    }
  ],
  flags: [],
  leftOut: [],
  avatarDataUrl: null
}

type Outcome = BotFileImportResult | (() => Promise<BotFileImportResult>)

function stubImport(
  outcome: Outcome,
  onChoose?: () => void,
  onDiscard?: (id: string) => void
): void {
  resetBotFileImportForTests()
  Reflect.set(window, '__orcaFixtureImportCalls', 0)
  Reflect.set(window.api, 'botFiles', {
    chooseImport: async () => {
      Reflect.set(
        window,
        '__orcaFixtureImportCalls',
        Number(Reflect.get(window, '__orcaFixtureImportCalls') ?? 0) + 1
      )
      onChoose?.()
      return typeof outcome === 'function' ? outcome() : outcome
    },
    discardImport: async ({ reviewId }: { reviewId: string }) => {
      onDiscard?.(reviewId)
      return { discarded: true }
    }
  })
  openBotFileImport()
}

function ImportStage({
  viewport,
  children
}: {
  viewport: Viewport
  children: ReactNode
}): React.JSX.Element {
  const [box, setBox] = useState<HTMLElement | null>(null)
  useEffect(
    () => () => {
      toast.dismiss()
    },
    []
  )
  return (
    <div
      ref={setBox}
      className="relative translate-x-0 bg-background"
      style={{ width: viewport - 32, height: 680 }}
    >
      {box ? (
        <PortalContainerContext.Provider value={box}>
          {children}
          <Toaster />
        </PortalContainerContext.Provider>
      ) : null}
    </div>
  )
}

function ImportMount({
  viewport,
  long = false,
  strict = false
}: {
  viewport: Viewport
  long?: boolean
  strict?: boolean
}): React.JSX.Element {
  const request = useBotFileImportRequest()
  const flow = request ? (
    <BotFileImportFlow key={request} request={request} />
  ) : (
    <p>Import closed</p>
  )
  return (
    <ImportStage viewport={viewport}>
      {long ? <LongLocaleCleanup /> : null}
      {strict ? <StrictMode>{flow}</StrictMode> : flow}
    </ImportStage>
  )
}

async function waitForText(text: string): Promise<void> {
  for (let tries = 0; tries < 80; tries++) {
    if (document.body.textContent?.includes(text)) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Fixture did not show "${text}". Body: ${document.body.innerText.slice(0, 600)}`)
}

async function waitForDialog(): Promise<void> {
  for (let tries = 0; tries < 80; tries++) {
    if (document.querySelector('[data-slot="dialog-content"]')) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('Fixture did not render a dialog')
}

function clickButtonStartingWith(name: string): void {
  const button = [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find(
    (entry) => entry.textContent?.trim().startsWith(name) && !entry.hasAttribute('disabled')
  )
  if (!button) {
    const buttons = [...document.querySelectorAll('button,[role="button"]')]
      .map(
        (entry) =>
          `${entry.textContent?.trim() ?? ''}[${entry.hasAttribute('disabled') ? 'off' : 'on'}]`
      )
      .join(' | ')
    throw new Error(`Fixture has no enabled button "${name}". Buttons: ${buttons}`)
  }
  button.click()
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300))

const fixtureSettings = {
  settings: { ...getDefaultSettings('/home/fixture'), uiLanguage: 'en' as const }
}
const base = { width: 320, store: fixtureSettings }
const atWidth = (width: Viewport) => ({ ...base, width })
const mount =
  (viewport: Viewport, options: { long?: boolean; strict?: boolean } = {}) =>
  () => <ImportMount viewport={viewport} {...options} />

export const checking320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport(never),
  render: mount(320),
  interact: async () => {
    await waitForText('Checking Bot file…')
    await settle()
    assertDialogFits('checking 320')
  }
})

export const checking375 = defineFixture({
  ...atWidth(375),
  setup: () => stubImport(never),
  render: mount(375),
  interact: async () => {
    await waitForText('Checking Bot file…')
    await settle()
    assertDialogFits('checking 375')
  }
})

export const checking760 = defineFixture({
  ...atWidth(760),
  setup: () => stubImport(never),
  render: mount(760),
  interact: async () => {
    await waitForText('Checking Bot file…')
    await settle()
    assertDialogFits('checking 760')
  }
})

export const strictModeChecking320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport(never),
  render: mount(320, { strict: true }),
  interact: async () => {
    await waitForText('Checking Bot file…')
    await settle()
    if (Reflect.get(window, '__orcaFixtureImportCalls') !== 1) {
      throw new Error(
        `StrictMode opened the picker ${String(Reflect.get(window, '__orcaFixtureImportCalls'))} times`
      )
    }
    assertDialogFits('strict mode checking 320')
  }
})

export const errorInvalid320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport({ status: 'invalid' }),
  render: mount(320),
  interact: async () => {
    await waitForText('not a valid, intact Orca Bot file')
    await settle()
    assertDialogFits('invalid 320')
  }
})

export const errorSecret375 = defineFixture({
  ...atWidth(375),
  setup: () => stubImport({ status: 'secret' }),
  render: mount(375),
  interact: async () => {
    await waitForText('Ask the sender to remove it')
    await settle()
    assertDialogFits('secret 375')
  }
})

export const errorUnsupported760 = defineFixture({
  ...atWidth(760),
  setup: () => stubImport({ status: 'unsupported' }),
  render: mount(760),
  interact: async () => {
    await waitForText('made by a newer Orca')
    await settle()
    assertDialogFits('unsupported 760')
  }
})

export const errorFailed320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport({ status: 'failed' }),
  render: mount(320),
  interact: async () => {
    await waitForText('Orca could not read this Bot file')
    await settle()
    assertDialogFits('failed 320')
  }
})

export const cancelPicker760 = defineFixture({
  ...atWidth(760),
  setup: () => stubImport({ status: 'cancelled' }),
  render: mount(760),
  interact: async () => {
    await waitForText('Import closed')
    await settle()
    if (document.querySelector('[data-slot="dialog-content"]')) {
      throw new Error('Cancelled picker left a dialog open')
    }
  }
})

export const cancelError320 = defineFixture({
  ...atWidth(320),
  setup: () =>
    stubImport({ status: 'invalid' }, undefined, (id) => Reflect.set(window, '__discarded', id)),
  render: mount(320),
  interact: async () => {
    await waitForText('not a valid, intact Orca Bot file')
    clickButtonStartingWith('Cancel')
    await waitForText('Import closed')
    await settle()
    if (document.querySelector('[data-slot="dialog-content"]')) {
      throw new Error('Cancelled error dialog remained open')
    }
  }
})

export const review320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport({ status: 'ready', review }),
  render: mount(320),
  interact: async () => {
    await waitForText('Release notes')
    await settle()
    if (!document.activeElement?.textContent?.includes('Release notes')) {
      throw new Error('Review did not focus its non-action heading')
    }
    assertDialogFits('review 320')
  }
})

export const review375 = defineFixture({
  ...atWidth(375),
  setup: () =>
    stubImport({ status: 'ready', review }, undefined, (id) =>
      Reflect.set(window, '__orcaDiscardedReview', id)
    ),
  render: mount(375),
  interact: async () => {
    await waitForText('Release notes')
    await settle()
    clickButtonStartingWith('Not now')
    await waitForText('Import closed')
    if (Reflect.get(window, '__orcaDiscardedReview') !== 'review-file-1') {
      throw new Error('Closing the review did not discard its review snapshot')
    }
  }
})

export const review760 = defineFixture({
  ...atWidth(760),
  setup: () => stubImport({ status: 'ready', review }),
  render: mount(760),
  interact: async () => {
    await waitForText('Release notes')
    await settle()
    assertDialogFits('review 760')
  }
})

export const reviewSetupNote320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport({ status: 'ready', review }),
  render: mount(320),
  interact: async () => {
    await waitForText('Setup note')
    clickButtonStartingWith('Setup note')
    await waitForText('Connect Issues before the first digest.')
    await settle()
    assertDialogFits('review setup note 320')
  }
})

export const longPseudo320 = defineFixture({
  ...atWidth(320),
  setup: () => stubImport({ status: 'invalid' }),
  render: mount(320, { long: true }),
  interact: async () => {
    await waitForText('not a valid, intact Orca Bot file')
    await speakLong()
    await settle()
    if (!document.body.textContent?.includes('[')) {
      throw new Error('Long pseudo locale was not applied')
    }
    assertDialogFits('long pseudo error 320')
  }
})

export const longPseudo375 = defineFixture({
  ...atWidth(375),
  setup: () => stubImport(never),
  render: mount(375, { long: true }),
  interact: async () => {
    await waitForDialog()
    await speakLong()
    await settle()
    if (!document.body.textContent?.includes('[')) {
      throw new Error('Long pseudo locale was not applied')
    }
    assertDialogFits('long pseudo checking 375')
  }
})

export const longPseudo760 = defineFixture({
  ...atWidth(760),
  setup: () => stubImport({ status: 'ready', review }),
  render: mount(760, { long: true }),
  interact: async () => {
    await waitForText('Release notes')
    await speakLong()
    await settle()
    if (!document.body.textContent?.includes('[')) {
      throw new Error('Long pseudo locale was not applied')
    }
    assertDialogFits('long pseudo review 760')
  }
})
