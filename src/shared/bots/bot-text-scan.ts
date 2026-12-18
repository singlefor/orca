// The one place that reads bot text for risk: secret lines left out on import, and flags on what a shared
// bot carries (secrets, risky setup commands, hidden characters). A flag is a reason to look; no flag
// never means the text is safe.
import { redactProviderTokens, redactString } from '../observability/redactor'
import { redactCredentialAssignments } from '../observability/credential-assignment-redaction'
import { commandFlags } from './bot-text-command-flags'

// "password: x", "API key is x", "Authorization: Bearer x": a secret word, then a value. Matched against
// the line with camelCase and snake_case split, so accessToken and DATABASE_PASSWORD read as words.
const SECRET_LINE =
  /\b(passwords?|passwd|passcodes?|pins?|api ?keys?|secrets?|tokens?|private ?keys?|cookies?|credentials?|authorization)\b.*?(:|=|\bis\b)\s*\S|\bbearer\s+\S/i
// Shapes keys have even where no word names them.
const SECRET_SHAPE =
  /\b(sk-[\w-]{8,}|sk-ant-[\w-]{8,}|xox[abprse]-[\w-]{8,}|xapp-[\w-]{8,}|gh[opsu]_[\w]{8,}|github_pat_\w{8,}|AKIA[0-9A-Z]{12,}|AIza[\w-]{20,}|tvly-[\w-]{8,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,})/
// A URL's query and sign-in part (user:pass@) often carry its key, as MCP addresses do.
const URL_QUERY = /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/@"'`<>]+@)?([^\s?#"'`<>]*)\?[^\s#"'`<>]*/gi
const KEY_BLOCK_START = /-----BEGIN [A-Z0-9 ]+-----/
const KEY_BLOCK_END = /-----END [A-Z0-9 ]+-----/

export const BOT_TEXT_LEFT_OUT = '[line left out: it looked like it held a secret]'

/** Bounds a single package's text scan so a 32 MiB newline bomb cannot stall the main process. */
export const BOT_TEXT_MAX_LINES = 100_000
export const BOT_TEXT_MAX_LINE_LENGTH = 32_768

/** Refuses text whose line count or line length exceeds the linear scan budget. */
export function assertBotTextScanBudget(files: readonly { path: string; text: string }[]): void {
  let totalLines = 0
  for (const file of files) {
    const { text } = file
    let lines = 1
    let lineStart = 0
    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) !== 10) {
        continue
      }
      if (index - lineStart > BOT_TEXT_MAX_LINE_LENGTH) {
        throw new Error('bot-package-text-limit')
      }
      lineStart = index + 1
      lines += 1
      if (lines > BOT_TEXT_MAX_LINES || totalLines + lines > BOT_TEXT_MAX_LINES) {
        throw new Error('bot-package-text-limit')
      }
    }
    if (text.length - lineStart > BOT_TEXT_MAX_LINE_LENGTH) {
      throw new Error('bot-package-text-limit')
    }
    totalLines += lines
  }
}

function wordsOf(line: string): string {
  return line.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
}

function looksSecret(line: string): boolean {
  // redactString is the log redactor; anything it would rewrite is a line to leave out.
  return SECRET_LINE.test(wordsOf(line)) || SECRET_SHAPE.test(line) || redactString(line) !== line
}

// An env-style assignment only counts as a secret when its variable name names a credential or its
// value has a credential shape. `FREQ=WEEKLY;BYDAY=MO;BYHOUR=9` is a schedule, not a secret.
const CREDENTIAL_ENV_KEY =
  /(?:^|[_-])(?:api[_-]?keys?|keys?|tokens?|secrets?|passwords?|passwd|pwd|credentials?|auth|authorization|cookies?|bearer|private[_-]?key)(?:$|[_-])/i
const ENV_ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\S/

function hasCredentialEnvAssignment(line: string): boolean {
  const key = ENV_ASSIGNMENT.exec(line)?.[1]
  return key !== undefined && CREDENTIAL_ENV_KEY.test(key)
}

/** Strict local-file boundary: every shape `redactString` rewrites, except the generic `ANY_KEY=value`
 *  env rule that would also redact an untouched schedule RRULE. */
function looksSecretStrict(line: string): boolean {
  return (
    SECRET_LINE.test(wordsOf(line)) ||
    SECRET_SHAPE.test(line) ||
    hasSecretQueryParam(line) ||
    hasWebhookSecretPath(line) ||
    redactProviderTokens(line) !== line ||
    redactCredentialAssignments(line) !== line ||
    hasCredentialEnvAssignment(line)
  )
}

// Known webhook endpoints carry their credential in the path, with no query or key shape to match.
const WEBHOOK_HOST_PATHS: { host: RegExp; path: RegExp }[] = [
  {
    host: /(^|\.)hooks\.slack\.com$/i,
    path: /^\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{16,}$/i
  },
  {
    host: /(^|\.)(?:discord\.com|discordapp\.com)$/i,
    path: /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9._-]{16,}$/i
  },
  {
    host: /(^|\.)webhook\.office\.com$/i,
    path: /^\/webhookb2\/[A-Za-z0-9@/_-]{16,}$/i
  },
  {
    host: /(^|\.)outlook\.office\.com$/i,
    path: /^\/webhook\/[A-Za-z0-9@/_-]{16,}$/i
  },
  {
    host: /(^|\.)api\.telegram\.org$/i,
    path: /^\/bot\d+:[A-Za-z0-9_-]{20,}\//i
  },
  {
    host: /(^|\.)hooks\.zapier\.com$/i,
    path: /^\/hooks\/catch\/[A-Za-z0-9/_-]{16,}$/i
  }
]

function hasWebhookSecretPath(line: string): boolean {
  for (const match of line.matchAll(/\bhttps?:\/\/[^\s"'`<>)\]]+/gi)) {
    try {
      const url = new URL(match[0])
      if (
        WEBHOOK_HOST_PATHS.some(
          (rule) => rule.host.test(url.hostname) && rule.path.test(url.pathname)
        )
      ) {
        return true
      }
    } catch {
      // Not a parseable URL: other rules decide.
    }
  }
  return false
}

type SecretRead = {
  /** The line with each URL's query and sign-in part dropped. */
  line: string
  /** `block-start` opens a key block (BEGIN ... END), `block` is inside one, `line` is a secret line. */
  secret: 'block-start' | 'block' | 'line' | null
}

/** Which lines open a key block (BEGIN ... END) or sit inside one, to the end if it never ends. */
function keyBlockLines(lines: readonly string[]): ('block-start' | 'block' | null)[] {
  let inKeyBlock = false
  return lines.map((raw) => {
    const blockStarts = !inKeyBlock && KEY_BLOCK_START.test(raw)
    if (!inKeyBlock && !blockStarts) {
      return null
    }
    inKeyBlock = !KEY_BLOCK_END.test(blockStarts ? raw.replace(KEY_BLOCK_START, '') : raw)
    return blockStarts ? 'block-start' : 'block'
  })
}

function readSecrets(lines: readonly string[]): SecretRead[] {
  const blocks = keyBlockLines(lines)
  return lines.map((raw, index) => {
    const block = blocks[index]
    if (block) {
      return { line: raw, secret: block }
    }
    const line = raw.replace(URL_QUERY, '$1$2?…')
    return { line, secret: looksSecret(line) ? 'line' : null }
  })
}

/** The text with each line that looks like it holds a secret replaced, and how many were. URLs lose
 *  their query; a key block (BEGIN ... END) is left out whole, to the end if it never ends. */
export function redactBotText(text: string): { text: string; leftOut: number } {
  let leftOut = 0
  const lines: string[] = []
  for (const { line, secret } of readSecrets(text.split('\n'))) {
    if (secret === 'block') {
      continue
    }
    if (secret) {
      leftOut++
      lines.push(BOT_TEXT_LEFT_OUT)
    } else {
      lines.push(line)
    }
  }
  return { text: lines.join('\n'), leftOut }
}

export type BotTextFlagKind = 'secret' | 'pipe-to-shell' | 'sudo' | 'sends-file' | 'hidden-unicode'

/** One reason to look at a line; `line` is 1-based. `secret` blocks sharing; the rest are warnings. */
export type BotTextFlag = { kind: BotTextFlagKind; line: number }

// A URL query parameter whose name says it carries a key (`api_key=`, `accessToken=`, `sig=`).
const SECRET_PARAM_WORDS = new Set([
  'key',
  'apikey',
  'token',
  'secret',
  'password',
  'passwd',
  'pwd',
  'sig',
  'signature',
  'auth',
  'credential',
  'credentials'
])

function hasSecretQueryParam(line: string): boolean {
  for (const word of line.split(/\s+/)) {
    const scheme = word.indexOf('://')
    const query = scheme > 0 ? word.indexOf('?', scheme) : -1
    if (query === -1) {
      continue
    }
    // Decoded as a server reads them, so `%74oken=` is the `token` it is.
    for (const [name, value] of new URLSearchParams(word.slice(query + 1).split('#')[0])) {
      const words = wordsOf(name)
        .toLowerCase()
        .split(/[\s.]+/)
      if (value && words.some((part) => SECRET_PARAM_WORDS.has(part))) {
        return true
      }
    }
  }
  return false
}

// The characters shared bot text may never carry, the same set as Orca Cloud's unsafe-share-text:
// C0 and C1 controls with DEL, the Bidi_Control set (U+061C, U+200E-U+200F, U+202A-U+202E,
// U+2066-U+2069) and zero-width characters (U+200B-U+200D, U+FEFF). Escaped, since they are invisible.
const UNSAFE_TEXT_SOURCE =
  '[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2066-\\u2069\\ufeff]'
const UNSAFE_TEXT = new RegExp(UNSAFE_TEXT_SOURCE, 'u')
const UNSAFE_TEXT_ALL = new RegExp(UNSAFE_TEXT_SOURCE, 'gu')

/** Whether one-line text (a name, a purpose) holds a character shared text may not carry. */
export function hasUnsafeText(value: string): boolean {
  return UNSAFE_TEXT.test(value)
}

/** The text with each unsafe character replaced by a space. */
export function withoutUnsafeText(value: string): string {
  return value.replace(UNSAFE_TEXT_ALL, ' ')
}

/** A body line (SOUL, skills, memory) may hold tabs and a CRLF's CR; nothing else from the set. */
const hasHiddenUnicode = (line: string): boolean => hasUnsafeText(line.replace(/[\t\r]/g, ''))

/** Every flag on the text, at most one of each kind per line, in line order.
 *  `strict` applies the same conservative secret-line classification as redaction; local Bot files
 *  use it so `DATABASE_PASSWORD=...` and labels are blocked, not merely redacted in a preview. */
export function scanBotText(
  text: string,
  options: { strict?: boolean; skipBudget?: boolean } = {}
): BotTextFlag[] {
  if (options.skipBudget !== true) {
    assertBotTextScanBudget([{ path: '', text }])
  }
  const lines = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split('\n')
  const flags: BotTextFlag[] = []
  keyBlockLines(lines).forEach((block, index) => {
    const raw = lines[index]
    const line = index + 1
    if (
      block !== null ||
      SECRET_SHAPE.test(raw) ||
      hasSecretQueryParam(raw) ||
      hasWebhookSecretPath(raw) ||
      (options.strict === true && looksSecretStrict(raw))
    ) {
      flags.push({ kind: 'secret', line })
    }
    for (const kind of commandFlags(raw)) {
      flags.push({ kind, line })
    }
    if (hasHiddenUnicode(raw)) {
      flags.push({ kind: 'hidden-unicode', line })
    }
  })
  return flags
}

/** A text's line count as an editor shows it: a final newline adds no line. */
export function textLineCount(text: string): number {
  return text.replace(/\n$/, '').split('\n').length
}
