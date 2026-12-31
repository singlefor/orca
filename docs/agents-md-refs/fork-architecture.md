# Fork architecture and business flows / 分支架构与业务流程

This document describes the fork-specific behavior on `singlefor/orca` `main`. Upstream architecture remains authoritative for shared Orca behavior; see [ARCHITECTURE.md](./ARCHITECTURE.md). The fork boundary and support disclaimer are in [SINGLEFOR.md](./SINGLEFOR.md).

本文说明 `singlefor/orca` `main` 上的分支特有行为。共享的 Orca 行为以上游架构为准，见 [ARCHITECTURE.md](./ARCHITECTURE.md)；分支边界与支持声明见 [SINGLEFOR.md](./SINGLEFOR.md)。

## 1. Ownership map / 归属总览

| Layer / 层                         | Fork change / 分支改动                                                                                                                                                                 | Consumers / 消费方                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Local macOS build / macOS 本地构建 | `config/scripts/desktop-distribution/macos/build-mac-local.mjs`, `sign-mac-app-local.mjs`, `verify-macos-identity.mjs`                                                                 | `pnpm build:mac`, installed `/Applications/rust-orca.app`         |
| Secret storage / 密钥存储          | `src/main/host/local-file-safe-storage.ts`, `safe-storage-availability.ts`, `electron-secret-store.ts`, `serve-keychain-guard.ts`                                                      | Main-process secret reads/writes; local builds only               |
| Bot group commands / BOT 群组命令  | `src/shared/bots/groups/bot-group-clear-command.ts`, `bot-group-post-reach.ts`; `src/main/bots/groups/bot-group-context-clear.ts`, `bot-group-delivery.ts`                             | Group room posts and composer candidates                          |
| Subagent status / 子智能体状态     | `src/shared/agent-status/presentation/agent-subagent-activity.ts`; `src/renderer/src/lib/agent-status/subagent-activity.ts`; `SubagentActivityRows.tsx`, `ActivitySubagentSection.tsx` | Right-sidebar Activity, bot group rooms, bot chat tree            |
| Adaptive resources / 自适应资源    | `src/main/memory/adaptive-resource-governor.ts`, `system-memory-pressure.ts`; `structured-agent-session-pressure-reclaim.ts`; `browser-page-idle-discard.ts`                           | Structured agent sessions, hidden browser pages                   |
| Retention bounds / 留存上限        | `bot-turn-context.ts`, `bot-work-record.ts`, `bot-structured-session-wiring.ts`, `native-chat-reply-target.ts`, `runtime-legacy-worker-terminal-recovery-controller.ts`                | Bot turns, worker wiring, renderer reply targets, legacy recovery |

## 2. Secret storage flow / 密钥存储流程

1. Build identity: `pnpm build:mac` creates version `<base>-local.<timestamp>.<commit>` and signs every code object with `identifier "com.stablyai.orca"` rather than a cdhash-only requirement.
2. Runtime selection: `isLocalFileSafeStorageEnabled()` is true only on macOS when `app.getVersion()` contains `-local.`.
3. Local branch: `guardedSafeStorage` reads/writes `<userData>/local-safe-storage.key` with mode `0600`; the key is created atomically (`wx`) and ciphertext keeps Chromium v10/AES-128-CBC compatibility.
4. Official branch: release builds keep `electron.safeStorage` and the Developer ID + Keychain path. Release verification is separate (`pnpm verify:mac:distribution`).
5. Failure boundary: if the local key file is unreadable/empty, encryption is unavailable/fails closed; no Keychain prompt is attempted in local mode.
6. Rebuild boundary: changing the app binary or cdhash does not change the key file or its location, so previously stored local ciphertext remains decryptable.

Important: local-file storage protects at-rest data on the same machine; it is not a replacement for OS keychain security on a shared compromised account. Do not delete the original `orca Safe Storage` keychain item when migrating an existing profile; official Orca may still use it.

## 3. Bot-group `/clear` and `/clearAll` flow / BOT 群组清理流程

Parser (`bot-group-clear-command.ts`):

- Recognizes a post that begins with zero or more `@Name` mentions and then exactly `/clear` or `/clearAll` (case-insensitive).
- Ignores trailing words (`/clear extra`), indented code, and `/clear` inside ordinary prose.
- `/compact` remains dispatched first by `botGroupPostCommand`.

Execution (`bot-group-delivery.ts` → `sendBotGroupClearCommand` → `clearBotGroupContexts`):

1. Resolve target bot ids: `/clearAll` = all current group members; `/clear` = the mention audience.
2. Add target members' current `sessionId` values.
3. Read `roomWorkerOperations(group.id, threadId)` so only workers bound to the current room tab are considered.
4. Resolve each worker session from the dispatch context, with fallbacks through chat assignee / structured worker incarnation / identity resolution.
5. Skip PTY/remote workers that have no structured session; remote federated dispatches are not clearable from this host.
6. Send `agentSession.conversationCommand(clear)` to each writable session; collect failures and raise `groupContextClearFailed` if any fail.
7. Store a command message with no bot turns and call `groups.changed(group.id)`.

Scope invariant: a bot can belong to multiple groups/chats, but this command only clears the current group's member sessions and the current room tab's bound workers. Other groups, other room tabs, and unrelated chats are untouched.

## 4. Subagent status flow / 子智能体状态流程

Three models stay separate; they are not merged into one mutable store:

- **Agent status / 智能体状态**: `AgentStatusEntry.children?: AgentChildWorkView[]` (new evidence) or `subagents?: AgentSubagentSnapshot[]` (legacy), keyed by parent pane/session.
- **Orchestration workers / 派工 worker**: `orchestration.sessionWorkers` dispatch lifecycle (`working`, `completed`, `failed`, `stopped`, `unverifiable`), with separate open/stop behavior.
- **Bot chat tree / BOT 聊天树**: bot chat/worker rows and their chat/session identities, which may map to a parent agent-status row.

Projection:

1. `chatSubagentPaneKey()` resolves a chat to `liveSessionId` after `/clear`, else its own `chatId`, through `chatPaneKey`.
2. `workerSubagentPaneKey()` uses the worker's terminal `paneKey` first, else `chatPaneKey(chatSessionId)`.
3. `entryHasSubagents()` accepts only child `kind === 'agent'` entries or legacy subagent snapshots; workflow/command child work is not presented as a subagent.
4. `subagentActivityForEntry()` reuses the same freshness and child-row model as the workspace sidebar, marks settled children, keeps running children first, and caps the list at 40.
5. Renderer surfaces:
   - Right-sidebar Activity: `ActivitySubagentSection` for focused chat workers and `BotGroupRoomWorkersSection` for group rooms.
   - Bot chat tree: chat-level rows plus rows under the worker that spawned them.
   - Existing workspace/sidebar/dashboard rows keep their own presentation path; this change adds a shared renderer row component instead of creating a second source of truth.

Edge cases / 边界:

- `/clear` moves a chat to a successor session; lookup follows `liveSessionId` when present.
- Legacy `subagents` entries still render when `children` is absent.
- A settled child remains readable after the parent stops exposing a running child; stale parent evidence follows the existing freshness rule.
- Subagent rows and worker rows can coexist but have separate counts, labels, actions, and lifecycle.

## 5. Adaptive resource governor flow / 自适应资源调控流程

1. Existing host memory sampling tick invokes governor sampling; no independent polling timer is added.
2. `system-memory-pressure.ts` computes available memory with platform-specific thresholds; `adaptive-resource-governor.ts` also computes CPU busy percentage from cumulative CPU times plus load-per-core on non-Windows.
3. Level mapping:
   - memory `moderate` → `guarded`; memory `critical` → `critical`; CPU ≥ 75% or load ≥ 0.85/core → `guarded`.
   - CPU ≥ 92% or load ≥ 1.5/core → `critical`; load is independent of the CPU delta.
   - escalation is immediate; recovery requires 3 consecutive calm samples (hysteresis).
4. Actions are re-emitted every 60 seconds while pressure remains, without flapping:
   - `reclaim-idle-sessions`: `structured-agent-session-pressure-reclaim.ts` releases unviewed idle sessions through the existing idle sweep/release rules; running work, active delivery, pending submissions, and viewed sessions are protected.
   - `discard-hidden-browser-pages`: `browser-page-idle-discard.ts` reads `governedSystemMemoryLevel()`, so CPU pressure can also lower browser memory-saver thresholds and trigger urgent discard under critical pressure.
5. Critical currently shares the same emitted action set as guarded; its stronger effect is through resolved memory level in browser discard. There is no unimplemented `trim-main-caches` action.
6. The governor only bounds main-process/session/browser behavior. Renderer terminal scrollback/WebGL/image caches remain under existing renderer parking/retention limits and are not directly pushed by a renderer pressure IPC in this change.

## 6. 50-round verification matrix / 50 轮验证矩阵

The deterministic 50-round governor test is `src/main/memory/adaptive-resource-governor.test.ts`; it simulates CPU-only pressure, memory-only pressure, combined pressure, recovery streaks, and refresh cadence across 50 rounds. The fork checklist below records the 50 cross-cutting audit checks (5 areas × 10 checks) performed for this delivery. Verification on 2027-01-01: 3 targeted test files (57 tests) passed; `pnpm tc:node` and `pnpm tc:web` passed; local build, installed-bundle identity, E2E isolated launch, 0600 key creation, and no `SecurityAgent` process were verified.

| Area / 领域                            | Checks / 检查项                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local build & secrets / 本地构建与密钥 | 1 version suffix switches backend; 2 official build stays Keychain; 3 key file 0600; 4 key path stable across rebuilds; 5 key file created atomically; 6 ciphertext v10 format; 7 empty/unreadable key fails closed; 8 forbidden direct `safeStorage` usage checked; 9 local signature identifier requirement verified; 10 app bundle replacement keeps old key decryptable |
| Group clear / 群组清理                 | 1 `/clear` target audience; 2 `/clearAll` all members; 3 case-insensitive parse; 4 mention prefix; 5 prose mention ignored; 6 trailing text rejected; 7 room/tab scope; 8 worker session fallbacks; 9 PTY/remote workers skipped; 10 failures surfaced and command stored without turns                                                                                     |
| Subagent status / 子智能体状态         | 1 children preferred; 2 legacy fallback; 3 non-agent child kinds excluded; 4 running/settled ordering; 5 40-row cap; 6 `/clear` successor key; 7 worker pane-key priority; 8 right-sidebar chat section; 9 group-room section; 10 bot chat-tree placement                                                                                                                   |
| Resource governor / 资源调控           | 1 memory thresholds; 2 CPU delta calculation; 3 load/core fallback; 4 guarded/critical mapping; 5 immediate escalation; 6 3-sample recovery hysteresis; 7 60s refresh throttle; 8 listener isolation; 9 pressure session reclaim protections; 10 browser discard reads governed level                                                                                       |
| Retention bounds / 留存上限            | 1 `given` cap; 2 `compactions` cap; 3 `heldAtRest` cap; 4 `launchScans`/`liveSkills` caps; 5 work-record turns cap; 6 renderer reply target caps; 7 legacy recovery controller cleanup; 8 idle sweep only releases idle/unviewed work; 9 bounded maps use existing collection pattern; 10 no unbounded timer/listener added                                                 |

## 7. Verification commands / 验证命令

Run from the repository root with the pinned pnpm wrapper in the local environment:

```bash
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm tc:node
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm tc:web
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm test src/main/memory/adaptive-resource-governor.test.ts --maxWorkers=2
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm test src/main/host/local-file-safe-storage.test.ts --maxWorkers=2
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm test src/shared/bots/groups/bot-group-mentions.test.ts --maxWorkers=2
node_modules/.bin/oxlint <changed-files>
```

Local install/verification:

```bash
PATH=/tmp/orca-pnpm-wrapper:$PATH pnpm build:mac
node config/scripts/desktop-distribution/macos/verify-macos-identity.mjs --mode local
```

Deploy only after all checks pass; replace `/Applications/rust-orca.app` while preserving the old app as a rollback copy, then verify the installed bundle version, identifier based designated requirement, local key file, and a real launch without a Keychain prompt.
