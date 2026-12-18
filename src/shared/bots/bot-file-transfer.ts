import type { BotShareReview } from './bot-share-received'

export const BOT_FILE_EXTENSION = '.orca-bot'

export type BotFileSaveResult =
  | {
      status: 'saved'
      fileName: string
      fileCount: number
      skillCount: number
      compressedBytes: number
    }
  | { status: 'cancelled' }
  | { status: 'expired' | 'secret' | 'failed' }

export type BotFileImportResult =
  | { status: 'ready'; review: BotShareReview }
  | { status: 'cancelled' }
  | { status: 'invalid' | 'unsupported' | 'secret' | 'failed' }

export type BotFileDiscardResult = { discarded: boolean }
