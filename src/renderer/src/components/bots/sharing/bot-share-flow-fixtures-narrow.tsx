import { defineFixture } from '../../../component-fixtures/component-fixture'
import { assertDialogFits } from './bot-files-long-locale'
import {
  assertDisabled,
  atWidth,
  builder,
  click,
  never,
  settle,
  shared,
  stageFlow,
  stub,
  waitForText
} from './bot-share-flow-fixture-helpers'

export const narrow320 = defineFixture({
  ...atWidth(320),
  setup: () => stub(),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await waitForText('Save file')
    await settle()
    assertDialogFits('not shared 320')
  }
})

export const narrow375 = defineFixture({
  ...atWidth(375),
  setup: () => stub(),
  render: stageFlow(375, builder, null),
  interact: async () => {
    await waitForText('Save file')
    await settle()
    assertDialogFits('not shared 375')
  }
})

export const narrow760 = defineFixture({
  ...atWidth(760),
  setup: () => stub(),
  render: stageFlow(760, builder, null),
  interact: async () => {
    await waitForText('Save file')
    await settle()
    assertDialogFits('not shared 760')
  }
})

export const shared320 = defineFixture({
  ...atWidth(320),
  setup: () => stub(),
  render: stageFlow(320, builder, shared('digest-then')),
  interact: async () => {
    await waitForText('Save file')
    await settle()
    assertDialogFits('shared 320')
  }
})

export const shared760 = defineFixture({
  ...atWidth(760),
  setup: () => stub(),
  render: stageFlow(760, builder, shared('digest-then')),
  interact: async () => {
    await waitForText('Save file')
    await settle()
    assertDialogFits('shared 760')
  }
})

export const savingFile320 = defineFixture({
  ...atWidth(320),
  setup: () => stub({ saveExport: never }),
  render: stageFlow(320, builder, null),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDisabled('Publish link')
    assertDisabled('Cancel')
    assertDialogFits('saving file 320')
  }
})

export const savingFile375 = defineFixture({
  ...atWidth(375),
  setup: () => stub({ saveExport: never }),
  render: stageFlow(375, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDisabled('Update link')
    assertDisabled('Stop sharing')
    assertDisabled('Done')
    assertDialogFits('saving file 375')
  }
})

export const savingFile760 = defineFixture({
  ...atWidth(760),
  setup: () => stub({ saveExport: never }),
  render: stageFlow(760, builder, null),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDisabled('Publish link')
    assertDialogFits('saving file 760')
  }
})

export const saveSuccess320 = defineFixture({
  ...atWidth(320),
  setup: () =>
    stub({
      saveExport: async () => ({
        status: 'saved',
        fileName: 'release-notes.orca-bot',
        fileCount: 4,
        skillCount: 2,
        compressedBytes: 1024
      })
    }),
  render: stageFlow(320, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await waitForText('Saved release-notes.orca-bot')
    assertDialogFits('save saved 320')
  }
})

export const saveCancelled320 = defineFixture({
  ...atWidth(320),
  setup: () => stub({ saveExport: async () => ({ status: 'cancelled' }) }),
  render: stageFlow(320, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDialogFits('save cancelled 320')
  }
})

export const saveCancelled760 = defineFixture({
  ...atWidth(760),
  setup: () => stub({ saveExport: async () => ({ status: 'cancelled' }) }),
  render: stageFlow(760, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDialogFits('save cancelled 760')
  }
})

export const saveCancelled375 = defineFixture({
  ...atWidth(375),
  setup: () => stub({ saveExport: async () => ({ status: 'cancelled' }) }),
  render: stageFlow(375, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await settle()
    assertDialogFits('save cancelled 375')
  }
})

export const saveSuccess760 = defineFixture({
  ...atWidth(760),
  setup: () =>
    stub({
      saveExport: async () => ({
        status: 'saved',
        fileName: 'release-notes.orca-bot',
        fileCount: 4,
        skillCount: 2,
        compressedBytes: 1024
      })
    }),
  render: stageFlow(760, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await waitForText('Saved release-notes.orca-bot')
    assertDialogFits('save saved 760')
  }
})

export const saveSuccess375 = defineFixture({
  ...atWidth(375),
  setup: () =>
    stub({
      saveExport: async () => ({
        status: 'saved',
        fileName: 'release-notes.orca-bot',
        fileCount: 4,
        skillCount: 2,
        compressedBytes: 1024
      })
    }),
  render: stageFlow(375, builder, shared('digest-then')),
  interact: async () => {
    await click('Save file')
    await waitForText('Saved release-notes.orca-bot')
    assertDialogFits('save saved 375')
  }
})
