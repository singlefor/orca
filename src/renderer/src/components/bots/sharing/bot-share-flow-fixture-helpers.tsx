import { useEffect, useState, type ReactNode } from 'react'
import { toast, Toaster } from 'sonner'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotShareCandidateSummary } from '../../../../../shared/bots/bot-package'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { ORCA_CONNECTED } from '../orca-sign-in.test-fixture'
import { BotShareFlow } from './BotShareFlow'
import type { BotShareLink } from './use-bot-share-link'
import { LongLocaleCleanup } from './bot-files-long-locale'

export const builder: Bot = {
  id: 'bot-builder',
  name: 'Bot builder',
  hostId: 'local',
  folder: 'bot-builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: 'mascot:M1',
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}
export const longBot: Bot = {
  ...builder,
  id: 'bot-long',
  name: 'Release captain for platform, desktop and mobile trains',
  avatar: null
}

const URL = 'https://app.onorca.dev/bots/share/k7Qm2xR9vTb4'

export function candidate(
  change: Partial<BotShareCandidateSummary> = {}
): BotShareCandidateSummary {
  return {
    candidateId: 'c1',
    packageId: 'package-1',
    versionId: 'version-c1',
    botDigest: 'digest-now',
    archiveSha256: 'sha',
    compressedBytes: 1,
    fileCount: 1,
    totalBytes: 1,
    bot: {
      schemaVersion: 1,
      name: 'Bot builder',
      purpose: 'Builds and maintains Orca bots for the team.',
      agentHint: 'claude',
      skills: [{ name: 'orca' }, { name: 'website' }],
      tools: [],
      connectors: [],
      schedules: [],
      eventSuggestions: [],
      memory: []
    },
    files: [],
    leftOut: [],
    notIncluded: [],
    rewritten: [],
    available: {
      soulLines: 19,
      skills: [
        {
          name: 'orca',
          description: 'Drive Orca worktrees, terminals and the browser',
          homePath: 'skills/orca'
        },
        {
          name: 'website',
          description: 'Edit and deploy the marketing site',
          homePath: 'skills/website'
        },
        {
          name: 'release-notes',
          description: 'Draft notes from merged PRs',
          homePath: 'skills/release-notes'
        }
      ],
      schedules: [
        { automationId: 'a1', name: 'Weekly bot digest', rrule: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9' }
      ],
      eventSuggestions: [],
      tools: [
        { name: 'Issues', url: 'https://issues.example.com/mcp' },
        { name: 'Browser', url: 'https://browser.example.com/mcp' }
      ],
      memory: ['MEMORY', 'people', 'release-process', 'repos', 'style', 'tools', 'ideas'].map(
        (topic) => ({ topic, lines: 12 })
      )
    },
    automationIds: { schedules: ['a1'], eventSuggestions: [] },
    flags: [],
    blocked: false,
    expiresAt: '2099-01-01T00:00:00.000Z',
    ...change
  }
}

export const never = (): Promise<never> => new Promise(() => {})
export const ok = (result: unknown) => ({ ok: true, result })
export const refused = (code: string) => ({
  ok: false,
  error: { code: 'runtime_error', message: code }
})

type Answers = {
  prepare?: (params?: { skills?: string[] }) => Promise<unknown>
  status?: () => Promise<unknown>
  publish?: () => Promise<unknown>
  saveExport?: (input: unknown) => Promise<unknown>
}

export function stub(answers: Answers = {}): void {
  const runtime: unknown = window.api.runtime
  Reflect.set(window.api, 'ui', { ...window.api.ui, writeClipboardText: async () => undefined })
  Reflect.set(window.api, 'botFiles', {
    saveExport: answers.saveExport ?? (async () => ({ status: 'cancelled' })),
    chooseImport: async () => ({ status: 'cancelled' }),
    discardImport: async () => ({ discarded: true })
  })
  Reflect.set(window.api, 'runtime', {
    ...(typeof runtime === 'object' ? runtime : {}),
    call: async ({ method, params }: { method: string; params?: { skills?: string[] } }) => {
      if (method === 'bots.share.prepare') {
        return answers.prepare ? answers.prepare(params) : ok({ candidate: candidate() })
      }
      if (method === 'bots.share.status') {
        return answers.status ? answers.status() : ok({ status: 'ok', value: [] })
      }
      if (method === 'bots.share.publish') {
        return answers.publish
          ? answers.publish()
          : ok({
              status: 'ok',
              value: {
                share: { id: 's1', url: URL, pinnedVersionId: 'v2' },
                version: { versionId: 'v2', packageDigest: 'digest-now' }
              }
            })
      }
      if (method === 'bots.share.stop') {
        return ok({ status: 'ok', value: true })
      }
      return refused(method)
    }
  })
}

export const shared = (digest: string): BotShareLink => ({
  shareId: 's1',
  url: URL,
  versionId: 'v1',
  updatedAt: '2026-11-09T20:12:00.000Z',
  digest
})

export async function click(name: string): Promise<void> {
  for (let tries = 0; tries < 60; tries++) {
    const button = [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find(
      (entry) => entry.textContent?.trim().startsWith(name) && !entry.hasAttribute('disabled')
    )
    if (button) {
      button.click()
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const buttons = [...document.querySelectorAll<HTMLElement>('button,[role="button"]')]
    .map(
      (entry) =>
        `${entry.textContent?.trim() ?? ''}[${entry.hasAttribute('disabled') ? 'off' : 'on'}]`
    )
    .join(' | ')
  throw new Error(`Fixture has no enabled button "${name}". Buttons: ${buttons}`)
}
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300))

const fixtureSettings = {
  settings: { ...getDefaultSettings('/home/fixture'), uiLanguage: 'en' as const }
}
export const base = {
  width: 760,
  store: { ...fixtureSettings, orcaProfileAuthStatus: ORCA_CONNECTED }
}
export const flow = (bot: Bot, link?: BotShareLink | null) => () => (
  <BotShareFlow bot={bot} link={link} onClose={() => {}} />
)

export const linkedIn = {
  name: 'electron',
  description: 'Drive the desktop app: open windows, click through flows and capture screenshots',
  homePath: null,
  optInFrom: 'team-skills',
  optInKey: 'team-skills-electron'
}

export type Viewport = 320 | 375 | 760

/** A transformed box gives the fixed dialog the same width it gets at this viewport. */
function FlowStage({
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

export const stageFlow =
  (viewport: Viewport, bot: Bot, link?: BotShareLink | null, long = false) =>
  () => (
    <FlowStage viewport={viewport}>
      {long ? <LongLocaleCleanup /> : null}
      <BotShareFlow bot={bot} link={link} onClose={() => {}} />
    </FlowStage>
  )

const stageBase = {
  width: 320,
  store: { ...fixtureSettings, orcaProfileAuthStatus: ORCA_CONNECTED }
}
export const atWidth = (width: Viewport) => ({ ...stageBase, width })

export async function waitForText(text: string): Promise<void> {
  for (let tries = 0; tries < 80; tries++) {
    if (document.body.textContent?.includes(text)) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Fixture did not show "${text}". Body: ${document.body.innerText.slice(0, 600)}`)
}

function buttonStartingWith(name: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((entry) =>
    entry.textContent?.trim().startsWith(name)
  )
  if (!button) {
    const buttons = [...document.querySelectorAll('button')]
      .map((entry) => `${entry.textContent?.trim() ?? ''}[${entry.disabled ? 'off' : 'on'}]`)
      .join(' | ')
    throw new Error(`Fixture has no button "${name}". Buttons: ${buttons}`)
  }
  return button
}

export function assertDisabled(name: string): void {
  if (!buttonStartingWith(name).disabled) {
    throw new Error(`Fixture button "${name}" was not disabled`)
  }
}

export async function typeInto(selector: string, text: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)
  if (!field) {
    throw new Error(`Fixture has no field ${selector}`)
  }
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  Reflect.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await new Promise((resolve) => setTimeout(resolve, 50))
}
