const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const apiRoot = path.resolve(__dirname, '..');
const { publicContentQuerySchema } = require('../dist/modules/content/content.schema.js');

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
