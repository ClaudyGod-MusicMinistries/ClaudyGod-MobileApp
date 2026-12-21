import { Router, type Request } from 'express';
import { asyncHandler } from '../../lib/asyncHandler';
import { UnauthorizedError } from '../../lib/errors';
import { validateSchema } from '../../lib/validation';
import { authenticate } from '../../middleware/authenticate';
import { requireCapability } from '../../middleware/rbac';
import {
  createDonationIntentSchema,
  createPrivacyDeleteRequestSchema,
  createPrivacyExportRequestSchema,
  createRatingSchema,
  createSupportRequestSchema,
  confirmMeEmailChangeSchema,
  engagementListQuerySchema,
  liveSubscriptionSchema,
  pushTokenSchema,
  removeLibraryItemSchema,
  requestMeEmailChangeSchema,
  requestMePasswordChangeSchema,
  saveLibraryItemSchema,
  trackPlayEventSchema,
  updateMePreferencesSchema,
  updateMeProfileSchema,
  startPlaybackSessionSchema,
  heartbeatPlaybackSchema,
  endPlaybackSessionSchema,
} from './me.schema';
import {
  createMeDonationIntent,
  cancelMePrivacyDeleteRequest,
  createMePrivacyDeleteRequest,
  createMePrivacyExportRequest,
  createMeRating,
  createMeSupportRequest,
  getMeBootstrap,
  getMeLibrary,
  getMeMostPlayed,
  getMeMetrics,
  getMePreferences,
  getMePrivacyOverview,
  getMeProfile,
  getMeRecentlyPlayed,
  getMeRecommendations,
  getMeSupportRequests,
  confirmMeEmailChange,
  requestMeEmailChange,
  requestMePasswordChange,
  removeMePushToken,
  recordMePlayEvent,
  removeMeLibraryItem,
  resetMeRecommendationSignals,
  saveMePushToken,
  saveMeLibraryItem,
  startPlaybackSession,
  heartbeatPlaybackSession,
  endPlaybackSession,
  updateMePreferences,
  updateMeProfile,
  upsertMeLiveSubscription,
} from './me.service';

export const meRouter = Router();

meRouter.use(authenticate, requireCapability('profile.self_manage'));

function requireUser(req: Request) {
  if (!req.user) {
    throw new UnauthorizedError('Unauthorized', 'AUTH_REQUIRED');
  }
  return req.user;
}

meRouter.get(
  '/bootstrap',
  asyncHandler(async (req, res) => {
    const result = await getMeBootstrap(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const result = await getMeProfile(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.patch(
  '/profile',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(updateMeProfileSchema, req.body);
    const result = await updateMeProfile(requireUser(req), payload);
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/account/email-change/request',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(requestMeEmailChangeSchema, req.body);
    const result = await requestMeEmailChange(requireUser(req), payload, {
      requestIp: req.ip,
      userAgent: req.header('user-agent') || undefined,
    });
    res.status(202).json(result);
  }),
);

meRouter.post(
  '/account/email-change/confirm',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(confirmMeEmailChangeSchema, req.body);
    const result = await confirmMeEmailChange(requireUser(req), payload, {
      requestIp: req.ip,
      userAgent: req.header('user-agent') || undefined,
    });
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/account/password-change/request',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(requestMePasswordChangeSchema, req.body);
    const result = await requestMePasswordChange(requireUser(req), payload, {
      requestIp: req.ip,
      userAgent: req.header('user-agent') || undefined,
    });
    res.status(202).json(result);
  }),
);

meRouter.get(
  '/metrics',
  asyncHandler(async (req, res) => {
    const result = await getMeMetrics(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/preferences',
  asyncHandler(async (req, res) => {
    const result = await getMePreferences(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.patch(
  '/preferences',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(updateMePreferencesSchema, req.body);
    const result = await updateMePreferences(requireUser(req), payload);
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/library',
  asyncHandler(async (req, res) => {
    const result = await getMeLibrary(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/library/items',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(saveLibraryItemSchema, req.body);
    const result = await saveMeLibraryItem(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.delete(
  '/library/items',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(removeLibraryItemSchema, req.body);
    const result = await removeMeLibraryItem(requireUser(req), payload);
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/privacy',
  asyncHandler(async (req, res) => {
    const result = await getMePrivacyOverview(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/privacy/export-request',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(createPrivacyExportRequestSchema, req.body);
    const result = await createMePrivacyExportRequest(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/privacy/reset-history',
  asyncHandler(async (req, res) => {
    const result = await resetMeRecommendationSignals(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/privacy/delete-request',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(createPrivacyDeleteRequestSchema, req.body);
    const result = await createMePrivacyDeleteRequest(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/privacy/delete-request/cancel',
  asyncHandler(async (req, res) => {
    const result = await cancelMePrivacyDeleteRequest(requireUser(req));
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/engagement/play-events',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(trackPlayEventSchema, req.body);
    const result = await recordMePlayEvent(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.get(
  '/engagement/recently-played',
  asyncHandler(async (req, res) => {
    const query = validateSchema(engagementListQuerySchema, req.query);
    const result = await getMeRecentlyPlayed(requireUser(req), {
      limit: query.limit,
      windowDays: query.windowDays,
    });
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/engagement/most-played',
  asyncHandler(async (req, res) => {
    const query = validateSchema(engagementListQuerySchema, req.query);
    const result = await getMeMostPlayed(requireUser(req), {
      limit: query.limit,
      windowDays: query.windowDays,
    });
    res.status(200).json(result);
  }),
);

meRouter.get(
  '/engagement/recommendations',
  asyncHandler(async (req, res) => {
    const query = validateSchema(engagementListQuerySchema, req.query);
    const result = await getMeRecommendations(requireUser(req), {
      limit: query.limit,
      windowDays: query.windowDays,
    });
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/engagement/live-subscriptions',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(liveSubscriptionSchema, req.body);
    const result = await upsertMeLiveSubscription(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/devices/push-token',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(pushTokenSchema, req.body);
    const result = await saveMePushToken(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.delete(
  '/devices/push-token',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(pushTokenSchema, req.body);
    const result = await removeMePushToken(requireUser(req), payload);
    res.status(200).json(result);
  }),
);

meRouter.post(
  '/support-requests',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(createSupportRequestSchema, req.body);
    const result = await createMeSupportRequest(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.get(
  '/support-requests',
  asyncHandler(async (req, res) => {
    res.status(200).json(await getMeSupportRequests(requireUser(req)));
  }),
);

meRouter.post(
  '/ratings',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(createRatingSchema, req.body);
    const result = await createMeRating(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/donation-intents',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(createDonationIntentSchema, req.body);
    const result = await createMeDonationIntent(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/playback/start',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(startPlaybackSessionSchema, req.body);
    const result = await startPlaybackSession(requireUser(req), payload);
    res.status(201).json(result);
  }),
);

meRouter.post(
  '/playback/:sessionId/heartbeat',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(heartbeatPlaybackSchema, req.body);
    await heartbeatPlaybackSession(requireUser(req), req.params.sessionId!, payload.positionMs);
    res.status(204).send();
  }),
);

meRouter.post(
  '/playback/:sessionId/end',
  asyncHandler(async (req, res) => {
    const payload = validateSchema(endPlaybackSessionSchema, req.body);
    await endPlaybackSession(requireUser(req), req.params.sessionId!, payload);
    res.status(204).send();
  }),
);
