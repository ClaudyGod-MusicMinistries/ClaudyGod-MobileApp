const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const apiRoot = path.resolve(__dirname, '..');
const { publicContentQuerySchema } = require('../dist/modules/content/content.schema.js');
const { engagementListQuerySchema } = require('../dist/modules/me/me.schema.js');

test('public content query schema rejects internal status and visibility overrides', () => {
  const valid = publicContentQuerySchema.parse({ page: '1', limit: '20', type: 'video' });
  assert.equal(valid.page, 1);
  assert.equal(valid.limit, 20);
  assert.equal(valid.type, 'video');

  assert.throws(() => publicContentQuerySchema.parse({ visibility: 'draft' }));
  assert.throws(() => publicContentQuerySchema.parse({ status: 'draft' }));
});

test('mobile feed and youtube endpoints enforce sole admin approval (no direct YouTube channel bypass)', () => {
  const mobileServiceSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/mobile/mobile.service.ts'),
    'utf8',
  );
  const mobileRoutesSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/mobile/mobile.routes.ts'),
    'utf8',
  );

  assert.doesNotMatch(mobileServiceSource, /fetchYouTubeVideos/);
  assert.doesNotMatch(mobileRoutesSource, /fetchYouTubeVideos/);
  assert.match(mobileRoutesSource, /listPublishedYouTubeVideos/);
  assert.match(mobileRoutesSource, /publicContentQuerySchema/);
  assert.match(mobileServiceSource, /AND visibility = 'published'/);
});

test('all privileged admin routers enforce requirePrivilegedMfa', () => {
  const privilegedRouteFiles = [
    'src/modules/notifications/notifications.routes.ts',
    'src/modules/ads/ads.routes.ts',
    'src/modules/ai/ai.routes.ts',
    'src/modules/analytics/analytics.routes.ts',
    'src/modules/admin/admin.routes.ts',
    'src/modules/admin/storage.routes.ts',
    'src/modules/appConfig/appConfig.routes.ts',
    'src/modules/wordOfDay/wordOfDay.routes.ts',
    'src/modules/youtube/youtube.routes.ts',
    'src/modules/website/website.routes.ts',
    'src/modules/website/website-storage.routes.ts',
  ];

  for (const relPath of privilegedRouteFiles) {
    const src = fs.readFileSync(path.join(apiRoot, relPath), 'utf8');
    assert.match(src, /requirePrivilegedMfa/, `${relPath} must enforce requirePrivilegedMfa`);
  }
});

test('public analytics most-played query excludes draft and deleted content', () => {
  const analyticsSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/analytics/analytics.service.ts'),
    'utf8',
  );
  assert.match(analyticsSource, /INNER JOIN content_items c ON c\.id::text = agg\.content_id/);
  assert.match(analyticsSource, /WHERE c\.visibility = 'published'/);
  assert.match(analyticsSource, /AND c\.deleted_at IS NULL/);
});

test('youtube thumbnail proxy restricts src hosts and validates image MIME types', () => {
  const youtubeRoutesSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/youtube/youtube.routes.ts'),
    'utf8',
  );
  const youtubeServiceSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/youtube/youtube.service.ts'),
    'utf8',
  );
  assert.match(youtubeRoutesSource, /ALLOWED_THUMBNAIL_HOSTS/);
  assert.match(youtubeRoutesSource, /X-Content-Type-Options/);
  assert.match(youtubeServiceSource, /\/\^image\\\/\(jpeg\|jpg\|png\|webp\|avif\|gif\)\$\//);
});

test('website proxy validates route parameters against traversal', () => {
  const websiteRoutesSource = fs.readFileSync(
    path.join(apiRoot, 'src/modules/website/website.routes.ts'),
    'utf8',
  );
  assert.match(websiteRoutesSource, /SAFE_ROUTE_PARAM/);
  assert.match(websiteRoutesSource, /websiteRouter\.param/);
});

test('engagement list query schema accepts limit=100 for signed-in library history', () => {
  const parsed = engagementListQuerySchema.parse({ limit: '100' });
  assert.equal(parsed.limit, 100);
});
