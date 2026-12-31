# singlefor/orca fork note / 分支说明

## English

`singlefor/orca` is a personal-use variant of [Orca](https://github.com/stablyai/orca). It is not an official Orca product, is not affiliated with or endorsed by the upstream maintainers, and is not presented as an independent replacement.

The authoritative upstream for Orca code, product direction, documentation, releases, and official support is [stablyai/orca](https://github.com/stablyai/orca). This fork tracks upstream `main` over time and keeps fork-specific changes small, documented, and visible in git history. It does not promise an automated synchronization schedule, release cadence, or support SLA.

This fork, its fork-specific changes, and any builds or releases produced here are outside official Orca support. Report upstream bugs in the [upstream issue tracker](https://github.com/stablyai/orca/issues), and follow upstream's published process for security-sensitive reports. Report problems caused solely by this fork's own changes in this repository's issue tracker.

### Currently implemented fork-specific differences

The fork-specific behavior below is implemented on `main`; architecture and verification details are in [fork architecture](./agents-md-refs/fork-architecture.md).

- **Local file secret storage for local builds**: versions containing `-local.` use `<userData>/local-safe-storage.key` (0600, Chromium v10-compatible ciphertext) instead of the macOS Keychain, so rebuilding the ad-hoc signed local app does not re-request Keychain access. Official/release builds keep the existing signed Keychain path.
- **Local ad-hoc signing invariant**: `pnpm build:mac` signs the local app with an identifier-based designated requirement and verifies it; rebuilding keeps the same identity requirement.
- **Scoped bot-group `/clear` and `/clearAll`**: clear member sessions for the current group and room tab only, plus worker sessions bound to that room; they never clear another room or an unrelated chat.
- **Subagent status beside workers**: live child-agent state is shown in the right-sidebar Activity for focused chats, bot group rooms, and bot chat trees. Subagents are rendered as a read-only view of parent agent status; orchestration workers keep their separate dispatch lifecycle and contract.
- **Adaptive resource governor**: CPU and available-memory pressure drive early idle structured-session release and hidden-browser-page discard through the existing host memory tick, with hysteresis and bounded in-memory retention policies.

### GitHub repository settings copy (manual)

- English About: `Personal-use fork of Orca, tracking upstream stablyai/orca over time. Not an official Orca product.`
- Chinese About (local reference): `Orca 的个人使用分支，长期跟踪上游 stablyai/orca。非 Orca 官方产品。`
- Suggested Homepage: `https://github.com/singlefor/orca/blob/main/docs/SINGLEFOR.md`. It points to this fork note instead of `https://orca.dev` so the fork does not present the upstream site as its own.
- Suggested lowercase Topics: `orca`, `personal-use-fork`, `upstream-tracking`
- Affiliation check: these settings make no claim of official status, sponsorship, endorsement, partnership, or independent replacement. Upstream product links remain attributed to upstream.

## 简体中文

`singlefor/orca` 是 [Orca](https://github.com/stablyai/orca) 的个人使用变体，不是 Orca 官方产品，与上游维护者不存在隶属、赞助或背书关系，也不定位为独立替代品。

Orca 的代码、产品方向、文档、发布和官方支持均以权威上游 [stablyai/orca](https://github.com/stablyai/orca) 为准。本分支随时间跟随上游 `main`，并尽量保持分支特有改动小、有文档记录且可在 Git 历史中追溯；不承诺自动化同步计划、发布节奏或支持 SLA。

本分支、其特有改动，以及由本仓库产出的任何构建或版本均不包含在 Orca 官方支持范围内。上游 bug 请提交到[上游 issue tracker](https://github.com/stablyai/orca/issues)；安全敏感问题请遵循上游公布的报告流程。仅由本分支自身改动导致的问题，请提交到本仓库的 issue tracker。

### 当前已实现的分支特有差异

以下本分支特有行为已在 `main` 实现；架构与验证细节见 [fork architecture](./agents-md-refs/fork-architecture.md)。

- **本地构建使用本地文件密钥存储**：版本号含 `-local.` 的构建使用 `<userData>/local-safe-storage.key`（0600，兼容 Chromium v10 密文），不再访问 macOS 钥匙串，因此重装 ad-hoc 签名的本地应用不会反复弹出钥匙串授权。官方/发布构建仍保留原有签名 + 钥匙串路径。
- **本地 ad-hoc 签名不变式**：`pnpm build:mac` 为本地应用写入基于 identifier 的 designated requirement 并自动校验；重构建保持同一身份要求。
- **群组作用域 `/clear` 与 `/clearAll`**：只清理当前群组及当前 room 标签页的成员会话，以及绑定到该 room 的 worker 会话；不会清理其他 room 或无关聊天。
- **worker 旁显示子智能体状态**：右侧栏 Activity（当前聊天、bot 群组房间）和 bot 聊天树显示实时子智能体状态。子智能体是父级 agent 状态的只读投影；orchestration worker 保留独立的派工生命周期与契约。
- **自适应资源调控器**：通过现有主机内存采样 tick，根据 CPU 与可用内存压力提前释放未被查看的空闲结构化会话，并触发隐藏浏览器页丢弃；带有滞回与有界内存保留策略。

### GitHub 仓库设置文案（手动设置）

- 中文 About（本地参考）：`Orca 的个人使用分支，长期跟踪上游 stablyai/orca。非 Orca 官方产品。`
- 英文 About、建议 Homepage、全小写 Topics 与无官方隶属关系检查见上方英文小节。
