// 文本中的命令风险识别：把下载管道到 shell、sudo 和 curl 外传本地文件拆成独立模块，
// 让扫描器保持可读且每行只计算一次命令词。
import { getCommandTokenPathBasename } from '../shell/command-resolution/command-token-scanner'

export type BotCommandFlagKind = 'pipe-to-shell' | 'sudo' | 'sends-file'

const FETCH_TOOLS = new Set([
  'curl',
  'wget',
  'irm',
  'iwr',
  'invoke-restmethod',
  'invoke-webrequest'
])
const SHELLS = new Set([
  'sh',
  'bash',
  'zsh',
  'dash',
  'ksh',
  'fish',
  'pwsh',
  'powershell',
  'cmd',
  'iex',
  'invoke-expression',
  'python',
  'python3',
  'node',
  'perl',
  'ruby'
])
const COMMAND_SEPARATORS = new Set(['|', '||', '&&', ';'])
// `bash <(curl …)`、`sh -c "$(curl …)"`、`iex (irm …)` 与 `iex ((New-Object Net.WebClient).DownloadString(…))`
// 和管道一样会直接执行下载内容。
const FETCH_SUBSTITUTION =
  /(?:<\(|\$\(|\b(?:iex|invoke-expression)\s*\(+)\s*(?:curl|wget|irm|iwr|invoke-restmethod|invoke-webrequest)\b|\b(?:iex|invoke-expression)\s*\(+\s*new-object\b/i
// curl 将选项值作为请求体发送；`@file` 会让该值成为本地文件。
const DATA_OPTION = /^(?:-d|--data(?:-binary|-raw|-urlencode|-ascii)?|--json)$/
const FORM_OPTION = /^(?:-F|--form)$/
const UPLOAD_OPTION = /^(?:-T|--upload-file)$/
// 带空格的 Windows 引号路径（如 "C:\Program Files\sudo.exe"）按 shell 语义作为一个命令词。
const COMMAND_WORD = /"[a-z]:[\\/][^"|&;]*"|\S+/gi

/** 该词是否位于命令起始处：行首、管道/&&/; 之后或 shell 提示符 `$` 之后。 */
function startsCommand(words: readonly string[], index: number): boolean {
  return index === 0 || COMMAND_SEPARATORS.has(words[index - 1]) || words[index - 1] === '$'
}

/** 把行拆成命令词：管道、&&、; 独立成词，并去掉包裹引号。 */
function commandWords(line: string): string[] {
  const words: string[] = []
  for (const token of line.replace(/\|\|?|&&|;/g, ' $& ').match(COMMAND_WORD) ?? []) {
    const quotedArgument = token.startsWith('"') && !startsCommand(words, words.length)
    for (const piece of quotedArgument ? token.split(/\s+/) : [token]) {
      const word = piece.replace(/^["'`(]+|["'`)]+$/g, '')
      if (word) {
        words.push(word)
      }
    }
  }
  return words
}

/** 词所表示的命令：`/usr/bin/curl`、`curl`、`C:\Windows\System32\curl.exe` 等价；
 *  选项返回空，避免把 `-d@C:\temp\curl.exe` 当命令。 */
function commandName(word: string): string {
  if (word.startsWith('-')) {
    return ''
  }
  return getCommandTokenPathBasename(word)
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

function pipesToShell(words: readonly string[], line: string): boolean {
  if (FETCH_SUBSTITUTION.test(line)) {
    return true
  }
  let fetched = false
  for (let index = 0; index < words.length; index++) {
    const name = commandName(words[index])
    if (FETCH_TOOLS.has(name)) {
      fetched = true
    } else if (fetched && words[index] === '|') {
      let next = index + 1
      while (next < words.length && commandName(words[next]) === 'sudo') {
        next++
      }
      if (next < words.length && SHELLS.has(commandName(words[next]))) {
        return true
      }
    }
  }
  return false
}

/** `sudo` 位于命令起始处：行首或管道、&&、; 之后。 */
function runsSudo(words: readonly string[]): boolean {
  return words.some(
    (word, index) =>
      commandName(word) === 'sudo' && index + 1 < words.length && startsCommand(words, index)
  )
}

/** curl 发送本地文件：`-d @file`、`--json @file`、`-F field=@file` 或 `-T file`。 */
function sendsFile(words: readonly string[]): boolean {
  let curl = false
  for (let index = 0; index < words.length; index++) {
    const word = words[index]
    if (commandName(word) === 'curl') {
      curl = true
      continue
    }
    if (!curl) {
      continue
    }
    if (COMMAND_SEPARATORS.has(word)) {
      curl = false
      continue
    }
    const equals = word.startsWith('--') ? word.indexOf('=') : -1
    const option = equals === -1 ? word : word.slice(0, equals)
    const value = equals === -1 ? (words[index + 1] ?? '') : word.slice(equals + 1)
    if (
      UPLOAD_OPTION.test(option) ||
      (DATA_OPTION.test(option) && value.startsWith('@')) ||
      (FORM_OPTION.test(option) && /^[^=]*=[@<]/.test(value)) ||
      /^-d@|^-F[^=]*=[@<]/.test(word)
    ) {
      return true
    }
  }
  return false
}

/** 一行上的命令告警，按固定顺序每类最多一个。 */
export function commandFlags(line: string): BotCommandFlagKind[] {
  const words = commandWords(line)
  const flags: BotCommandFlagKind[] = []
  if (pipesToShell(words, line)) {
    flags.push('pipe-to-shell')
  }
  if (runsSudo(words)) {
    flags.push('sudo')
  }
  if (sendsFile(words)) {
    flags.push('sends-file')
  }
  return flags
}
