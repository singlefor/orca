import { defineFixture } from '../../../component-fixtures/component-fixture'
import { BOT_SHARE_ERRORS } from '../../../../../shared/bots/bot-share-errors'
import { signedOutStore } from '../orca-cloud-sign-in-host-fixture'
import {
  base,
  builder,
  candidate,
  click,
  flow,
  linkedIn,
  longBot,
  never,
  ok,
  refused,
  settle,
  shared,
  stub
} from './bot-share-flow-fixture-helpers'

/** (a) Not shared: the bot, its parts, Publish link. */
export const notShared = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, null)
})
/** Opening: the link slot and the primary wait on the status read. */
export const opening = defineFixture({
  ...base,
  setup: () => stub({ prepare: never, status: never }),
  render: flow(builder)
})
/** (a) Preparing: not shared; the parts still build. */
export const preparing = defineFixture({
  ...base,
  setup: () => stub({ prepare: never }),
  render: flow(builder, null)
})
/** (c) Publishing. */
export const publishing = defineFixture({
  ...base,
  setup: () => stub({ publish: never }),
  render: flow(builder, null),
  interact: () => click('Publish link')
})
/** Published: the link, already copied. */
export const published = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
  }
})
/** (b) Shared, the bot changed since: Update link leads. */
export const sharedChanged = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, shared('digest-then'))
})
/** (b) Shared and up to date: Done leads. */
export const sharedUpToDate = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, shared('digest-now'))
})
/** (c) Updating. */
export const updating = defineFixture({
  ...base,
  setup: () => stub({ publish: never }),
  render: flow(builder, shared('digest-then')),
  interact: () => click('Update link')
})
/** Updated: same link, not copied again. */
export const updated = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, shared('digest-then')),
  interact: async () => {
    await click('Update link')
    await settle()
  }
})
/** Stop sharing, confirmed in the footer. */
export const stopConfirm = defineFixture({
  ...base,
  setup: () => stub(),
  render: flow(builder, shared('digest-then')),
  interact: () => click('Stop sharing')
})
/** (d) Publish refused. */
export const publishRefused = defineFixture({
  ...base,
  setup: () => stub({ publish: async () => refused(BOT_SHARE_ERRORS.avatarRefused) }),
  render: flow(builder, null),
  interact: async () => {
    await click('Publish link')
    await settle()
  }
})
/** (d) The link moved in another window: Reload. */
export const linkMoved = defineFixture({
  ...base,
  setup: () => stub({ publish: async () => refused(BOT_SHARE_ERRORS.moved) }),
  render: flow(builder, shared('digest-then')),
  interact: async () => {
    await click('Update link')
    await settle()
  }
})
/** (d) Orca Cloud unreachable. */
export const offline = defineFixture({
  ...base,
  setup: () => stub({ status: async () => refused('fetch failed') }),
  render: flow(builder)
})
/** Signed out of Orca. */
export const signedOut = defineFixture({
  ...base,
  store: signedOutStore(),
  setup: () => stub(),
  render: flow(builder)
})
/** (e) A secret blocks Publish. */
export const secretFound = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate({
            blocked: true,
            flags: [
              { where: 'skills/release-notes/SKILL.md', line: 6, kind: 'secret' },
              { where: 'SOUL.md', line: 3, kind: 'sudo' }
            ]
          })
        })
    }),
  render: flow(builder, null)
})
/** (e) Warnings only: Publish stays on. */
export const warnings = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate({
            flags: [
              { where: 'SOUL.md', line: 3, kind: 'sudo' },
              { where: 'SOUL.md', line: 9, kind: 'pipe-to-shell' }
            ]
          })
        })
    }),
  render: flow(builder, null)
})
/** Memory on, from the last published picks. */
export const memoryOn = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate(),
          last: { selection: { memory: ['MEMORY', 'people', 'release-process'] }, setupNote: '' }
        })
    }),
  render: flow(builder, null)
})
/** Empty parts read "None". */
export const emptyParts = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () => {
        const base = candidate()
        return ok({
          candidate: candidate({
            notIncluded: ['allowed-tools in orca', 'scripts/run.sh in orca'],
            available: { ...base.available, skills: [], schedules: [] },
            automationIds: { schedules: [], eventSuggestions: [] }
          })
        })
      }
    }),
  render: flow(builder, null)
})
/** A long name and purpose, no picture. */
export const longName = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () => {
        const base = candidate()
        return ok({
          candidate: candidate({
            bot: {
              ...base.bot,
              name: longBot.name,
              purpose:
                'Runs the weekly release train end to end: cuts the branch, drafts notes from merged PRs, chases blockers in Slack and posts the go or no-go.'
            }
          })
        })
      }
    }),
  render: flow(longBot, null)
})
/** A part's page: Back, its items, the footer stays. */
export const skillsPage = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate(),
          last: { selection: { skills: ['orca', 'website'] }, setupNote: '' }
        })
    }),
  render: flow(builder, null),
  interact: () => click('Skills')
})
/** Skills left out: a same-named copy, and ones the packager can't read. */
export const skillsLeftOut = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () =>
        ok({
          candidate: candidate({
            leftOut: [
              { kind: 'skill', name: 'orca', why: 'duplicate', from: 'team-skills' },
              { kind: 'skill', name: 'deploy', why: 'link' },
              { kind: 'skill', name: 'datasets', why: 'size' }
            ]
          })
        })
    }),
  render: flow(builder, null),
  interact: () => click('Skills')
})
/** Only skills that can't be shared: the Skills row reads None but still opens. */
export const skillsAllLeftOut = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () => {
        const base = candidate()
        return ok({
          candidate: candidate({
            bot: { ...base.bot, skills: [] },
            available: { ...base.available, skills: [] },
            leftOut: [{ kind: 'skill', name: 'deploy', why: 'link' }]
          })
        })
      }
    }),
  render: flow(builder, null)
})
/** A skill a linked project links in from outside itself: listed with the project, unticked. */
export const skillsLinkedIn = defineFixture({
  ...base,
  setup: () =>
    stub({
      prepare: async () => {
        const { available } = candidate()
        const skills = [{ ...available.skills[0], homePath: null }, linkedIn]
        return ok({ candidate: candidate({ available: { ...available, skills } }) })
      }
    }),
  render: flow(builder, null),
  interact: () => click('Skills')
})
