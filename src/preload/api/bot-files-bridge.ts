import { ipcRenderer } from 'electron'
import type {
  BotFileDiscardResult,
  BotFileImportResult,
  BotFileSaveResult
} from '../../shared/bots/bot-file-transfer'
import type { BotFilesApi } from './bot-files-api'

export const botFilesApi: BotFilesApi = {
  saveExport: (input) =>
    ipcRenderer.invoke('botFiles:saveExport', input) as Promise<BotFileSaveResult>,
  chooseImport: () => ipcRenderer.invoke('botFiles:chooseImport') as Promise<BotFileImportResult>,
  discardImport: (input) =>
    ipcRenderer.invoke('botFiles:discardImport', input) as Promise<BotFileDiscardResult>
}
