import type {
  BotFileDiscardResult,
  BotFileImportResult,
  BotFileSaveResult
} from '../../shared/bots/bot-file-transfer'

export type BotFilesApi = {
  saveExport: (input: {
    botId: string
    candidateId: string
    setupNote: string
  }) => Promise<BotFileSaveResult>
  chooseImport: () => Promise<BotFileImportResult>
  discardImport: (input: { reviewId: string }) => Promise<BotFileDiscardResult>
}
