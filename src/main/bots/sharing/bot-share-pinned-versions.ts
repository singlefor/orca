import type { BotOwnedShare } from '../../../shared/bots/bot-share-status'
import type { BotShareClient } from './bot-share-client'

type PinnedVersion = Pick<BotOwnedShare, 'pinnedPublishedAt' | 'pinnedDigest'>

export class BotSharePinnedVersions {
  /** A version never changes, so each is read from its link once. */
  private readonly versions = new Map<string, PinnedVersion>()

  async pinned(client: BotShareClient, shareId: string, versionId: string): Promise<PinnedVersion> {
    const known = this.versions.get(versionId)
    if (known) {
      return known
    }
    const version = await client.resolveShare(shareId, versionId).catch(() => null)
    if (!version || 'moved' in version) {
      return {}
    }
    const pinned = { pinnedPublishedAt: version.publishedAt, pinnedDigest: version.packageDigest }
    this.versions.set(versionId, pinned)
    return pinned
  }

  async displayName(client: BotShareClient, shareId: string): Promise<string | null> {
    const version = await client.resolveShare(shareId).catch(() => null)
    return version && !('moved' in version) ? version.manifest.displayName : null
  }

  async named(
    client: BotShareClient,
    shareId: string
  ): Promise<Pick<BotOwnedShare, 'displayName'>> {
    const displayName = await this.displayName(client, shareId)
    return displayName ? { displayName } : {}
  }
}
