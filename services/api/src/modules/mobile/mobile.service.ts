import { pool } from '../../db/pool';
import { isDatabaseConnectivityError, isMissingDatabaseStructureError } from '../../lib/postgres';
import { listMostPlayedContent } from '../analytics/analytics.service';
import { listActiveAdCampaignsForPlacement } from '../ads/ads.service';
import type { AdCampaign } from '../ads/ads.types';
import { getMobileAppConfig } from '../appConfig/appConfig.service';
import type { AdPlacementScreen, MobileAppConfig } from '../appConfig/appConfig.schema';
import type { ContentSourceKind, ContentType } from '../content/content.types';
import type { LiveSessionStatus } from '../live/live.types';
import type {
  MobileFeedItem,
  MobileFeedRail,
  MobileFeedResponse,
  MobileLayoutScreen,
  MobileLayoutSectionResult,
  MobileSectionDetailResponse,
} from './mobile.types';

type MobileLayoutSection = MobileAppConfig['layout']['homeSections'][number];

interface PublishedContentRow {
  id: string;
  title: string;
  description: string;
  content_type: ContentType;
  media_url: string | null;
  thumbnail_url: string | null;
  source_kind: ContentSourceKind;
  channel_name: string | null;
  duration_label: string | null;
  app_sections: string[] | null;
  tags: string[] | null;
  created_at: string | Date;
  updated_at: string | Date;
  author_display_name: string | null;
  metadata: Record<string, unknown> | null;
}

interface LiveSessionFeedRow {
  id: string;
  title: string;
  description: string;
  status: LiveSessionStatus;
  channel_id: string;
  cover_image_url: string | null;
  stream_url: string | null;
  playback_url: string | null;
  viewer_count: number | string;
  app_sections: string[] | null;
  tags: string[] | null;
  scheduled_for: string | Date | null;
  started_at: string | Date | null;
  ended_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  host_display_name: string | null;
}

interface SectionDetailRow {
  item_kind: 'content' | 'live';
  id: string;
  title: string;
  description: string;
  content_type: ContentType | 'live';
  media_url: string | null;
  thumbnail_url: string | null;
  source_kind: ContentSourceKind;
  channel_name: string | null;
  duration_label: string | null;
  app_sections: string[] | null;
  tags: string[] | null;
  created_at: string | Date;
  updated_at: string | Date;
  author_display_name: string | null;
  live_status: LiveSessionStatus | null;
  viewer_count: number | string | null;
  sort_order: number | null;
  metadata: Record<string, unknown> | null;
}

const FALLBACK_IMAGE = null;

const toIso = (value: string | Date): string => new Date(value).toISOString();

const normalizeTextList = (items?: string[] | null): string[] =>
  [...new Set((items ?? []).map((item) => item.trim()).filter(Boolean))];

const dedupeItems = (items: MobileFeedItem[]): MobileFeedItem[] => {
  const seen = new Set<string>();
  const result: MobileFeedItem[] = [];

  for (const item of items) {
    const key = item.mediaUrl?.trim() ? `media:${item.mediaUrl.trim()}` : `id:${item.id}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(item);
  }

  return result;
};

const textForSignals = (item: MobileFeedItem): string =>
  `${item.title} ${item.description} ${item.subtitle} ${item.appSections.join(' ')} ${item.tags.join(' ')}`.toLowerCase();

const classifyRail = (item: MobileFeedItem): 'music' | 'video' | 'playlist' | 'announcement' | 'live' => {
  if (item.isLive || item.type === 'live') {
    return 'live';
  }
  if (item.type === 'playlist') {
    return 'playlist';
  }
  if (item.type === 'announcement') {
    return 'announcement';
  }
  if (item.type === 'audio') {
    return 'music';
  }
  if (item.type === 'video') {
    // Explicit section tags matching music or worship
    if (item.appSections.some((s) => /music|worship|song|praise/i.test(s))) {
      return 'music';
    }
    const signals = textForSignals(item);
    if (/(worship|praise|song|music|choir|hymn|album|track|ministration|gospel|alleluia|hallelujah|yahweh|lord|jesus|god|king|glory|adoration|soul|melody|acoustic|anthem|official|midnight cry|devotion|meditation)/.test(signals)) {
      return 'music';
    }
    if (/(announcement|update|event|conference|schedule|service time|notice)/.test(signals)) {
      return 'announcement';
    }
  }

  return 'video';
};

const normalizeSectionToken = (value: string): string => value.trim().toLowerCase();
const normalizeSectionSlug = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const normalizeSectionClean = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stripSectionScreenPrefix = (value: string): string =>
  value.replace(/^(home|videos?|player|music|library)-/i, '');

const SECTION_ALIASES: Record<string, string> = {
  music: 'music-featured',
  'claudygod-music': 'music-featured',
  videos: 'video-featured',
  'claudygod-messages': 'video-featured',
  home: 'home-featured',
  latest: 'latest-releases',
};

const canonicalSection = (raw: string): string => {
  const norm = normalizeSectionToken(raw);
  return SECTION_ALIASES[norm] || SECTION_ALIASES[normalizeSectionSlug(raw)] || norm;
};

// Content is tagged into a section by the admin's own id or title (see
// admin/web ContentEditView.vue) — match either so a legacy title-based tag
// still resolves after a section is renamed, across slug, clean, or prefixed forms.
export const matchesConfiguredSection = (item: MobileFeedItem, section: MobileLayoutSection): boolean => {
  if (item.type === 'ad') {
    return false;
  }
  const strippedId = stripSectionScreenPrefix(section.id);
  const tokens = new Set([
    canonicalSection(section.id),
    canonicalSection(strippedId),
    canonicalSection(section.title),
    normalizeSectionToken(section.id),
    normalizeSectionSlug(section.id),
    normalizeSectionClean(section.id),
    normalizeSectionToken(strippedId),
    normalizeSectionSlug(strippedId),
    normalizeSectionClean(strippedId),
    normalizeSectionToken(section.title),
    normalizeSectionSlug(section.title),
    normalizeSectionClean(section.title),
  ]);
  return (
    section.contentTypes.includes(item.type) &&
    item.appSections.some((value) => {
      const strippedVal = stripSectionScreenPrefix(value);
      const valSlug = normalizeSectionSlug(value);
      const strippedValSlug = normalizeSectionSlug(strippedVal);
      return (
        tokens.has(value) ||
        tokens.has(canonicalSection(value)) ||
        tokens.has(canonicalSection(valSlug)) ||
        tokens.has(normalizeSectionToken(value)) ||
        tokens.has(valSlug) ||
        tokens.has(normalizeSectionClean(value)) ||
        tokens.has(strippedVal) ||
        tokens.has(canonicalSection(strippedVal)) ||
        tokens.has(canonicalSection(strippedValSlug)) ||
        tokens.has(normalizeSectionToken(strippedVal)) ||
        tokens.has(strippedValSlug) ||
        tokens.has(normalizeSectionClean(strippedVal))
      );
    })
  );
};

// Ranked items actually tagged into this section. No type-based fallback: a
// section with nothing tagged into it returns an empty pool rather than a
// generic sample, so every mobile screen's existing "hide when empty" guard
// keeps it off-screen until admin curates real content into it.
const resolveConfiguredSectionPool = (ranked: MobileFeedItem[], section: MobileLayoutSection): MobileFeedItem[] =>
  ranked.filter((item) => matchesConfiguredSection(item, section));

export const buildLayoutSectionResult = (
  ranked: MobileFeedItem[],
  section: MobileLayoutSection,
): MobileLayoutSectionResult => {
  const sectionPool = resolveConfiguredSectionPool(ranked, section);
  const effectiveLimit = section.maxItems && section.maxItems > 6 ? section.maxItems : Math.max(50, sectionPool.length);

  return {
    id: section.id,
    title: section.title,
    subtitle: section.subtitle,
    actionLabel: section.actionLabel,
    destinationTab: section.destinationTab,
    maxItems: section.maxItems,
    items: sectionPool.slice(0, effectiveLimit),
    overflowCount: Math.max(0, sectionPool.length - section.maxItems),
  };
};

const buildAllLayoutSections = (
  ranked: MobileFeedItem[],
  config: MobileAppConfig,
): MobileFeedResponse['layoutSections'] => ({
  home: config.layout.homeSections.map((section) => buildLayoutSectionResult(ranked, section)),
  videos: config.layout.videoSections.map((section) => buildLayoutSectionResult(ranked, section)),
  player: config.layout.playerSections.map((section) => buildLayoutSectionResult(ranked, section)),
  library: config.layout.librarySections.map((section) => buildLayoutSectionResult(ranked, section)),
});

const buildRankScore = (item: MobileFeedItem, playCount: number): number => {
  const updatedAt = Date.parse(item.updatedAt || item.createdAt || '');
  const ageInDays = Number.isFinite(updatedAt)
    ? Math.max(0, (Date.now() - updatedAt) / (1000 * 60 * 60 * 24))
    : 365;
  const recencyScore = Math.max(0, 40 - ageInDays);
  const sectionBoost = item.appSections.some((section) => /feature|hero|home|spotlight/i.test(section)) ? 20 : 0;
  const liveBoost = item.isLive ? 30 : 0;
  const engagementBoost = Math.min(playCount * 4, 36);
  const sourceBoost = item.sourceKind === 'youtube' ? 8 : 0;

  return recencyScore + sectionBoost + liveBoost + engagementBoost + sourceBoost;
};

const extractYouTubeVideoId = (url: string | null | undefined): string | null => {
  if (!url) return null;
  const match = url.match(/(?:v=|\/embed\/|youtu\.be\/|\/v\/)([a-zA-Z0-9_-]{11})/);
  return match?.[1] ?? null;
};

const resolveContentImageUrl = (row: PublishedContentRow): string | null => {
  if (row.thumbnail_url && row.thumbnail_url.trim()) {
    return row.thumbnail_url;
  }
  if (row.source_kind === 'youtube' && row.media_url) {
    const videoId = extractYouTubeVideoId(row.media_url);
    if (videoId) {
      return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
  }
  return FALLBACK_IMAGE;
};

const toMobileFeedItem = (row: PublishedContentRow): MobileFeedItem => {
  const metadata = (row.metadata && typeof row.metadata === 'object') ? row.metadata : undefined;
  const releaseDate = typeof metadata?.releaseDate === 'string' ? metadata.releaseDate : undefined;
  const isUpcoming = Boolean(metadata?.isUpcoming);
  const trailerUrl = typeof metadata?.trailerUrl === 'string' ? metadata.trailerUrl : undefined;

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    subtitle: row.channel_name || row.author_display_name || 'ClaudyGod',
    type: row.content_type,
    imageUrl: resolveContentImageUrl(row),
    mediaUrl: row.media_url ?? undefined,
    duration: row.duration_label ?? undefined,
    channelName: row.channel_name ?? undefined,
    sourceKind: row.source_kind,
    appSections: normalizeTextList(row.app_sections),
    tags: normalizeTextList(row.tags),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    releaseDate,
    isUpcoming,
    trailerUrl,
    metadata,
  };
};

const toLiveFeedItem = (row: LiveSessionFeedRow): MobileFeedItem => ({
  id: row.id,
  title: row.title,
  description: row.description,
  subtitle: row.host_display_name || 'ClaudyGod Live',
  type: 'live',
  imageUrl: row.cover_image_url || FALLBACK_IMAGE,
  mediaUrl: row.playback_url || row.stream_url || undefined,
  duration: row.status === 'live' ? 'LIVE' : row.status === 'scheduled' ? 'Upcoming' : 'Replay',
  channelName: row.channel_id || 'claudygod-live',
  sourceKind: 'external',
  appSections: normalizeTextList(row.app_sections?.length ? row.app_sections : ['live-now']),
  tags: normalizeTextList([...(row.tags ?? []), row.status]),
  createdAt: toIso(row.started_at || row.scheduled_for || row.created_at),
  updatedAt: toIso(row.updated_at),
  isLive: row.status === 'live',
  liveViewerCount: Number(row.viewer_count ?? 0),
  notificationChannelId: row.channel_id || 'claudygod-live',
});

const toSectionDetailFeedItem = (row: SectionDetailRow): MobileFeedItem => {
  if (row.item_kind === 'live') {
    return toLiveFeedItem({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.live_status ?? 'ended',
      channel_id: row.channel_name ?? 'claudygod-live',
      cover_image_url: row.thumbnail_url,
      stream_url: null,
      playback_url: row.media_url,
      viewer_count: row.viewer_count ?? 0,
      app_sections: row.app_sections,
      tags: row.tags,
      scheduled_for: null,
      started_at: row.created_at,
      ended_at: null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      host_display_name: row.author_display_name,
    });
  }

  return toMobileFeedItem({ ...row, content_type: row.content_type as ContentType });
};

const toAdFeedItem = (
  campaign: AdCampaign,
  placement: MobileAppConfig['monetization']['placements'][number],
  disclosureLabel: string,
): MobileFeedItem => ({
  id: `ad:${campaign.id}:${placement.id}`,
  campaignId: campaign.id,
  title: campaign.headline,
  description: campaign.body,
  subtitle: `${disclosureLabel} • ${campaign.sponsorName}`,
  type: 'ad',
  imageUrl: campaign.imageUrl || FALLBACK_IMAGE,
  mediaUrl: campaign.ctaUrl,
  sourceKind: 'external',
  appSections: [placement.id],
  tags: normalizeTextList([placement.screen, ...(campaign.audienceTags ?? [])]),
  createdAt: campaign.createdAt,
  updatedAt: campaign.updatedAt,
  ctaLabel: campaign.ctaLabel,
  ctaUrl: campaign.ctaUrl,
  sponsorName: campaign.sponsorName,
  placement: placement.screen,
});

const loadPublishedContent = async (limit = 120): Promise<MobileFeedItem[]> => {
  let result;
  try {
    result = await pool.query<PublishedContentRow>(
      `SELECT
         c.id,
         c.title,
         c.description,
         c.content_type,
         c.media_url,
         c.thumbnail_url,
         c.source_kind,
         c.channel_name,
         c.duration_label,
         c.app_sections,
         c.tags,
         c.created_at,
         c.updated_at,
         c.metadata,
         u.display_name AS author_display_name
       FROM content_items c
       INNER JOIN app_users u ON u.id = c.author_id
       WHERE c.visibility = 'published' AND c.deleted_at IS NULL
       ORDER BY c.sort_order NULLS LAST, c.updated_at DESC, c.created_at DESC
       LIMIT $1`,
      [limit],
    );
  } catch (error) {
    if (isMissingDatabaseStructureError(error) || isDatabaseConnectivityError(error)) {
      return [];
    }
    throw error;
  }

  return result.rows.map(toMobileFeedItem);
};

// Admin-curated sections must surface every published item tagged into them,
// not just whatever survives loadPublishedContent's recency-capped LIMIT —
// otherwise a section stops rendering the moment its tagged content ages out
// of the top of that list, even though the tag is still there.
const loadContentTaggedIntoSections = async (tokens: string[]): Promise<MobileFeedItem[]> => {
  if (!tokens.length) {
    return [];
  }

  let result;
  try {
    result = await pool.query<PublishedContentRow>(
      `SELECT
         c.id,
         c.title,
         c.description,
         c.content_type,
         c.media_url,
         c.thumbnail_url,
         c.source_kind,
         c.channel_name,
         c.duration_label,
         c.app_sections,
         c.tags,
         c.created_at,
         c.updated_at,
         c.metadata,
         u.display_name AS author_display_name
       FROM content_items c
       INNER JOIN app_users u ON u.id = c.author_id
       WHERE c.visibility = 'published' AND c.deleted_at IS NULL
         AND (
           EXISTS (
             SELECT 1 FROM content_section_assignments assignment
             WHERE assignment.content_id = c.id
               AND lower(trim(assignment.section_id)) = ANY($1::text[])
           )
           OR EXISTS (
             SELECT 1 FROM unnest(c.app_sections) AS tag
             WHERE lower(trim(tag)) = ANY($1::text[])
           )
         )
       ORDER BY c.sort_order NULLS LAST, c.updated_at DESC, c.created_at DESC`,
      [tokens],
    );
  } catch (error) {
    if (isMissingDatabaseStructureError(error) || isDatabaseConnectivityError(error)) {
      return [];
    }
    throw error;
  }

  return result.rows.map(toMobileFeedItem);
};

// Every id/title token (normalized the same way matchesConfiguredSection
// compares them) across all four screens' configured sections, so a single
// extra query can back-fill any tagged content the capped pool missed.
const collectSectionTokens = (config: MobileAppConfig): string[] => {
  const sections = [
    ...config.layout.homeSections,
    ...config.layout.videoSections,
    ...config.layout.playerSections,
    ...config.layout.librarySections,
  ];
  const tokens = new Set<string>();
  for (const section of sections) {
    tokens.add(normalizeSectionToken(section.id));
    tokens.add(normalizeSectionToken(section.title));
  }
  return [...tokens];
};

// The Home hero highlights explicitly admin-assigned content (content.isFeatured = true).
// If the admin hasn't explicitly featured an item, it smartly spotlights the latest
// published spotlight track/video so the mobile app always has rich media to showcase.
const loadFeaturedContent = async (): Promise<MobileFeedItem | null> => {
  let result;
  try {
    result = await pool.query<PublishedContentRow>(
      `SELECT
         c.id,
         c.title,
         c.description,
         c.content_type,
         c.media_url,
         c.thumbnail_url,
         c.source_kind,
         c.channel_name,
         c.duration_label,
         c.app_sections,
         c.tags,
         c.created_at,
         c.updated_at,
         c.metadata,
         u.display_name AS author_display_name
       FROM content_items c
       INNER JOIN app_users u ON u.id = c.author_id
       WHERE c.visibility = 'published' AND c.deleted_at IS NULL AND c.is_featured = true
       ORDER BY c.updated_at DESC
       LIMIT 1`,
    );

    if (!result.rows[0]) {
      result = await pool.query<PublishedContentRow>(
        `SELECT
           c.id,
           c.title,
           c.description,
           c.content_type,
           c.media_url,
           c.thumbnail_url,
           c.source_kind,
           c.channel_name,
           c.duration_label,
           c.app_sections,
           c.tags,
           c.created_at,
           c.updated_at,
           c.metadata,
           u.display_name AS author_display_name
         FROM content_items c
         INNER JOIN app_users u ON u.id = c.author_id
         WHERE c.visibility = 'published' AND c.deleted_at IS NULL
         ORDER BY c.updated_at DESC
         LIMIT 1`,
      );
    }
  } catch (error) {
    if (isMissingDatabaseStructureError(error) || isDatabaseConnectivityError(error)) {
      return null;
    }
    throw error;
  }

  const row = result.rows[0];
  return row ? toMobileFeedItem(row) : null;
};

const loadLiveSessions = async (limit = 24): Promise<MobileFeedItem[]> => {
  let result;
  try {
    result = await pool.query<LiveSessionFeedRow>(
      `SELECT
         ls.id,
         ls.title,
         ls.description,
         ls.status,
         ls.channel_id,
         ls.cover_image_url,
         ls.stream_url,
         ls.playback_url,
         ls.viewer_count,
         ls.app_sections,
         ls.tags,
         ls.scheduled_for,
         ls.started_at,
         ls.ended_at,
         ls.created_at,
         ls.updated_at,
         host.display_name AS host_display_name
       FROM live_sessions ls
       LEFT JOIN app_users host ON host.id = ls.created_by
       WHERE ls.status IN ('live', 'scheduled', 'ended')
         AND (ls.status != 'ended' OR COALESCE(ls.ended_at, ls.updated_at) >= NOW() - INTERVAL '45 days')
       ORDER BY
         CASE ls.status
           WHEN 'live' THEN 0
           WHEN 'scheduled' THEN 1
           ELSE 2
         END,
         COALESCE(ls.started_at, ls.scheduled_for, ls.updated_at) DESC
       LIMIT $1`,
      [limit],
    );
  } catch (error) {
    if (isMissingDatabaseStructureError(error) || isDatabaseConnectivityError(error)) {
      return [];
    }
    throw error;
  }

  return result.rows.map(toLiveFeedItem);
};

const buildRail = (id: string, title: string, algorithm: string, items: MobileFeedItem[], limit: number): MobileFeedRail => ({
  id,
  title,
  algorithm,
  items: dedupeItems(items).slice(0, limit),
});

const buildSponsoredRails = async (
  config: MobileAppConfig,
): Promise<MobileFeedRail[]> => {
  if (!config.monetization?.adsEnabled) {
    return [];
  }

  const placements = (config.monetization.placements ?? []).filter((placement) => placement.enabled);
  if (!placements.length) {
    return [];
  }

  const placementLimitByScreen = placements.reduce((map, placement) => {
    const current = map.get(placement.screen) ?? 0;
    map.set(placement.screen, Math.max(current, placement.maxItems || 1));
    return map;
  }, new Map<AdPlacementScreen, number>());

  const campaignEntries = await Promise.all(
    [...placementLimitByScreen.entries()].map(async ([screen, limit]) => {
      const items = await listActiveAdCampaignsForPlacement(screen, limit);
      return [screen, items] as const;
    }),
  );
  const campaignsByScreen = new Map<AdPlacementScreen, AdCampaign[]>(campaignEntries);

  return placements
    .map((placement) =>
      buildRail(
        `sponsored-${placement.id}`,
        placement.title,
        `ad_campaign_${placement.screen}_v1`,
        (campaignsByScreen.get(placement.screen) ?? []).map((campaign) =>
          toAdFeedItem(campaign, placement, config.monetization.disclosureLabel),
        ),
        placement.maxItems || 1,
      ),
    )
    .filter((rail) => rail.items.length > 0);
};

interface UnifiedContentPool {
  pool: MobileFeedItem[];
  ranked: MobileFeedItem[];
  trending: MobileFeedItem[];
}

const loadUnifiedContentPool = async (sectionTokens: string[] = []): Promise<UnifiedContentPool> => {
  const [publishedContent, taggedContent, liveSessions, mostPlayedResult] = await Promise.all([
    loadPublishedContent(),
    loadContentTaggedIntoSections(sectionTokens),
    loadLiveSessions(),
    listMostPlayedContent({ limit: 12, windowDays: 90 }),
  ]);

  const publishedById = new Map(publishedContent.map((item) => [item.id, item]));
  const playCountById = new Map<string, number>();

  const trending = mostPlayedResult.items.map((item) => {
    playCountById.set(item.id, item.playCount);
    const existing = publishedById.get(item.id);
    if (existing) {
      return existing;
    }

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      subtitle: 'ClaudyGod',
      type: item.type,
      imageUrl: FALLBACK_IMAGE,
      mediaUrl: item.url,
      appSections: [],
      tags: [],
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    } satisfies MobileFeedItem;
  });

  const pool = dedupeItems([...liveSessions, ...publishedContent, ...taggedContent, ...trending]);

  const ranked = [...pool].sort((left, right) => {
    const scoreDiff =
      buildRankScore(right, playCountById.get(right.id) ?? 0) -
      buildRankScore(left, playCountById.get(left.id) ?? 0);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }

    return Date.parse(right.updatedAt || right.createdAt) - Date.parse(left.updatedAt || left.createdAt);
  });

  return { pool, ranked, trending };
};

export const getInstallationRecommendations = async (installationId: string, limit = 12) => {
  const preferenceResult = await pool.query<{ personalization_enabled: boolean }>(
    `SELECT personalization_enabled FROM mobile_installations WHERE id = $1`,
    [installationId],
  );
  if (preferenceResult.rows[0]?.personalization_enabled === false) {
    return { items: [] as MobileFeedItem[], algorithm: 'installation_affinity_v1', signalCount: 0, disabled: true };
  }

  const signalResult = await pool.query<{ content_id: string; content_type: string | null; tags: string[] | null; app_sections: string[] | null }>(
    `SELECT e.content_id, e.content_type, c.tags, c.app_sections
       FROM mobile_installation_events e
       LEFT JOIN content_items c ON c.id::text = e.content_id
      WHERE e.installation_id = $1 AND e.content_id IS NOT NULL
      ORDER BY e.created_at DESC
      LIMIT 200`,
    [installationId],
  );
  if (!signalResult.rows.length) {
    return { items: [] as MobileFeedItem[], algorithm: 'installation_affinity_v1', signalCount: 0, disabled: false };
  }

  const playedIds = new Set(signalResult.rows.map((row) => row.content_id));
  const tagWeights = new Map<string, number>();
  const sectionWeights = new Map<string, number>();
  const typeWeights = new Map<string, number>();
  for (const row of signalResult.rows) {
    for (const tag of normalizeTextList(row.tags)) tagWeights.set(tag, (tagWeights.get(tag) ?? 0) + 1);
    for (const section of normalizeTextList(row.app_sections)) sectionWeights.set(section, (sectionWeights.get(section) ?? 0) + 1);
    if (row.content_type) typeWeights.set(row.content_type, (typeWeights.get(row.content_type) ?? 0) + 1);
  }

  const config = await getMobileAppConfig();
  const { ranked } = await loadUnifiedContentPool(collectSectionTokens(config.config));
  const score = (item: MobileFeedItem) =>
    item.tags.reduce((total, tag) => total + (tagWeights.get(tag) ?? 0) * 4, 0) +
    item.appSections.reduce((total, section) => total + (sectionWeights.get(section) ?? 0) * 3, 0) +
    (typeWeights.get(item.type) ?? 0) * 5;

  const candidates = ranked
    .filter((item) => item.type !== 'ad' && !playedIds.has(item.id))
    .map((item, index) => ({ item, affinity: score(item), baseRank: index }))
    .filter(({ affinity }) => affinity > 0)
    .sort((left, right) => right.affinity - left.affinity || left.baseRank - right.baseRank)
    .slice(0, limit)
    .map(({ item }) => item);

  return { items: candidates, algorithm: 'installation_affinity_v1', signalCount: signalResult.rows.length, disabled: false };
};

export const buildMobileFeed = async (): Promise<MobileFeedResponse> => {
  const mobileConfigResult = await getMobileAppConfig();
  const sectionTokens = collectSectionTokens(mobileConfigResult.config);

  const [{ pool: unifiedPool, ranked, trending }, featured] = await Promise.all([
    loadUnifiedContentPool(sectionTokens),
    loadFeaturedContent(),
  ]);

  const live = unifiedPool.filter((item) => classifyRail(item) === 'live');
  const music = unifiedPool.filter((item) => classifyRail(item) === 'music');
  const videos = unifiedPool.filter((item) => classifyRail(item) === 'video');
  const playlists = unifiedPool.filter((item) => classifyRail(item) === 'playlist');
  const announcements = unifiedPool.filter((item) => classifyRail(item) === 'announcement');
  const recent = [...unifiedPool].sort((left, right) => {
    const leftDate = Date.parse(left.releaseDate || left.updatedAt || left.createdAt);
    const rightDate = Date.parse(right.releaseDate || right.updatedAt || right.createdAt);
    return (Number.isFinite(rightDate) ? rightDate : 0) - (Number.isFinite(leftDate) ? leftDate : 0);
  });

  const sponsoredRails = await buildSponsoredRails(mobileConfigResult.config);

  const rails = [
    buildRail('top-picks', 'Top Picks', 'editorial_blend_v1', ranked, 12),
    buildRail('trending-now', 'Trending Now', 'engagement_90d_v1', trending, 12),
    buildRail('worship-music', 'Worship Music', 'music_relevance_v1', music, 14),
    buildRail('video-spotlight', 'Video Spotlight', 'video_relevance_v1', videos, 14),
    buildRail('live-now', 'Live Now', 'live_priority_v1', live, 10),
    buildRail('playlists', 'Playlists', 'collection_curated_v1', playlists, 12),
    buildRail('ministry-updates', 'Ministry Updates', 'announcement_editorial_v1', announcements, 8),
    buildRail('latest-releases', 'Latest Releases', 'recency_v1', recent, 12),
    ...sponsoredRails,
  ].filter((rail) => rail.items.length > 0);

  return {
    generatedAt: new Date().toISOString(),
    featured,
    rails,
    layoutSections: buildAllLayoutSections(ranked, mobileConfigResult.config),
    topCategories: rails
      .filter((rail) => !rail.id.startsWith('sponsored-'))
      .map((rail) => rail.title)
      .slice(0, 5),
  };
};

const SECTIONS_BY_SCREEN = (config: MobileAppConfig): Record<MobileLayoutScreen, MobileLayoutSection[]> => ({
  home: config.layout.homeSections,
  videos: config.layout.videoSections,
  player: config.layout.playerSections,
  library: config.layout.librarySections,
});

export const getMobileSectionDetail = async (params: {
  screen: MobileLayoutScreen;
  sectionId: string;
  page: number;
  limit: number;
}): Promise<MobileSectionDetailResponse | null> => {
  const mobileConfigResult = await getMobileAppConfig();
  const section = SECTIONS_BY_SCREEN(mobileConfigResult.config)[params.screen].find(
    (candidate) => candidate.id === params.sectionId,
  );
  if (!section) {
    return null;
  }
  const offset = (params.page - 1) * params.limit;
  const tokens = [normalizeSectionToken(section.id), normalizeSectionToken(section.title)];
  const exactTokens = normalizeTextList([section.id, section.title]);
  const contentTypes = section.contentTypes;

  const sectionItemsCte = `
    WITH section_items AS (
      SELECT
        'content'::text AS item_kind,
        c.id, c.title, c.description, c.content_type::text AS content_type,
        c.media_url, c.thumbnail_url, c.source_kind::text AS source_kind,
        c.channel_name, c.duration_label, c.app_sections, c.tags,
        c.created_at, c.updated_at, u.display_name AS author_display_name,
        NULL::text AS live_status, NULL::integer AS viewer_count, c.sort_order,
        c.metadata
      FROM content_items c
      INNER JOIN app_users u ON u.id = c.author_id
      WHERE c.visibility = 'published'
        AND c.deleted_at IS NULL
        AND c.content_type::text = ANY($2::text[])
        AND (
          EXISTS (
            SELECT 1 FROM content_section_assignments assignment
            WHERE assignment.content_id = c.id
              AND assignment.section_id = ANY($3::text[])
          )
          OR c.app_sections && $3::text[]
          OR EXISTS (
            SELECT 1 FROM unnest(c.app_sections) AS tag
            WHERE lower(trim(tag)) = ANY($1::text[])
          )
        )

      UNION ALL

      SELECT
        'live'::text AS item_kind,
        ls.id, ls.title, ls.description, 'live'::text AS content_type,
        COALESCE(ls.playback_url, ls.stream_url) AS media_url,
        ls.cover_image_url AS thumbnail_url, 'external'::text AS source_kind,
        ls.channel_id AS channel_name,
        CASE ls.status WHEN 'live' THEN 'LIVE' WHEN 'scheduled' THEN 'Upcoming' ELSE 'Replay' END AS duration_label,
        ls.app_sections, ls.tags, COALESCE(ls.started_at, ls.scheduled_for, ls.created_at) AS created_at,
        ls.updated_at, host.display_name AS author_display_name,
        ls.status::text AS live_status, ls.viewer_count, NULL::integer AS sort_order,
        NULL::jsonb AS metadata
      FROM live_sessions ls
      LEFT JOIN app_users host ON host.id = ls.created_by
      WHERE 'live' = ANY($2::text[])
        AND ls.status IN ('live', 'scheduled', 'ended')
        AND (ls.status != 'ended' OR COALESCE(ls.ended_at, ls.updated_at) >= NOW() - INTERVAL '45 days')
        AND (
          ls.app_sections && $3::text[]
          OR EXISTS (
            SELECT 1 FROM unnest(ls.app_sections) AS tag
            WHERE lower(trim(tag)) = ANY($1::text[])
          )
        )
    )`;

  const [contentResult, countResult] = await Promise.all([
    pool.query<SectionDetailRow>(
      `${sectionItemsCte}
       SELECT * FROM section_items
       ORDER BY sort_order NULLS LAST, updated_at DESC, created_at DESC, item_kind ASC, id DESC
       LIMIT $4 OFFSET $5`,
      [tokens, contentTypes, exactTokens, params.limit, offset],
    ),
    pool.query<{ count: string }>(
      `${sectionItemsCte}
       SELECT COUNT(*)::text AS count FROM section_items`,
      [tokens, contentTypes, exactTokens],
    ),
  ]);

  const items = contentResult.rows.map(toSectionDetailFeedItem);
  const total = Number(countResult.rows[0]?.count ?? 0);

  return {
    section: {
      id: section.id,
      title: section.title,
      subtitle: section.subtitle,
      actionLabel: section.actionLabel,
      destinationTab: section.destinationTab,
      maxItems: section.maxItems,
    },
    items,
    page: params.page,
    limit: params.limit,
    total,
    hasMore: offset + items.length < total,
  };
};

/**
 * Returns strictly admin-approved (`visibility = 'published'`) YouTube-sourced
 * items from PostgreSQL. Unapproved channel uploads never leak to mobile.
 */
export const listPublishedYouTubeVideos = async (params: {
  maxResults?: number;
  pageToken?: string;
} = {}) => {
  const limit = Math.min(Math.max(Number(params.maxResults ?? 20) || 20, 1), 50);
  const offset = params.pageToken && /^\d+$/.test(params.pageToken) ? Number(params.pageToken) : 0;

  let rows: Array<{
    id: string;
    external_source_id: string | null;
    title: string;
    description: string;
    thumbnail_url: string | null;
    media_url: string | null;
    duration: string | null;
    channel_name: string | null;
    created_at: string | Date;
    updated_at: string | Date;
  }> = [];

  try {
    const result = await pool.query<(typeof rows)[number]>(
      `SELECT id, external_source_id, title, description, thumbnail_url,
              media_url, duration, channel_name, created_at, updated_at
       FROM content_items
       WHERE source_kind = 'youtube'
         AND visibility = 'published'
         AND deleted_at IS NULL
       ORDER BY updated_at DESC, created_at DESC
       LIMIT $1 OFFSET $2`,
      [limit + 1, offset],
    );
    rows = result.rows;
  } catch (error) {
    if (!isMissingDatabaseStructureError(error) && !isDatabaseConnectivityError(error)) {
      throw error;
    }
  }

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: pageRows.map((row) => ({
      id: row.id,
      youtubeVideoId: row.external_source_id ?? extractYouTubeVideoId(row.media_url) ?? '',
      title: row.title,
      description: row.description,
      channelTitle: row.channel_name || 'ClaudyGod',
      publishedAt: new Date(row.updated_at || row.created_at).toISOString(),
      thumbnailUrl: row.thumbnail_url || FALLBACK_IMAGE,
      url: row.media_url || '',
      duration: row.duration || undefined,
    })),
    nextPageToken: hasMore ? String(offset + limit) : null,
  };
};
