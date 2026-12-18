import { defineFixture } from '../../../component-fixtures/component-fixture'
import { BOT_SHARE_ERRORS } from '../../../../../shared/bots/bot-share-errors'
import { assertDialogFits, speakLong } from './bot-files-long-locale'
import {
  atWidth,
  builder,
  candidate,
  click,
  never,
  ok,
  refused,
  settle,
  shared,
  stageFlow,
  stub,
  typeInto,
  waitForText
} from './bot-share-flow-fixture-helpers'

export const publishing320 = defineFixture({
  ...atWidth(320),
  setup: () => stub({ publish: never }),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
    assertDialogFits('publishing 320')
  }
})

export const publishRefused320 = defineFixture({
  ...atWidth(320),
  setup: () => stub({ publish: async () => refused(BOT_SHARE_ERRORS.avatarRefused) }),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
    assertDialogFits('publish refused 320')
  }
})

export const publishRefused375 = defineFixture({
  ...atWidth(375),
  setup: () => stub({ publish: async () => refused(BOT_SHARE_ERRORS.avatarRefused) }),
  render: stageFlow(375, builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
    assertDialogFits('publish refused 375')
  }
})

export const publishRefused760 = defineFixture({
  ...atWidth(760),
  setup: () => stub({ publish: async () => refused(BOT_SHARE_ERRORS.avatarRefused) }),
  render: stageFlow(760, builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
    assertDialogFits('publish refused 760')
  }
})

export const published320 = defineFixture({
  ...atWidth(320),
  setup: () => stub(),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
    assertDialogFits('published 320')
  }
})

export const stopConfirm320 = defineFixture({
  ...atWidth(320),
  setup: () => stub(),
  render: stageFlow(320, builder, shared('digest-then')),
  interact: async () => {
    await click('Stop sharing')
    await settle()
    assertDialogFits('stop confirm 320')
  }
})

export const projectSkillBlocked320 = defineFixture({
  ...atWidth(320),
  setup: () =>
    stub({
      prepare: async () => {
        const base = candidate()
        return ok({
          candidate: candidate({
            bot: { ...base.bot, skills: [...base.bot.skills, { name: 'project-internal' }] },
            available: {
              ...base.available,
              skills: [
                ...base.available.skills,
                { name: 'project-internal', description: 'Project only', homePath: null }
              ]
            }
          })
        })
      }
    }),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await waitForText('Untick project skills to save')
    await settle()
    assertDialogFits('project skill blocked 320')
  }
})

export const longPseudo320 = defineFixture({
  ...atWidth(320),
  setup: () => stub(),
  render: stageFlow(320, builder, shared('digest-then'), true),
  interact: async () => {
    await speakLong()
    await waitForText('Sávé fílé')
    await settle()
    assertDialogFits('long pseudo 320')
  }
})

export const longPseudo375 = defineFixture({
  ...atWidth(375),
  setup: () => stub(),
  render: stageFlow(375, builder, null, true),
  interact: async () => {
    await speakLong()
    await waitForText('Sávé fílé')
    await settle()
    assertDialogFits('long pseudo 375')
  }
})

export const longPseudo760 = defineFixture({
  ...atWidth(760),
  setup: () => stub(),
  render: stageFlow(760, builder, shared('digest-then'), true),
  interact: async () => {
    await speakLong()
    await waitForText('Sávé fílé')
    await settle()
    assertDialogFits('long pseudo 760')
  }
})

export const noteEditedSave320 = defineFixture({
  ...atWidth(320),
  setup: () => {
    Reflect.set(window, '__orcaFixtureSaveInput', null)
    stub({
      prepare: async () =>
        ok({
          candidate: candidate({
            bot: { ...candidate().bot, setupNote: 'Connect Issues before the first digest.' }
          })
        }),
      saveExport: async (input) => {
        Reflect.set(window, '__orcaFixtureSaveInput', input)
        return {
          status: 'saved',
          fileName: 'release-notes.orca-bot',
          fileCount: 4,
          skillCount: 2,
          compressedBytes: 1024
        }
      }
    })
  },
  render: stageFlow(320, builder, null),
  interact: async () => {
    await waitForText('Setup note')
    await click('Setup note')
    await typeInto('[role="dialog"] textarea', 'Send the first update yourself.')
    await click('Save file')
    await waitForText('Saved release-notes.orca-bot')
    const input = Reflect.get(window, '__orcaFixtureSaveInput') as { setupNote?: string } | null
    if (input?.setupNote !== 'Send the first update yourself.') {
      throw new Error(`Save used the wrong note: ${JSON.stringify(input)}`)
    }
    assertDialogFits('note edited save 320')
  }
})

export const projectSkillUncheckSave320 = defineFixture({
  ...atWidth(320),
  setup: () => {
    Reflect.set(window, '__orcaFixtureSaveInput', null)
    stub({
      prepare: async (params) => {
        const base = candidate()
        const selectedWithoutProject = params?.skills?.filter((name) => name !== 'project-internal')
        if (selectedWithoutProject && !selectedWithoutProject.includes('project-internal')) {
          return ok({
            candidate: candidate({
              bot: {
                ...base.bot,
                skills: base.bot.skills.filter((skill) => skill.name !== 'project-internal')
              }
            })
          })
        }
        return ok({
          candidate: candidate({
            bot: { ...base.bot, skills: [...base.bot.skills, { name: 'project-internal' }] },
            available: {
              ...base.available,
              skills: [
                ...base.available.skills,
                { name: 'project-internal', description: 'Project only', homePath: null }
              ]
            }
          })
        })
      },
      saveExport: async (input) => {
        Reflect.set(window, '__orcaFixtureSaveInput', input)
        return {
          status: 'saved',
          fileName: 'release-notes.orca-bot',
          fileCount: 3,
          skillCount: 2,
          compressedBytes: 1024
        }
      }
    })
  },
  render: stageFlow(320, builder, null),
  interact: async () => {
    await waitForText('Untick project skills to save')
    await click('Skills')
    await waitForText('project-internal')
    await waitForText('Save file')
    const tick = document.querySelector<HTMLButtonElement>('button[aria-label="project-internal"]')
    tick?.click()
    await settle()
    await click('Save file')
    await waitForText('Saved release-notes.orca-bot')
    if (!Reflect.get(window, '__orcaFixtureSaveInput')) {
      throw new Error('Save file did not run after unticking the project skill')
    }
    assertDialogFits('project skill uncheck save 320')
  }
})

export const skillsPage320 = defineFixture({
  ...atWidth(320),
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate(),
          last: { selection: { skills: ['orca', 'website'] }, setupNote: '' }
        })
    }),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await click('Skills')
    await settle()
    assertDialogFits('skills drill-in 320')
  }
})
