/** Test-only HTTP/STOMP fixture mirroring Java contracts. This is not a live Java backend. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { WebSocketServer } = require('next/dist/compiled/ws');
const sharp = require('sharp');
const stamp = () => new Date().toISOString();
const own = 'user-1';
const accounts = [
  { email: 'son@example.test', id: own, role: 'USER' },
  { email: 'friend@example.test', id: 'user-2', role: 'USER' },
  { email: 'sender@example.test', id: 'user-3', role: 'USER' },
  { email: 'stranger@example.test', id: 'user-4', role: 'USER' },
  { email: 'admin@example.test', id: 'admin-1', role: 'ADMIN' },
];
const accessTokens = accounts.map(account => `access-${account.id}`);
const refreshTokens = accounts.map(account => `refresh-${account.id}`);
const images = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const videos = ['video/mp4', 'video/webm', 'video/quicktime'];
const chatFiles = ['audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/x-wav', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip', 'application/x-zip-compressed', 'text/plain'];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const valid = (condition, message, status = 400, code, details) => { if (!condition) throw Object.assign(new Error(message), { status, ...(code ? { code } : {}), ...(details ? { details } : {}) }); };
const mediaPurposes = ['AVATAR', 'COVER', 'POST', 'CHAT', 'PAGE'];
const validCategories = ['cafe', 'restaurant-food', 'fashion-store'];
const PLACE_CATEGORY_NAMES = new Map([
  ['cafe', 'Café'],
  ['restaurant-food', 'Nhà hàng & Ẩm thực'],
  ['fashion-store', 'Thời trang'],
  ['bakery', 'Tiệm bánh'],
  ['study', 'Học tập & Làm việc'],
]);
const CANONICAL_AMENITIES = [
  { id: 'wifi', name: 'Wi-Fi miễn phí' },
  { id: 'parking', name: 'Chỗ đỗ xe' },
  { id: 'air-conditioning', name: 'Máy lạnh' },
  { id: 'power-outlets', name: 'Ổ cắm điện' },
  { id: 'outdoor-seating', name: 'Chỗ ngồi ngoài trời' },
  { id: 'card-payment', name: 'Thanh toán thẻ / QR' },
  { id: 'delivery', name: 'Giao hàng' },
  { id: 'takeaway', name: 'Mang đi' },
  { id: 'fitting-room', name: 'Phòng thử đồ' },
  { id: 'pet-friendly', name: 'Thân thiện thú cưng' },
];
const FIXTURE_AMENITIES = CANONICAL_AMENITIES;
const CANONICAL_AMENITY_IDS = new Set(CANONICAL_AMENITIES.map(a => a.id));
const VALID_AMENITY_IDS = CANONICAL_AMENITY_IDS;
const VALID_PRICE_LEVELS = new Set(['BUDGET', 'MODERATE', 'UPSCALE', 'LUXURY']);
const FIXTURE_AREAS = [
  { id: 'hcm-quan-1', name: 'Quận 1', city: 'TP.HCM' },
  { id: 'hcm-quan-3', name: 'Quận 3', city: 'TP.HCM' },
  { id: 'hcm-quan-5', name: 'Quận 5', city: 'TP.HCM' },
  { id: 'hcm-quan-10', name: 'Quận 10', city: 'TP.HCM' },
  { id: 'hcm-binh-thanh', name: 'Bình Thạnh', city: 'TP.HCM' },
  { id: 'hcm-phu-nhuan', name: 'Phú Nhuận', city: 'TP.HCM' },
  { id: 'hcm-thu-duc', name: 'TP. Thủ Đức', city: 'TP.HCM' },
  { id: 'hn-hoan-kiem', name: 'Hoàn Kiếm', city: 'Hà Nội' },
  { id: 'hn-hai-ba-trung', name: 'Hai Bà Trưng', city: 'Hà Nội' },
  { id: 'hn-dong-da', name: 'Đống Đa', city: 'Hà Nội' },
  { id: 'hn-cau-giay', name: 'Cầu Giấy', city: 'Hà Nội' },
  { id: 'dl-da-lat', name: 'TP. Đà Lạt', city: 'Lâm Đồng' },
  { id: 'dn-hai-chau', name: 'Hải Châu', city: 'Đà Nẵng' },
];
const FIXTURE_AREA_BY_ID = new Map(FIXTURE_AREAS.map(a => [a.id, a]));
const FIXTURE_AREA_IDS = new Set(FIXTURE_AREA_BY_ID.keys());
const OPENING_HOURS_KEYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'note']);
const FORBIDDEN_CANONICAL_PLACE_FIELDS = new Set([
  'name',
  'placeName',
  'address',
  'location',
  'latitude',
  'longitude',
  'primaryCategoryId',
  'secondaryCategoryIds',
  'businessStatus',
  'recordStatus',
  'rating',
  'nReview',
  'attributes',
  'placeAttributes',
  'reviews',
  'authorScore',
  'communityRating',
  'ownerId',
  'placeId',
  'officialPlaceId',
  'officialVerified',
  'verified',
]);
const placeCategorySummary = categoryId => (categoryId ? { id: categoryId, name: PLACE_CATEGORY_NAMES.get(categoryId) || categoryId } : null);
const foldVietnamese = value => String(value ?? '').normalize('NFC').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const extractPlaceKeywords = raw => {
  if (raw === null || raw === undefined) return [];
  const tokens = new Set();
  for (const part of raw.trim().split(/[\s\p{Z}]+/u)) {
    if (part) tokens.add(part);
  }
  valid(tokens.size <= 10, 'Too many Place search keywords', 400, 'INVALID_REQUEST');
  return [...tokens];
};
const compareStrings = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniqueNonBlankStrings = items => Array.isArray(items) && items.every(item => typeof item === 'string' && item.trim().length > 0) && new Set(items).size === items.length;
const validAxis = (value, max) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
const normalizeZero = value => (value === 0 ? 0 : value);
const proposalView = p => ({
  id: p.id,
  status: p.status,
  name: p.name,
  primaryCategoryId: p.primaryCategoryId,
  secondaryCategoryIds: [...p.secondaryCategoryIds],
  imageIds: [...p.imageIds],
  ...(p.address != null ? { address: p.address } : {}),
  ...(p.latitude != null ? { latitude: p.latitude } : {}),
  ...(p.longitude != null ? { longitude: p.longitude } : {}),
  createdAt: p.createdAt,
  ...(p.placeId != null ? { placeId: p.placeId } : {}),
  ...(p.rejectionReason != null ? { rejectionReason: p.rejectionReason } : {}),
});
export function createFixture({ port = Number(process.env.FIXTURE_PORT || 3399), host = '127.0.0.1' } = {}) {
  const origin = `http://${host}:${port}`;
  let state, failures = [], sequence = 10;
  let fixturePasswords, resetRequests;
  const sockets = new Set();
  const createdResponses = new WeakSet();
  const id = prefix => `${prefix}-${++sequence}`;
  const find = (collection, key) => {
    const result = state[collection]?.find(item => item.id === key);
    valid(result, `${collection}: ${key} not found`, 404);
    return result;
  };
  function reset() {
    for (const socket of sockets) socket.close();
    sequence = 10; failures = [];
    fixturePasswords = new Map(accounts.map(account => [account.email, 'Passw0rd!test']));
    resetRequests = new Map();
    const now = stamp();
    const profile = (uid, name) => ({ id: uid, fullName: name, avatarUrl: `${origin}/media/avatar.png`, coverUrl: `${origin}/media/cover.png`, bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh', workplace: 'UIT', dob: '2000-01-01', gender: 'OTHER', readReceiptsEnabled: true, createdAt: now, updatedAt: now });
    const post = (pid, authorId, content, extra = {}) => ({ id: pid, authorId, content, mediaUrls: [], privacy: 'PUBLIC', customAudienceUserIds: [], taggedUserIds: [], groupId: null, pageId: null, sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0, createdAt: now, updatedAt: now, ...extra });
    state = {
      requests: [], wsEvents: [], profiles: [profile(own, 'Thiên Sơn'), profile('user-2', 'Bạn Kiểm Thử'), profile('user-3', 'Người gửi lời mời'), profile('user-4', 'Người Lạ Kiểm Thử'), profile('admin-1', 'Fixture Admin')],
      posts: [post('post-1', 'user-2', 'Bài viết từ backend'), post('post-2', own, 'Bài viết của Thiên Sơn')],
      comments: [], reactions: [], saved: [], reports: [], auditLogs: [], accountStatuses: Object.fromEntries(accounts.map(account => [account.id, 'ACTIVE'])), uploads: [], placeProposals: [], places: [], placePosts: [], pendingPlacePosts: [], placeRatings: Object.create(null), placeAttributes: Object.create(null), placeAmenities: Object.create(null), reviewRatings: [], reviewRatingVersions: Object.create(null), placeRatingVersions: Object.create(null), proposalIdempotency: Object.create(null), postIdempotency: Object.create(null), placeChangeIdempotency: Object.create(null),
      fanpages: [], pageAdmins: [], pageFollowers: [], fanpageVerifications: [],
      fanpagePlaceProfiles: Object.create(null), fanpageReviewReplies: [], fanpageReplyIdempotency: Object.create(null),
      fanpagePromotions: [], fanpagePromotionIdempotency: Object.create(null),
      friendships: [{ id: 'friendship-1', requesterId: 'user-3', addresseeId: own, status: 'PENDING', createdAt: now, respondedAt: null }, { id: 'friendship-2', requesterId: 'user-2', addresseeId: own, status: 'ACCEPTED', createdAt: now, respondedAt: now }],
      follows: [{ followerId: own, followeeId: 'user-2' }, { followerId: 'user-2', followeeId: own }], blocks: [], dismissed: [],
      conversations: [{ id: 'conversation-1', type: 'PRIVATE', fanpageId: null, participantIds: [own, 'user-2'], lastMessagePreview: 'Tin nhắn từ backend', lastMessageAt: now, createdAt: now }],
      messages: [{ id: 'message-1', conversationId: 'conversation-1', senderId: 'user-2', content: 'Tin nhắn từ backend', mediaUrl: null, storyReplyId: null, storyReplyPreviewUrl: null, sentAt: now, readBy: ['user-2'], deleted: false }],
      chatRequests: [],
      notifications: [{ id: 'notification-1', recipientId: own, actorId: 'user-2', type: 'COMMENT', targetType: 'POST', targetId: 'post-1', message: 'đã bình luận bài viết', read: false, createdAt: now }],
    };
  }
  const isOfficialFanpage = fp => Boolean(fp && fp.verified && typeof fp.officialPlaceId === 'string' && fp.officialPlaceId.trim().length > 0);
  const fanpageManagers = fpId => {
    const fp = state.fanpages.find(p => p.id === fpId);
    if (!fp) return [];
    const admins = state.pageAdmins.filter(a => a.pageId === fpId).map(a => a.userId);
    return [...new Set([fp.ownerId, ...admins].filter(Boolean))];
  };
  const isFanpageManager = (fpId, uid) => Boolean(fpId && uid) && fanpageManagers(fpId).includes(uid);
  const isFanpageFollower = (fpId, uid) => Boolean(fpId && uid) && state.pageFollowers.some(f => f.pageId === fpId && f.userId === uid);
  const effectivePromoStatus = (promo, nowMs = Date.now()) => {
    if (promo.status === 'SCHEDULED') {
      const startMs = promo.startAt ? Date.parse(promo.startAt) : NaN;
      const endMs = promo.endAt ? Date.parse(promo.endAt) : NaN;
      if (!Number.isNaN(startMs) && nowMs >= startMs) {
        return !Number.isNaN(endMs) && nowMs >= endMs ? 'EXPIRED' : 'ACTIVE';
      }
      return 'SCHEDULED';
    }
    if (promo.status === 'ACTIVE') {
      const endMs = promo.endAt ? Date.parse(promo.endAt) : NaN;
      if (!Number.isNaN(endMs) && nowMs >= endMs) return 'EXPIRED';
      return 'ACTIVE';
    }
    return promo.status;
  };
  const projectPromotion = (promo, { privileged, authenticated, nowMs = Date.now() }) => {
    const fanpage = state.fanpages.find(item => item.id === promo.fanpageId);
    const media = (promo.media || []).filter(item => authenticated || !String(item.url || '').startsWith('/api/media/'));
    return {
      ...promo,
      fanpageName: fanpage ? fanpage.name : promo.fanpageId,
      status: effectivePromoStatus(promo, nowMs),
      media,
      createdBy: privileged ? promo.createdBy : null,
      updatedBy: privileged ? promo.updatedBy : null,
      moderationReason: privileged ? promo.moderationReason : null,
      moderatedAt: privileged ? promo.moderatedAt : null,
      version: privileged ? promo.version : null,
    };
  };
  const parseFanpageDm = convId => {
    if (typeof convId !== 'string' || !convId.startsWith('dm-page:')) return null;
    const parts = convId.split(':');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return null;
    return { fanpageId: parts[1], recipientId: parts[2] };
  };
  const redactChatRequest = (req, viewer) => (req.fanpageId != null && viewer !== req.senderId ? { ...req, senderId: null } : { ...req });
  const hasAcceptedPersonalRequest = (a, b) =>
    state.chatRequests.some(
      r => r.fanpageId === null && r.status === 'ACCEPTED' && ((r.senderId === a && r.recipientId === b) || (r.senderId === b && r.recipientId === a)),
    );
  const sortConversationsNewest = list =>
    list.toSorted(
      (a, b) =>
        compareStrings(String(b.lastMessageAt || b.createdAt || ''), String(a.lastMessageAt || a.createdAt || '')) ||
        compareStrings(b.id, a.id),
    );
  const pushWsQueue = (targetActor, destination, payload) => {
    for (const client of sockets) {
      if (client.endpoint !== '/ws/websocket' || client.actor !== targetActor) continue;
      for (const [subscription, dest] of client.subscriptions) {
        if (dest === destination) {
          client.send(`MESSAGE\nsubscription:${subscription}\ndestination:${destination}\nmessage-id:${id('msg')}\ncontent-type:application/json\n\n${JSON.stringify(payload)}\0`);
        }
      }
    }
  };
  reset();
  const page = (items, query) => {
    const p = Math.max(0, Number(query.get('page') || 0)), size = Math.max(1, Number(query.get('size') || 20));
    return { content: items.slice(p * size, (p + 1) * size), page: p, size, totalElements: items.length, totalPages: Math.ceil(items.length / size), last: (p + 1) * size >= items.length };
  };
  const friendship = (actor, target) => state.friendships.find(f => [f.requesterId, f.addresseeId].includes(actor) && [f.requesterId, f.addresseeId].includes(target));
  const friends = actor => state.friendships.filter(f => f.status === 'ACCEPTED' && [f.requesterId, f.addresseeId].includes(actor)).map(f => f.requesterId === actor ? f.addresseeId : f.requesterId);
  // a block stops new cross-module interactions in both directions,
  // while every history row (messages, comments, reactions) stays where it is.
  const isBlockedEitherWay = (a, b) => Boolean(a && b) && state.blocks.some(block => (block.userId === a && block.targetId === b) || (block.userId === b && block.targetId === a));
  const isPlaceInteractionLocked = placeId => {
    if (!placeId) return false;
    const place = state.places.find(item => item.id === placeId);
    return Boolean(place && ((place.recordStatus && place.recordStatus !== 'ACTIVE') || place.businessStatus === 'PERMANENTLY_CLOSED' || place.businessStatus === 'RELOCATED'));
  };
  const findReviewTarget = reviewId => {
    const post = state.posts.find(item => item.id === reviewId && item.postType === 'REVIEW' && (item.publishStatus || 'PUBLISHED') === 'PUBLISHED');
    if (post) return { id: post.id, authorId: post.authorId, placeId: post.placeId, visibility: post.privacy, review: post.review };
    const pp = state.placePosts.find(item => item.postId === reviewId && item.postType === 'REVIEW');
    if (pp) return { id: pp.postId, authorId: pp.authorId, placeId: pp.placeId, visibility: pp.visibility, review: pp.review };
    return null;
  };
  const reviewScoringSummary = (reviewTarget, actor) => {
    const authorScore = reviewTarget.review.authorScore;
    const rows = state.reviewRatings.filter(item => item.reviewId === reviewTarget.id);
    const communityCount = rows.length;
    const communityAverage = communityCount === 0 ? null : Number((rows.reduce((s, r) => s + r.score, 0) / communityCount).toFixed(4));
    const reviewScore = communityCount === 0 ? authorScore : Number((0.5 * authorScore + 0.5 * communityAverage).toFixed(4));
    const weight = Number((1 + Math.log2(1 + communityCount)).toFixed(4));
    const summaryVersion = state.reviewRatingVersions[reviewTarget.id] || 1;
    const summary = { reviewId: reviewTarget.id, authorScore, communityCount, communityAverage, reviewScore, weight, summaryVersion };
    if (actor) {
      summary.myScore = rows.find(item => item.raterId === actor)?.score ?? null;
    }
    return summary;
  };
  const computePlaceRating = placeId => {
    const reviewPosts = state.posts.filter(item => item.placeId === placeId && item.postType === 'REVIEW');
    const published = reviewPosts
      .filter(item => (item.publishStatus || 'PUBLISHED') === 'PUBLISHED' && item.review)
      .sort((a, b) => compareStrings(String(b.publishedAt || b.createdAt || ''), String(a.publishedAt || a.createdAt || '')) || compareStrings(b.id, a.id));
    const liveByAuthor = new Map();
    for (const post of published) {
      if (!liveByAuthor.has(post.authorId)) liveByAuthor.set(post.authorId, post);
    }
    const liveReviews = [...liveByAuthor.values()];
    if (!liveReviews.length) {
      if (reviewPosts.length > 0) {
        return { placeId, rating: null, nReview: 0, summaryVersion: state.placeRatingVersions[placeId] || 1 };
      }
      return state.placeRatings[placeId] || { placeId, rating: null, nReview: 0, summaryVersion: state.placeRatingVersions[placeId] || 1 };
    }
    let weightedSum = 0;
    let totalWeight = 0;
    for (const review of liveReviews) {
      const summary = reviewScoringSummary({ id: review.id, authorId: review.authorId, placeId: review.placeId, visibility: review.privacy, review: review.review }, null);
      weightedSum += summary.reviewScore * summary.weight;
      totalWeight += summary.weight;
    }
    return {
      placeId,
      rating: totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 10000) / 10000 : null,
      nReview: liveReviews.length,
      summaryVersion: state.placeRatingVersions[placeId] || 1,
    };
  };
  const withPostPermissions = post => (
    post.placeId && isPlaceInteractionLocked(post.placeId)
      ? { ...post, permissions: { canViewAuthor: true, canReact: false, canComment: false, canRate: false } }
      : post
  );
  const placeView = p => {
    const summary = computePlaceRating(p.id);
    const secondaryIds = [...(p.secondaryCategoryIds || [])].sort();
    return {
      id: p.id,
      name: p.name,
      primaryCategoryId: p.primaryCategoryId,
      primaryCategory: placeCategorySummary(p.primaryCategoryId),
      secondaryCategoryIds: secondaryIds,
      secondaryCategories: secondaryIds.map(placeCategorySummary),
      businessStatus: p.businessStatus || 'ACTIVE',
      recordStatus: p.recordStatus || 'ACTIVE',
      location: p.location
        ? { address: p.location.address, latitude: p.location.latitude ?? null, longitude: p.location.longitude ?? null }
        : { address: p.address ?? null, latitude: p.latitude ?? null, longitude: p.longitude ?? null },
      rating: summary?.rating ?? null,
      reviewCount: summary?.nReview ?? 0,
      ...(p.mergedIntoPlaceId ? { mergedIntoPlaceId: p.mergedIntoPlaceId } : {}),
      ...(p.relocatedToPlaceId ? { relocatedToPlaceId: p.relocatedToPlaceId } : {}),
      priceLevel: p.priceLevel ?? null,
      area: p.area ? { ...p.area } : (p.areaId ? FIXTURE_AREA_BY_ID.get(p.areaId) ?? null : null),
      ...(p.coverImageUrl ? { coverImageUrl: p.coverImageUrl } : {}),
    };
  };
  const repliesForReview = reviewId =>
    state.fanpageReviewReplies
      .filter(item => item.reviewId === reviewId)
      .sort((a, b) => compareStrings(a.createdAt, b.createdAt) || compareStrings(a.id, b.id))
      .map(item => ({ ...item }));
  const parseOptionalFanpageContext = ({ query, headerFanpageId, bodyFanpageId } = {}) => {
    const rawHeader = Array.isArray(headerFanpageId) ? headerFanpageId[0] : headerFanpageId;
    const candidates = [rawHeader, query?.get('actingFanpageId'), bodyFanpageId];
    const normalized = [];
    for (const candidate of candidates) {
      if (candidate === undefined || candidate === null) continue;
      valid(typeof candidate === 'string' && candidate.trim().length > 0, 'Invalid actingFanpageId', 400, 'INVALID_REQUEST');
      const trimmed = candidate.trim();
      if (!normalized.includes(trimmed)) normalized.push(trimmed);
    }
    valid(normalized.length <= 1, 'Conflicting fanpage identity context', 400, 'INVALID_REQUEST');
    return normalized[0] ?? null;
  };
  const assertActingFanpageAuthorized = (fanpageId, actor, { requireVerifiedPlace = false, placeId = null } = {}) => {
    valid(Boolean(actor), 'Missing or invalid access token', 401, 'UNAUTHENTICATED');
    const fanpage = state.fanpages.find(item => item.id === fanpageId);
    valid(fanpage, 'Fanpage not authorized for actor', 403, 'PERMISSION_DENIED');
    const isManager = fanpage.ownerId === actor || state.pageAdmins.some(item => item.pageId === fanpage.id && item.userId === actor);
    valid(isManager, 'Only Fanpage managers may act as this Fanpage', 403, 'PERMISSION_DENIED');
    valid(fanpage.verified && fanpage.officialPlaceId, 'Only verified Official Fanpage may use fanpage identity mode', 403, 'FANPAGE_NOT_VERIFIED');
    if (requireVerifiedPlace && placeId) {
      valid(fanpage.officialPlaceId === placeId, 'Fanpage is not verified official page of this Place', 403, 'PERMISSION_DENIED');
    }
    return fanpage;
  };
  const resolveProfileImage = mediaId => {
    const upload = state.uploads.find(item => item.id === mediaId);
    return {
      mediaId,
      url: upload?.url || `${origin}/media/PAGE/profile/${mediaId}`,
    };
  };
  const buildFanpagePlaceProfileDto = fanpage => {
    const stored = state.fanpagePlaceProfiles[fanpage.id] || {
      openingHours: {},
      galleryImageIds: [],
      menuImageIds: [],
      catalogImageIds: [],
      menuItems: [],
      catalogItems: [],
      amenityIds: [],
      updatedAt: null,
    };
    const amenityIds = [...(stored.amenityIds || [])];
    return {
      fanpageId: fanpage.id,
      fanpageName: fanpage.name ?? null,
      placeId: fanpage.officialPlaceId ?? '',
      officialVerified: Boolean(fanpage.verified),
      dataSource: 'FANPAGE_SELF_DECLARED',
      openingHours: { ...(stored.openingHours || {}) },
      galleryImages: (stored.galleryImageIds || []).map(resolveProfileImage),
      menuImages: (stored.menuImageIds || []).map(resolveProfileImage),
      catalogImages: (stored.catalogImageIds || []).map(resolveProfileImage),
      menuItems: (stored.menuItems || []).map(item => ({
        name: item.name,
        price: item.price ?? null,
        currency: item.currency ?? null,
        description: item.description ?? null,
        mediaId: item.mediaId ?? null,
        imageUrl: item.mediaId ? resolveProfileImage(item.mediaId).url : null,
      })),
      catalogItems: (stored.catalogItems || []).map(item => ({
        name: item.name,
        price: item.price ?? null,
        currency: item.currency ?? null,
        description: item.description ?? null,
        mediaId: item.mediaId ?? null,
        imageUrl: item.mediaId ? resolveProfileImage(item.mediaId).url : null,
      })),
      amenities: amenityIds.map(aid => FIXTURE_AMENITIES.find(a => a.id === aid) || { id: aid, name: aid }),
      amenityIds,
      updatedAt: stored.updatedAt ?? null,
    };
  };
  const placePostView = (post, actor, actingFanpage = null) => {
    if (actor && isBlockedEitherWay(post.authorId, actor)) return null;
    const replies = post.postType === 'REVIEW' ? repliesForReview(post.postId) : [];
    const fanpageSeesFriendsReview = Boolean(
      actingFanpage &&
      post.postType === 'REVIEW' &&
      actingFanpage.verified &&
      actingFanpage.officialPlaceId === post.placeId,
    );
    const canSeeFull = actingFanpage
      ? post.visibility === 'PUBLIC' || fanpageSeesFriendsReview
      : post.visibility === 'PUBLIC' || (actor && (actor === post.authorId || friends(actor).includes(post.authorId)));
    if (!canSeeFull) {
      if (post.postType !== 'REVIEW') return null;
      return {
        postId: post.postId,
        postType: 'REVIEW',
        visibility: 'FRIENDS',
        placeId: post.placeId,
        publishStatus: 'PUBLISHED',
        accessMode: 'ANONYMOUS_READ_ONLY',
        author: null,
        authorDisplay: 'Người dùng ẩn danh',
        ...(post.content !== undefined ? { content: post.content } : {}),
        ...(replies.length ? { fanpageReplies: replies } : {}),
        permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
      };
    }
    const authorProfile = state.profiles.find(item => item.id === post.authorId);
    const canInteract = Boolean(actor) && !isPlaceInteractionLocked(post.placeId);
    const fanpageInteractive = actingFanpage ? actor === post.authorId && canInteract : canInteract;
    const canFanpageReply = Boolean(
      actingFanpage &&
      post.postType === 'REVIEW' &&
      actingFanpage.verified &&
      actingFanpage.officialPlaceId === post.placeId &&
      !isPlaceInteractionLocked(post.placeId),
    );
    return {
      postId: post.postId,
      postType: post.postType,
      visibility: post.visibility,
      placeId: post.placeId,
      publishStatus: 'PUBLISHED',
      accessMode: 'FULL',
      commentCount: post.commentCount || 0,
      reactionCount: post.reactionCount || 0,
      shareCount: post.shareCount || 0,
      author: { id: post.authorId, ...(authorProfile?.fullName ? { displayName: authorProfile.fullName } : {}) },
      ...(post.content !== undefined ? { content: post.content } : {}),
      ...(post.publishedAt !== undefined ? { publishedAt: post.publishedAt } : {}),
      ...(post.mediaUrls !== undefined ? { mediaUrls: [...post.mediaUrls] } : {}),
      ...(post.review !== undefined ? { review: post.review } : {}),
      ...(replies.length ? { fanpageReplies: replies } : {}),
      permissions: {
        canViewAuthor: true,
        canReact: fanpageInteractive,
        canComment: fanpageInteractive,
        canRate: actingFanpage ? false : canInteract && actor !== post.authorId && post.postType === 'REVIEW',
        ...(actingFanpage ? { canFanpageReply } : {}),
      },
    };
  };
  // Typed posts answer with the PB-02 `PostFull` shape (postId / visibility / publishedAt / author).
  const postFullView = (post, actor = null, actingFanpage = null) => {
    const authorProfile = state.profiles.find(item => item.id === post.authorId);
    const canInteract = !isPlaceInteractionLocked(post.placeId);
    const fanpageInteractive = actingFanpage ? actor === post.authorId && canInteract : canInteract;
    const replies = post.postType === 'REVIEW' ? repliesForReview(post.id) : [];
    const canFanpageReply = Boolean(
      actingFanpage &&
      post.postType === 'REVIEW' &&
      actingFanpage.verified &&
      actingFanpage.officialPlaceId === post.placeId &&
      canInteract,
    );
    return {
      postId: post.id,
      postType: post.postType,
      visibility: post.privacy,
      ...(post.placeId ? { placeId: post.placeId } : {}),
      ...(post.placeProposalId ? { placeProposalId: post.placeProposalId } : {}),
      publishStatus: post.publishStatus || 'PUBLISHED',
      editCount: post.editCount || 0,
      version: post.version || 1,
      publishedAt: post.createdAt,
      accessMode: 'FULL',
      commentCount: post.commentCount || 0,
      reactionCount: post.reactionCount || 0,
      shareCount: post.shareCount || 0,
      author: { id: post.authorId, ...(authorProfile?.fullName ? { displayName: authorProfile.fullName } : {}) },
      ...(post.content !== undefined ? { content: post.content } : {}),
      ...(post.mediaUrls?.length ? { mediaUrls: [...post.mediaUrls] } : {}),
      ...(post.review !== undefined ? { review: post.review } : {}),
      ...(replies.length ? { fanpageReplies: replies } : {}),
      permissions: {
        canViewAuthor: true,
        canReact: fanpageInteractive,
        canComment: fanpageInteractive,
        canRate: actingFanpage ? false : canInteract && Boolean(actor) && actor !== post.authorId && post.postType === 'REVIEW',
        ...(actingFanpage ? { canFanpageReply } : {}),
      },
    };
  };
  const isAdmin = uid => accounts.find(item => item.id === uid)?.role === 'ADMIN';
  const recordAudit = (actorId, action, targetType, targetId, outcome, reason, detail, sourceService = 'moderation-service') => {
    state.auditLogs.unshift({
      id: id('audit'),
      actorId: actorId || 'anonymous',
      action,
      targetType,
      targetId,
      outcome,
      reason: reason == null ? null : String(reason).trim().slice(0, 500),
      detail: detail == null ? null : String(detail).trim().slice(0, 255),
      sourceService,
      occurredAt: stamp(),
    });
  };
  // Every post — legacy or PB-02 typed — obeys the same visibility matrix (AT-07/AT-08),
  // and a block in either direction hides the author's posts even from the author's page.
  const canViewPost = (post, uid) => !isBlockedEitherWay(post.authorId, uid) && (post.authorId === uid || post.privacy === 'PUBLIC' || post.privacy === 'FRIENDS' && friends(uid).includes(post.authorId) || post.privacy === 'CUSTOM' && post.customAudienceUserIds.includes(uid));
  const visibleTo = (post, uid) => canViewPost(post, uid);
  const canViewProposalMedia = (uploadId, uid) => state.placeProposals.some(p => p.imageIds.includes(uploadId) && (p.proposerId === uid || isAdmin(uid)));
  const canViewPlaceCoverMedia = (uploadUrl, uid) => Boolean(uid) && state.places.some(p => ((p.recordStatus || 'ACTIVE') === 'ACTIVE' || p.mergedIntoPlaceId || p.relocatedToPlaceId) && p.coverImageUrl === uploadUrl);
  const requireIdempotencyKey = key => {
    valid(typeof key === 'string' && key.trim().length > 0 && key.length <= 128, 'Idempotency-Key phải dài 1–128 ký tự', 400, 'INVALID_REQUEST');
    return key;
  };
  function target(type, key) {
    return find(({ POST: 'posts', COMMENT: 'comments' })[type] || '', key);
  }
  function counts(type, key) {
    const item = target(type, key);
    item.reactionCount = state.reactions.filter(r => r.targetType === type && r.targetId === key).length;
  }
  const ATTRIBUTE_IDS = {
    cafe: ['drink-quality', 'quiet-space', 'study-work-friendly', 'service-quality'],
    'restaurant-food': ['food-quality', 'hygiene', 'comfortable-space', 'staff-attitude'],
    'fashion-store': ['style-variety', 'value-for-money', 'fitting-room', 'fashion-staff-attitude'],
  };
  const ATTRIBUTE_LABELS = {
    'drink-quality': 'Chất lượng đồ uống',
    'quiet-space': 'Không gian yên tĩnh',
    'study-work-friendly': 'Phù hợp học tập/làm việc',
    'service-quality': 'Chất lượng phục vụ',
    'food-quality': 'Chất lượng món ăn',
    hygiene: 'Vệ sinh',
    'comfortable-space': 'Không gian thoải mái',
    'staff-attitude': 'Thái độ nhân viên',
    'style-variety': 'Đa dạng mẫu mã',
    'value-for-money': 'Tương xứng giá – chất lượng',
    'fitting-room': 'Trải nghiệm phòng thử',
    'fashion-staff-attitude': 'Thái độ nhân viên',
  };
  const computePlaceAttributes = (placeId, expanded = false) => {
    const mergedMap = new Map();
    state.placePosts.forEach((item, index) => {
      if (item.placeId !== placeId || item.postType !== 'REVIEW' || !item.review) return;
      mergedMap.set(item.postId, {
        postId: item.postId,
        authorId: item.authorId,
        publishedAt: item.publishedAt || '',
        seq: index,
        review: item.review,
      });
    });
    [...state.posts].reverse().forEach((item, index) => {
      if (
        item.placeId !== placeId ||
        item.postType !== 'REVIEW' ||
        (item.publishStatus || 'PUBLISHED') !== 'PUBLISHED' ||
        !item.review
      ) {
        return;
      }
      const prev = mergedMap.get(item.id);
      mergedMap.set(item.id, {
        postId: item.id,
        authorId: item.authorId,
        publishedAt: prev?.publishedAt || item.createdAt || '',
        seq: prev ? prev.seq : state.placePosts.length + index,
        review: item.review,
      });
    });

    const reviews = [...mergedMap.values()].sort((a, b) => {
      const tb = Date.parse(b.publishedAt) || 0;
      const ta = Date.parse(a.publishedAt) || 0;
      if (tb !== ta) return tb - ta;
      return b.seq - a.seq;
    });

    const hasLiveAttributes = reviews.some(r => Array.isArray(r.review?.attributes) && r.review.attributes.length > 0);
    if (!hasLiveAttributes && state.placeAttributes[placeId]) {
      const seeded = state.placeAttributes[placeId];
      const rawAdv = Array.isArray(seeded.advantages) ? seeded.advantages.filter(i => i.positiveRatio > 0.5) : [];
      const rawDis = Array.isArray(seeded.disadvantages) ? seeded.disadvantages.filter(i => i.negativeRatio > 0.5) : [];
      const hasMore = !expanded && (Boolean(seeded.hasMore) || rawAdv.length > 5 || rawDis.length > 2);
      return {
        placeId,
        advantages: expanded ? rawAdv : rawAdv.slice(0, 5),
        disadvantages: expanded ? rawDis : rawDis.slice(0, 2),
        hasMore,
      };
    }

    const seenAuthorAttr = new Set();
    const stats = new Map();
    for (const review of reviews) {
      for (const attr of review.review?.attributes || []) {
        const dedupKey = `${review.authorId}\0${attr.attributeId}`;
        if (seenAuthorAttr.has(dedupKey)) continue;
        seenAuthorAttr.add(dedupKey);
        const cur = stats.get(attr.attributeId) || { sum: 0, respondents: 0, positiveCount: 0, negativeCount: 0 };
        cur.sum += attr.score;
        cur.respondents += 1;
        if (attr.score >= 4) cur.positiveCount += 1;
        else if (attr.score <= 2) cur.negativeCount += 1;
        stats.set(attr.attributeId, cur);
      }
    }

    const advantages = [];
    const disadvantages = [];
    for (const [attributeId, s] of stats.entries()) {
      const averageScore = Number((s.sum / s.respondents).toFixed(2));
      const name = ATTRIBUTE_LABELS[attributeId] || attributeId;
      if (s.positiveCount * 2 > s.respondents) {
        advantages.push({
          attributeId,
          name,
          averageScore,
          respondents: s.respondents,
          positiveRatio: Number((s.positiveCount / s.respondents).toFixed(4)),
          _count: s.positiveCount,
        });
      } else if (s.negativeCount * 2 > s.respondents) {
        disadvantages.push({
          attributeId,
          name,
          averageScore,
          respondents: s.respondents,
          negativeRatio: Number((s.negativeCount / s.respondents).toFixed(4)),
          _count: s.negativeCount,
        });
      }
    }

    advantages.sort(
      (a, b) =>
        b._count - a._count ||
        b.positiveRatio - a.positiveRatio ||
        b.averageScore - a.averageScore ||
        a.attributeId.localeCompare(b.attributeId),
    );
    disadvantages.sort(
      (a, b) =>
        b._count - a._count ||
        b.negativeRatio - a.negativeRatio ||
        a.averageScore - b.averageScore ||
        a.attributeId.localeCompare(b.attributeId),
    );

    const cleanAdv = advantages.map(({ _count, ...rest }) => rest);
    const cleanDis = disadvantages.map(({ _count, ...rest }) => rest);
    const hasMore = !expanded && (cleanAdv.length > 5 || cleanDis.length > 2);
    return {
      placeId,
      advantages: expanded ? cleanAdv : cleanAdv.slice(0, 5),
      disadvantages: expanded ? cleanDis : cleanDis.slice(0, 2),
      hasMore,
    };
  };
  function createTypedPost(body, actor, headers) {
    const key = requireIdempotencyKey(headers.idempotencyKey);
    valid(body && typeof body === 'object' && !Array.isArray(body), 'Invalid body', 422, 'INVALID_POST_PAYLOAD');
    valid(body.postType === 'SHARE' || body.postType === 'REVIEW', 'postType must be SHARE or REVIEW', 422, 'INVALID_POST_PAYLOAD');
    valid(body.visibility === 'PUBLIC' || body.visibility === 'FRIENDS', 'visibility must be PUBLIC or FRIENDS', 422, 'INVALID_VISIBILITY');
    const hasPlace = body.placeId !== undefined, hasProposal = body.placeProposalId !== undefined;
    valid(hasPlace !== hasProposal, 'Exactly one of placeId or placeProposalId is required', 422, 'INVALID_TARGET');
    valid(body.content === undefined || typeof body.content === 'string' && body.content.trim().length > 0, 'content must not be blank', 422, 'INVALID_POST_PAYLOAD');
    const mediaIds = body.mediaIds === undefined ? [] : body.mediaIds;
    valid(Array.isArray(mediaIds) && mediaIds.length <= 20 && uniqueNonBlankStrings(mediaIds), 'mediaIds must be 1-20 unique ids', 422, 'INVALID_MEDIA');
    valid(body.content !== undefined || mediaIds.length >= 1, 'A post requires content or media', 422, 'INVALID_POST_PAYLOAD');
    if (body.postType === 'REVIEW') {
      const review = body.review;
      valid(review && typeof review === 'object' && Number.isInteger(review.authorScore) && review.authorScore >= 1 && review.authorScore <= 5, 'authorScore must be an integer 1..5', 422, 'INVALID_REVIEW_SCORE');
      if (review.attributes !== undefined) {
        valid(Array.isArray(review.attributes) && review.attributes.length <= 12 && uniqueNonBlankStrings(review.attributes.map(item => item && item.attributeId)), 'Invalid attributes', 422, 'INVALID_ATTRIBUTE');
      }
    } else {
      valid(body.review === undefined, 'SHARE must not carry a review', 422, 'INVALID_POST_PAYLOAD');
    }

    let placeId, placeProposalId, allowedCategoryIds = [], publishStatus = 'PUBLISHED';
    if (hasPlace) {
      const place = state.places.find(item => item.id === body.placeId);
      valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
      const status = place.businessStatus || 'ACTIVE';
      valid(status !== 'PERMANENTLY_CLOSED' && status !== 'RELOCATED', 'Place is closed', 409, 'PLACE_CLOSED');
      if (body.postType === 'REVIEW') valid(status !== 'TEMPORARILY_CLOSED', 'Place is temporarily closed', 409, 'PLACE_CLOSED');
      placeId = place.id;
      allowedCategoryIds = [place.primaryCategoryId, ...(place.secondaryCategoryIds || [])];
    } else {
      const proposal = state.placeProposals.find(item => item.id === body.placeProposalId);
      valid(proposal, 'Proposal not found', 404, 'RESOURCE_NOT_FOUND');
      valid(proposal.proposerId === actor, 'Forbidden', 403, 'PERMISSION_DENIED');
      valid(proposal.status === 'PENDING', 'Proposal already decided', 409, 'PROPOSAL_ALREADY_DECIDED');
      placeProposalId = proposal.id;
      allowedCategoryIds = [proposal.primaryCategoryId, ...(proposal.secondaryCategoryIds || [])];
      publishStatus = 'PENDING_PLACE';
    }

    const allowedAttributes = new Set(allowedCategoryIds.flatMap(cid => ATTRIBUTE_IDS[cid] || []));
    for (const attribute of (body.review && body.review.attributes) || []) {
      valid(attribute && allowedAttributes.has(attribute.attributeId) && Number.isInteger(attribute.score) && attribute.score >= 1 && attribute.score <= 5, 'Attribute does not belong to this category', 422, 'INVALID_ATTRIBUTE');
    }
    const mediaUrls = mediaIds.map(mediaId => {
      const upload = state.uploads.find(item => item.id === mediaId);
      valid(upload && upload.ownerId === actor, 'Media is not yours', 403, 'PERMISSION_DENIED');
      return upload.url;
    });

    const idemKey = actor + ':create-post:' + key;
    const fingerprint = JSON.stringify(body);
    const previous = state.postIdempotency[idemKey];
    if (previous) {
      valid(previous.fingerprint === fingerprint, 'Idempotency key reused with a different body', 409, 'IDEMPOTENCY_KEY_REUSED');
      return previous.response;
    }

    const postId = id('post');
    const now = stamp();
    const response = {
      postId,
      postType: body.postType,
      visibility: body.visibility,
      ...(placeId ? { placeId } : { placeProposalId }),
      publishStatus,
      editCount: 0,
      version: 1,
    };
    state.postIdempotency[idemKey] = { fingerprint, response };
    // PENDING_PLACE stays out of both the Feed and the Place post list until approval.
    if (publishStatus === 'PENDING_PLACE') {
      state.pendingPlacePosts.push({
        postId,
        placeProposalId,
        authorId: actor,
        postType: body.postType,
        visibility: body.visibility,
        publishStatus: 'PENDING_PLACE',
        ...(body.content !== undefined ? { content: body.content } : {}),
        mediaUrls,
        ...(body.review !== undefined ? { review: body.review } : {}),
        createdAt: now,
      });
      return response;
    }

    state.posts.unshift({
      id: postId, authorId: actor, content: body.content || '', mediaUrls,
      privacy: body.visibility, customAudienceUserIds: [], taggedUserIds: [], groupId: null, pageId: null,
      sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0,
      createdAt: now, updatedAt: now,
      postType: body.postType, placeId, publishStatus, editCount: 0, version: 1, accessMode: 'FULL',
      ...(body.review !== undefined ? { review: body.review } : {}),
    });
    state.placePosts.push({
      postId,
      placeId,
      authorId: actor,
      postType: body.postType,
      visibility: body.visibility,
      ...(body.content !== undefined ? { content: body.content } : {}),
      ...(mediaUrls.length ? { mediaUrls } : {}),
      ...(body.review !== undefined ? { review: body.review } : {}),
      publishedAt: now,
    });
    return response;
  }
  async function dispatch(method, path, query, body, actor, mediaBytes, headers = {}) {
    let match;
    const fpCtx = parseOptionalFanpageContext({ query, headerFanpageId: headers.xFanpageId });
    const hasBodyPageId = Boolean(body && body.pageId != null && String(body.pageId).trim().length > 0);
    const isTypedPostPayload = Boolean(
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      ['postType', 'placeId', 'placeProposalId', 'visibility', 'review', 'mediaIds'].some(field => body[field] !== undefined),
    );
    if (path === '/api/posts' && method === 'POST') {
      if ((fpCtx || hasBodyPageId) && body?.postType === 'REVIEW') {
        valid(false, 'Official Fanpage cannot submit REVIEW posts', 403, 'FANPAGE_REVIEW_FORBIDDEN');
      }
      if (fpCtx && isTypedPostPayload) {
        valid(false, 'Official Fanpage cannot create place-linked user posts', 403, 'PERMISSION_DENIED');
      }
    }
    if (fpCtx) {
      if (/^\/api\/reviews\/[^/]+\/community-rating$/.test(path) && method === 'PUT') {
        valid(false, 'Official Fanpage cannot submit community ratings', 403, 'PERMISSION_DENIED');
      }
      if ((/^\/api\/(reviews|shares)\/[^/]+$/.test(path) && method === 'PATCH') || (/^\/api\/posts\/[^/]+$/.test(path) && ['PUT', 'DELETE'].includes(method))) {
        valid(false, 'Official Fanpage cannot edit or delete posts', 403, 'PERMISSION_DENIED');
      }
    }
    const pair = item => item.targetType === (body.targetType || query.get('targetType')) && item.targetId === (body.targetId || query.get('targetId')) && item.userId === actor;
    if (path === '/api/recommendations/review-assist/scores' && method === 'POST') {
      valid(typeof body.placeId === 'string' && body.placeId.trim(), 'placeId is required');
      valid(typeof body.content === 'string' && body.content.trim(), 'content is required');
      const place = state.places.find(item => item.id === body.placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
      valid(place, 'Không tìm thấy địa điểm', 404);
      if (place.primaryCategoryId !== 'cafe') return [];

      const examples = [
        { attributeId: 'quiet-space', suggestedScore: 1, phrase: /quán ồn/iu },
        { attributeId: 'drink-quality', suggestedScore: 5, phrase: /cà phê ngon/iu },
      ];
      return examples.flatMap(({ attributeId, suggestedScore, phrase }) => {
        const evidence = body.content.match(phrase)?.[0];
        return evidence ? [{ attributeId, attributeName: ATTRIBUTE_LABELS[attributeId], suggestedScore, evidence }] : [];
      });
    }
    if (path === '/api/recommendations/review-assist/privacy' && method === 'POST') {
      valid(typeof body.content === 'string', 'content must be a string');
      valid(['PUBLIC', 'FRIENDS'].includes(body.visibility), 'visibility must be PUBLIC or FRIENDS');
      if (body.visibility === 'PUBLIC') return [];
      const evidence = body.content.match(/mình là nhân viên ca tối ở đây/iu)?.[0];
      return evidence ? [{ kind: 'WORKPLACE', evidence }] : [];
    }
    if (path === '/api/auth/me' && method === 'GET') { const account = accounts.find(item => item.id === actor); return { id: actor, email: account.email, roles: [account.role], status: state.accountStatuses[actor] || 'ACTIVE' }; }
    if ((match = path.match(/^\/api\/auth\/admin\/accounts\/([^/]+)\/(ban|unban)$/)) && method === 'PUT') {
      const targetAccountId = decodeURIComponent(match[1]);
      const op = match[2];
      const auditAction = op === 'ban' ? 'ACCOUNT_BAN' : 'ACCOUNT_UNBAN';
      valid(
        body && typeof body === 'object' && !Array.isArray(body) && typeof body.reason === 'string' && body.reason.trim().length > 0 && body.reason.length <= 500,
        'reason is required and must be <= 500 characters',
        400,
        'VALIDATION_ERROR',
      );
      if (!isAdmin(actor)) {
        recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'DENIED', null, 'PERMISSION_DENIED', 'auth-service');
        valid(false, 'Admin access required', 403, 'PERMISSION_DENIED');
      }
      if (op === 'ban' && actor === targetAccountId) {
        recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'FAILED', body.reason, 'CANNOT_BAN_SELF', 'auth-service');
        valid(false, 'Admins cannot ban their own account', 400, 'CANNOT_BAN_SELF');
      }
      const targetAccount = accounts.find(item => item.id === targetAccountId);
      if (!targetAccount) {
        recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'FAILED', body.reason, 'ACCOUNT_NOT_FOUND', 'auth-service');
        valid(false, 'Account not found', 404, 'ACCOUNT_NOT_FOUND');
      }
      const currentStatus = state.accountStatuses[targetAccountId] || 'ACTIVE';
      if (op === 'ban' && currentStatus === 'BANNED') {
        recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'FAILED', body.reason, 'ACCOUNT_ALREADY_BANNED', 'auth-service');
        valid(false, 'Account is already banned', 409, 'ACCOUNT_ALREADY_BANNED');
      }
      if (op === 'unban' && currentStatus === 'ACTIVE') {
        recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'FAILED', body.reason, 'ACCOUNT_NOT_BANNED', 'auth-service');
        valid(false, 'Account is not banned', 409, 'ACCOUNT_NOT_BANNED');
      }
      const nextStatus = op === 'ban' ? 'BANNED' : 'ACTIVE';
      state.accountStatuses[targetAccountId] = nextStatus;
      recordAudit(actor, auditAction, 'ACCOUNT', targetAccountId, 'SUCCESS', body.reason, op === 'ban' ? 'REFRESH_TOKENS_REVOKED:1' : null, 'auth-service');
      return { accountId: targetAccountId, status: nextStatus };
    }
    if (path === '/api/users/me' && method === 'GET') return find('profiles', actor);
    if (path === '/api/users/me' && method === 'PUT') {
      // Mirrors Spring Jackson binding for LocalDate dob and Gender enum: blank "" is HTTP 400.
      valid(!('dob' in body) || body.dob == null || typeof body.dob === 'string' && body.dob !== '', 'Invalid dob', 400, 'INVALID_REQUEST');
      valid(!('gender' in body) || body.gender == null || ['MALE', 'FEMALE', 'OTHER'].includes(body.gender), 'Invalid gender', 400, 'INVALID_REQUEST');
      const item = find('profiles', actor);
      for (const field of ['fullName', 'bio', 'dob', 'gender', 'location', 'workplace', 'readReceiptsEnabled']) if (body[field] != null) item[field] = body[field];
      item.updatedAt = stamp(); return item;
    }
    if ((match = path.match(/^\/api\/users\/me\/(avatar|cover)$/)) && method === 'PUT') {
      valid(body.mediaUrl, 'mediaUrl is required'); const item = find('profiles', actor); item[`${match[1]}Url`] = body.mediaUrl; return item;
    }
    if (path === '/api/users/search' && method === 'GET') return page(state.profiles.filter(p => p.fullName.toLowerCase().includes((query.get('q') || '').toLowerCase())), query);
    if (path === '/api/users/me/friends' && method === 'GET') return page(state.profiles.filter(p => friends(actor).includes(p.id)), query);
    if (path === '/api/users/me/following' && method === 'GET') {
      const ids = state.follows.filter(f => f.followerId === actor && !isBlockedEitherWay(actor, f.followeeId)).map(f => f.followeeId);
      return page(state.profiles.filter(p => ids.includes(p.id)), query);
    }
    if (path === '/api/users/me/friend-requests' && method === 'GET') return page(state.friendships.filter(f => f.addresseeId === actor && f.status === 'PENDING'), query);
    if (path === '/api/users/me/friend-requests/sent' && method === 'GET') return page(state.friendships.filter(f => f.requesterId === actor && f.status === 'PENDING'), query);
    if (path === '/api/users/me/blocked' && method === 'GET') return page(state.profiles.filter(p => state.blocks.some(b => b.userId === actor && b.targetId === p.id)), query);
    if (path === '/api/users/me/suggestions' && method === 'GET') return state.profiles.filter(p => p.id !== actor && !friendship(actor, p.id) && !state.dismissed.includes(p.id) && !isBlockedEitherWay(actor, p.id)).slice(0, Number(query.get('limit') || 10)).map(profile => ({ profile, mutualFriendCount: 0 }));
    if ((match = path.match(/^\/api\/users\/me\/suggestions\/([^/]+)$/)) && method === 'DELETE') { state.dismissed.push(match[1]); return null; }
    if ((match = path.match(/^\/api\/users\/friend-requests\/([^/]+)\/(accept|decline)$/)) && method === 'PUT') {
      const item = find('friendships', match[1]); valid([item.requesterId, item.addresseeId].includes(actor), 'Not a party', 403);
      if (match[2] === 'accept') {
        valid(item.addresseeId === actor, 'Only addressee may accept', 403); item.status = 'ACCEPTED'; item.respondedAt = stamp();
        for (const [a, b] of [[item.requesterId, item.addresseeId], [item.addresseeId, item.requesterId]]) if (!state.follows.some(f => f.followerId === a && f.followeeId === b)) state.follows.push({ followerId: a, followeeId: b });
      } else { item.status = 'DECLINED'; item.respondedAt = stamp(); state.friendships = state.friendships.filter(f => f !== item); }
      return item;
    }
    if ((match = path.match(/^\/api\/users\/friends\/([^/]+)$/)) && method === 'DELETE') { state.friendships = state.friendships.filter(f => f !== friendship(actor, match[1])); return null; }
    if ((match = path.match(/^\/api\/users\/([^/]+)\/(friend-request|friendship-status|friend-ids|follow|follow-status|block)$/))) {
      const uid = match[1], action = match[2]; find('profiles', uid);
      if (action === 'friend-ids' && method === 'GET') return friends(uid);
      if (action === 'friendship-status' && method === 'GET') { const f = friendship(actor, uid); return { status: !f ? 'NONE' : f.status === 'ACCEPTED' ? 'FRIENDS' : f.requesterId === actor ? 'PENDING_SENT' : 'PENDING_RECEIVED', friendshipId: f?.id || null }; }
      if (action === 'friend-request' && method === 'POST') { valid(uid !== actor && !friendship(actor, uid), 'Friendship already exists', 409); valid(!isBlockedEitherWay(actor, uid), 'Cannot send a friend request; a block exists between these users', 409); const f = { id: id('friendship'), requesterId: actor, addresseeId: uid, status: 'PENDING', createdAt: stamp(), respondedAt: null }; state.friendships.push(f); return f; }
      if (action === 'follow-status' && method === 'GET') return { following: state.follows.some(f => f.followerId === actor && f.followeeId === uid), followerCount: state.follows.filter(f => f.followeeId === uid).length, followingCount: state.follows.filter(f => f.followerId === uid).length };
      if (action === 'follow' && ['POST', 'DELETE'].includes(method)) {
        // Mirrors FollowService.follow on a block is a ConflictException, not a Forbidden.
        valid(method !== 'POST' || !isBlockedEitherWay(actor, uid), 'Cannot follow; a block exists between these users', 409);
        state.follows = state.follows.filter(f => !(f.followerId === actor && f.followeeId === uid));
        if (method === 'POST') state.follows.push({ followerId: actor, followeeId: uid });
        return null;
      }
      if (action === 'block' && ['POST', 'DELETE'].includes(method)) {
        state.blocks = state.blocks.filter(b => !(b.userId === actor && b.targetId === uid));
        if (method === 'POST') {
          state.blocks.push({ userId: actor, targetId: uid });
          // Mirrors FriendshipService.block: the friendship row goes away, messages/comments/reactions do not.
          state.friendships = state.friendships.filter(f => f !== friendship(actor, uid));
        }
        return null;
      }
    }
    if ((match = path.match(/^\/api\/users\/([^/]+)$/)) && method === 'GET') return find('profiles', match[1]);
    if (path === '/api/feed/me' && method === 'GET') return page(state.posts.filter(p => !p.groupId && !p.pageId && visibleTo(p, actor)), query).content.map(withPostPermissions);
    if (path === '/api/feed/seen' && method === 'POST') return null;
    if (path === '/api/posts/batch' && method === 'GET') {
      const wanted = new Set((query.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean));
      return state.posts.filter(p => wanted.has(p.id) && (p.publishStatus || 'PUBLISHED') === 'PUBLISHED' && visibleTo(p, actor)).map(withPostPermissions);
    }
    if (path === '/api/posts/search' && method === 'GET') return page(state.posts.filter(p => p.privacy === 'PUBLIC' && p.content.toLowerCase().includes((query.get('q') || '').toLowerCase())).map(withPostPermissions), query);
    if ((match = path.match(/^\/api\/posts\/(author|page)\/([^/]+)$/)) && method === 'GET') return page(state.posts.filter(p => p[`${match[1]}Id`] === match[2] && visibleTo(p, actor)).map(withPostPermissions), query);
    if (path === '/api/posts' && method === 'POST' && isTypedPostPayload) return createTypedPost(body, actor, headers);
    if ((match = path.match(/^\/api\/reviews\/([^/]+)\/community-rating$/)) && method === 'PUT') {
      const key = requireIdempotencyKey(headers.idempotencyKey);
      valid(body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 1 && Number.isInteger(body.score) && body.score >= 1 && body.score <= 5, 'score must be integer 1..5', 422, 'INVALID_REVIEW_SCORE');
      const reviewId = decodeURIComponent(match[1]);
      const idemKey = `${actor}:rate-review:${reviewId}:${key}`;
      const fingerprint = JSON.stringify({ score: body.score });
      const previous = state.postIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fingerprint, 'Idempotency key reused', 409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.response;
      }
      const reviewTarget = findReviewTarget(reviewId);
      valid(reviewTarget && !isBlockedEitherWay(reviewTarget.authorId, actor), 'Review not found', 404, 'RESOURCE_NOT_FOUND');
      valid(reviewTarget.authorId !== actor, 'Cannot rate your own review', 403, 'SELF_RATING_NOT_ALLOWED');
      if (reviewTarget.visibility === 'FRIENDS' && !friends(actor).includes(reviewTarget.authorId)) {
        valid(false, 'Review not rateable', 422, 'REVIEW_NOT_RATEABLE');
      }
      if (isPlaceInteractionLocked(reviewTarget.placeId)) {
        const place = state.places.find(item => item.id === reviewTarget.placeId);
        valid(false, 'Place is closed', 409, 'PLACE_CLOSED', { businessStatus: place?.businessStatus || 'PERMANENTLY_CLOSED' });
      }
      const existing = state.reviewRatings.find(item => item.reviewId === reviewId && item.raterId === actor);
      if (!existing) {
        state.reviewRatings.push({ reviewId, raterId: actor, score: body.score });
        state.reviewRatingVersions[reviewId] = (state.reviewRatingVersions[reviewId] || 1) + 1;
        state.placeRatingVersions[reviewTarget.placeId] = (state.placeRatingVersions[reviewTarget.placeId] || 1) + 1;
      } else if (existing.score !== body.score) {
        existing.score = body.score;
        state.reviewRatingVersions[reviewId] = (state.reviewRatingVersions[reviewId] || 1) + 1;
        state.placeRatingVersions[reviewTarget.placeId] = (state.placeRatingVersions[reviewTarget.placeId] || 1) + 1;
      }
      const summary = reviewScoringSummary(reviewTarget, actor);
      state.postIdempotency[idemKey] = { fingerprint, response: summary };
      return summary;
    }
    if ((match = path.match(/^\/api\/shares\/([^/]+)$/)) && method === 'PATCH') {
      const key = requireIdempotencyKey(headers.idempotencyKey);
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Invalid payload', 422, 'INVALID_POST_PAYLOAD');
      const allowedKeys = new Set(['expectedVersion', 'content', 'mediaIds']);
      for (const k of Object.keys(body)) {
        valid(allowedKeys.has(k), `Field not allowed: ${k}`, 422, 'INVALID_POST_PAYLOAD');
      }
      valid(Number.isInteger(body.expectedVersion) && body.expectedVersion >= 1, 'expectedVersion required', 422, 'INVALID_POST_PAYLOAD');
      valid(body.content !== undefined || body.mediaIds !== undefined, 'At least one mutable field required', 422, 'INVALID_POST_PAYLOAD');
      if (body.content !== undefined) {
        valid(typeof body.content === 'string' && body.content.trim().length > 0, 'content must not be blank', 422, 'INVALID_POST_PAYLOAD');
      }
      if (body.mediaIds !== undefined) {
        valid(Array.isArray(body.mediaIds) && body.mediaIds.length <= 20 && uniqueNonBlankStrings(body.mediaIds), 'Invalid mediaIds', 422, 'INVALID_POST_PAYLOAD');
      }
      const postId = decodeURIComponent(match[1]);
      const stored = state.posts.find(item => item.id === postId);
      valid(stored, 'Post not found', 404, 'RESOURCE_NOT_FOUND');
      valid(stored.postType === 'SHARE', 'Not a SHARE post', 422, 'INVALID_POST_PAYLOAD');
      valid(stored.authorId === actor, 'Forbidden', 403, 'PERMISSION_DENIED');
      valid((stored.publishStatus || 'PUBLISHED') === 'PUBLISHED', 'Post not published', 409, 'INVALID_STATE');
      const place = state.places.find(item => item.id === stored.placeId);
      valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
      if ((place.recordStatus && place.recordStatus !== 'ACTIVE') || ['PERMANENTLY_CLOSED', 'RELOCATED'].includes(place.businessStatus)) {
        valid(false, 'Place is closed', 409, 'PLACE_CLOSED', { businessStatus: place.businessStatus || 'PERMANENTLY_CLOSED' });
      }
      const idemKey = `${actor}:patch-share:${stored.id}:${key}`;
      const fingerprint = JSON.stringify(body);
      const previous = state.postIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fingerprint, 'Idempotency key reused', 409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.response;
      }
      const currentVersion = stored.version || 1;
      const currentEditCount = stored.editCount || 0;
      valid(body.expectedVersion === currentVersion, 'Version conflict', 409, 'CONCURRENT_MODIFICATION', { currentVersion, editCount: currentEditCount });
      const nextContent = body.content !== undefined ? body.content.trim() : stored.content;
      const nextMediaUrls = body.mediaIds !== undefined
        ? body.mediaIds.map(mediaId => {
          const upload = state.uploads.find(item => item.id === mediaId);
          valid(upload && upload.ownerId === actor, 'Media not owned', 403, 'PERMISSION_DENIED');
          return upload.url;
        })
        : [...(stored.mediaUrls || [])];
      valid(Boolean(nextContent) || nextMediaUrls.length > 0, 'Content or media required', 422, 'INVALID_POST_PAYLOAD');
      const sameMedia = nextMediaUrls.length === (stored.mediaUrls || []).length && nextMediaUrls.every(u => (stored.mediaUrls || []).includes(u));
      const changed = nextContent !== (stored.content || '') || !sameMedia;
      if (changed) {
        valid(currentEditCount < 2, 'SHARE edit limit reached', 409, 'SHARE_EDIT_LIMIT_REACHED', { currentVersion, editCount: currentEditCount });
        stored.content = nextContent;
        stored.mediaUrls = nextMediaUrls;
        stored.editCount = currentEditCount + 1;
        stored.version = currentVersion + 1;
        stored.updatedAt = stamp();
        const pp = state.placePosts.find(item => item.postId === stored.id);
        if (pp) {
          pp.content = nextContent;
          pp.mediaUrls = [...nextMediaUrls];
          pp.editCount = stored.editCount;
          pp.version = stored.version;
        }
      }
      const response = {
        postId: stored.id,
        postType: 'SHARE',
        editCount: stored.editCount || 0,
        remainingEdits: Math.max(0, 2 - (stored.editCount || 0)),
        version: stored.version || 1,
        ...(stored.content ? { content: stored.content } : {}),
        mediaUrls: [...(stored.mediaUrls || [])],
      };
      state.postIdempotency[idemKey] = { fingerprint, response };
      return response;
    }
    if ((match = path.match(/^\/api\/reviews\/([^/]+)$/)) && method === 'PATCH') {
      const key = requireIdempotencyKey(headers.idempotencyKey);
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Invalid payload', 422, 'INVALID_POST_PAYLOAD');
      for (const immutable of ['postType', 'placeId', 'placeProposalId', 'visibility']) {
        valid(!(immutable in body), `Immutable field: ${immutable}`, 422, 'IMMUTABLE_FIELD');
      }
      const allowedKeys = new Set(['expectedVersion', 'content', 'authorScore', 'attributes']);
      for (const k of Object.keys(body)) {
        valid(allowedKeys.has(k), `Field not allowed: ${k}`, 422, 'INVALID_POST_PAYLOAD');
      }
      valid(Number.isInteger(body.expectedVersion) && body.expectedVersion >= 1, 'expectedVersion required', 422, 'INVALID_POST_PAYLOAD');
      valid(body.content !== undefined || body.authorScore !== undefined || body.attributes !== undefined, 'At least one mutable field required', 422, 'INVALID_POST_PAYLOAD');
      if (body.content !== undefined) {
        valid(typeof body.content === 'string' && body.content.trim().length > 0, 'content must not be blank', 422, 'INVALID_POST_PAYLOAD');
      }
      if (body.authorScore !== undefined) {
        valid(Number.isInteger(body.authorScore) && body.authorScore >= 1 && body.authorScore <= 5, 'Invalid authorScore', 422, 'INVALID_REVIEW_SCORE');
      }
      const postId = decodeURIComponent(match[1]);
      const stored = state.posts.find(item => item.id === postId);
      valid(stored, 'Review not found', 404, 'RESOURCE_NOT_FOUND');
      valid(stored.postType === 'REVIEW' && stored.review, 'Not a REVIEW post', 422, 'INVALID_POST_PAYLOAD');
      valid(stored.authorId === actor, 'Forbidden', 403, 'PERMISSION_DENIED');
      valid((stored.publishStatus || 'PUBLISHED') === 'PUBLISHED', 'Review not published', 409, 'INVALID_STATE');
      const place = state.places.find(item => item.id === stored.placeId);
      valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
      if ((place.recordStatus && place.recordStatus !== 'ACTIVE') || (place.businessStatus || 'ACTIVE') !== 'ACTIVE') {
        valid(false, 'Place is closed for REVIEW edits', 409, 'PLACE_CLOSED', { businessStatus: place.businessStatus || 'PERMANENTLY_CLOSED' });
      }
      if (body.attributes !== undefined) {
        valid(Array.isArray(body.attributes) && body.attributes.length <= 12 && uniqueNonBlankStrings(body.attributes.map(a => a && a.attributeId)), 'Invalid attributes', 422, 'INVALID_ATTRIBUTE');
        const allowedAttrs = new Set([place.primaryCategoryId, ...(place.secondaryCategoryIds || [])].flatMap(cid => ATTRIBUTE_IDS[cid] || []));
        for (const attr of body.attributes) {
          valid(attr && allowedAttrs.has(attr.attributeId) && Number.isInteger(attr.score) && attr.score >= 1 && attr.score <= 5, 'Invalid attribute', 422, 'INVALID_ATTRIBUTE');
        }
      }
      const idemKey = `${actor}:patch-review:${stored.id}:${key}`;
      const fingerprint = JSON.stringify(body);
      const previous = state.postIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fingerprint, 'Idempotency key reused', 409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.response;
      }
      const currentVersion = stored.version || 1;
      const currentEditCount = stored.editCount || 0;
      valid(body.expectedVersion === currentVersion, 'Version conflict', 409, 'CONCURRENT_MODIFICATION', { currentVersion, editCount: currentEditCount });
      const nextContent = body.content !== undefined ? body.content.trim() : stored.content;
      const nextScore = body.authorScore !== undefined ? body.authorScore : stored.review.authorScore;
      const nextAttrs = body.attributes !== undefined ? body.attributes.map(a => ({ attributeId: a.attributeId, score: a.score })) : (stored.review.attributes || []);
      const norm = arr => [...arr].sort((a, b) => a.attributeId.localeCompare(b.attributeId));
      const changed = nextContent !== (stored.content || '') || nextScore !== stored.review.authorScore || JSON.stringify(norm(nextAttrs)) !== JSON.stringify(norm(stored.review.attributes || []));
      if (changed) {
        valid(currentEditCount < 2, 'REVIEW edit limit reached', 409, 'REVIEW_EDIT_LIMIT_REACHED', { currentVersion, editCount: currentEditCount });
        stored.content = nextContent;
        stored.review = { authorScore: nextScore, ...(nextAttrs.length ? { attributes: nextAttrs } : {}) };
        stored.editCount = currentEditCount + 1;
        stored.version = currentVersion + 1;
        stored.updatedAt = stamp();
        state.reviewRatingVersions[stored.id] = (state.reviewRatingVersions[stored.id] || 1) + 1;
        state.placeRatingVersions[stored.placeId] = (state.placeRatingVersions[stored.placeId] || 1) + 1;
        const pp = state.placePosts.find(item => item.postId === stored.id);
        if (pp) {
          pp.content = nextContent;
          pp.review = { ...stored.review };
          pp.editCount = stored.editCount;
          pp.version = stored.version;
        }
      }
      const response = {
        reviewId: stored.id,
        postId: stored.id,
        editCount: stored.editCount || 0,
        remainingEdits: Math.max(0, 2 - (stored.editCount || 0)),
        version: stored.version || 1,
        ratingRecalculation: 'NOT_NEEDED',
      };
      state.postIdempotency[idemKey] = { fingerprint, response };
      return response;
    }
    if ((match = path.match(/^\/api\/posts\/([^/]+)\/visibility$/)) && method === 'PATCH') {
      const key = requireIdempotencyKey(headers.idempotencyKey);
      const stored = find('posts', match[1]);
      valid(stored.postType !== undefined, 'Not a place post', 422, 'INVALID_PLACE_REFERENCE');
      valid(stored.authorId === actor, 'Only the author may change visibility', 403, 'PERMISSION_DENIED');
      valid(!isPlaceInteractionLocked(stored.placeId), 'Place is closed', 409, 'PLACE_CLOSED');
      valid(Number.isInteger(body && body.expectedVersion) && body.expectedVersion >= 1, 'expectedVersion is required', 422, 'INVALID_POST_PAYLOAD');
      valid(body.visibility === 'PUBLIC', 'Only a one-way upgrade to PUBLIC is supported', 409, 'VISIBILITY_DOWNGRADE_NOT_ALLOWED');
      const idemKey = actor + ':visibility:' + stored.id + ':' + key;
      const fingerprint = JSON.stringify(body);
      const previous = state.postIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fingerprint, 'Idempotency key reused with a different body', 409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.response;
      }
      valid(body.expectedVersion === (stored.version || 1), 'Post version changed', 409, 'CONCURRENT_MODIFICATION');
      valid(stored.privacy !== 'PUBLIC', 'Post is already public', 409, 'NO_CHANGE');
      stored.privacy = 'PUBLIC';
      stored.version = (stored.version || 1) + 1;
      const placePost = state.placePosts.find(item => item.postId === stored.id);
      if (placePost) placePost.visibility = 'PUBLIC';
      const response = postFullView(stored, actor);
      state.postIdempotency[idemKey] = { fingerprint, response };
      return response;
    }
    if ((path === '/api/posts' || /^\/api\/posts\/[^/]+\/share$/.test(path)) && method === 'POST') {
      const sharedPostId = path.match(/^\/api\/posts\/([^/]+)\/share$/)?.[1];
      valid(body.content?.trim() || body.mediaUrls?.length || sharedPostId, 'A post requires at least content or media');
      valid(!body.privacy || ['PUBLIC', 'FRIENDS', 'PRIVATE', 'CUSTOM'].includes(body.privacy), 'Invalid privacy');
      valid(body.privacy !== 'CUSTOM' || body.customAudienceUserIds?.length, 'CUSTOM requires audience');
      valid(body.groupId == null, 'Group posts are no longer supported');
      if (body.pageId !== undefined && body.pageId !== null) {
        valid(typeof body.pageId === 'string' && body.pageId.trim().length > 0, 'pageId must not be blank', 400);
        const pageRow = state.fanpages.find(item => item.id === body.pageId);
        valid(pageRow, 'Fanpage not found', 404);
        const canManage = state.pageAdmins.some(item => item.pageId === body.pageId && item.userId === actor);
        valid(canManage, 'Only page managers may post on this fanpage', 403);
      }
      const post = { id: id('post'), authorId: actor, content: body.content || '', mediaUrls: body.mediaUrls || [], privacy: body.privacy || 'PUBLIC', customAudienceUserIds: body.customAudienceUserIds || [], taggedUserIds: body.taggedUserIds || [], groupId: null, pageId: body.pageId || null, sharedPostId: sharedPostId || null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0, createdAt: stamp(), updatedAt: stamp() };
      if (sharedPostId) find('posts', sharedPostId).shareCount++;
      state.posts.unshift(post); return post;
    }
    if ((match = path.match(/^\/api\/posts\/([^/]+)(\/pin)?$/))) {
      const pendingPost = !match[2] && method === 'GET' ? state.pendingPlacePosts.find(item => item.postId === match[1]) : null;
      if (pendingPost) {
        valid(pendingPost.authorId === actor, 'Post not found', 404, 'RESOURCE_NOT_FOUND');
        return {
          postId: pendingPost.postId,
          postType: pendingPost.postType,
          visibility: pendingPost.visibility,
          placeProposalId: pendingPost.placeProposalId,
          publishStatus: pendingPost.publishStatus,
          editCount: 0,
          version: 1,
          accessMode: 'OWNER_STATE',
        };
      }
      const post = find('posts', match[1]);
      if (method === 'GET' && !match[2]) {
        const actingFanpage = fpCtx ? assertActingFanpageAuthorized(fpCtx, actor) : null;
        if (actingFanpage) {
          const fanpageCanRead =
            post.privacy === 'PUBLIC' ||
            (post.postType === 'REVIEW' && actingFanpage.verified && actingFanpage.officialPlaceId === post.placeId);
          valid(fanpageCanRead && !isBlockedEitherWay(post.authorId, actor), 'Post not found', 404, 'RESOURCE_NOT_FOUND');
          return post.postType !== undefined ? postFullView(post, actor, actingFanpage) : withPostPermissions(post);
        }
        // Mirrors PlaceLinkedPostService.read: typed posts and blocked authors return 404 when unauthorized.
        // Legacy non-typed PRIVATE posts keep their metadata bypass for test_connected_private_media.py.
        if (post.postType !== undefined || isBlockedEitherWay(post.authorId, actor)) {
          valid(canViewPost(post, actor), 'Post not found', 404, 'RESOURCE_NOT_FOUND');
        }
        return post.postType !== undefined ? postFullView(post, actor) : withPostPermissions(post);
      }
      valid(post.authorId === actor, 'Only author may change post', 403);
      if (match[2] && ['PUT', 'DELETE'].includes(method)) { post.pinned = method === 'PUT'; return post; }
      if (method === 'PUT') { for (const field of ['content', 'mediaUrls', 'privacy', 'customAudienceUserIds', 'taggedUserIds']) if (body[field] != null) post[field] = body[field]; post.updatedAt = stamp(); return post; }
      if (method === 'DELETE') {
        state.posts = state.posts.filter(p => p !== post);
        state.placePosts = state.placePosts.filter(item => item.postId !== post.id);
        return null;
      }
    }
    // Mirrors comment-service: the public payload never carries the target owner or the soft-delete flag.
    const publicComment = ({ targetOwnerId, deleted, ...comment }) => comment;
    if (path === '/api/comments' && method === 'GET') return page(state.comments.filter(c => !c.deleted && !c.parentCommentId && c.targetType === query.get('targetType') && c.targetId === query.get('targetId')).map(publicComment), query);
    if (path === '/api/comments' && method === 'POST') {
      valid(body.content?.trim(), 'content must not be blank'); valid(body.targetType !== 'COMMENT', 'Comments cannot be content targets');
      const parent = target(body.targetType, body.targetId);
      valid(!(body.targetType === 'POST' && isPlaceInteractionLocked(parent.placeId)), 'Không thể bình luận: địa điểm đã đóng cửa', 409, 'PLACE_CLOSED');
      valid(!isBlockedEitherWay(actor, parent.authorId), 'Không thể bình luận: đang có chặn giữa hai bên', 403);
      if (body.parentCommentId) {
        const c = find('comments', body.parentCommentId); valid(!c.deleted, 'Comment not found', 404); valid(c.targetId === body.targetId && c.targetType === body.targetType, 'Reply parent mismatch');
        // CommentService.createComment rejects a blocked reply with the parent's author.
        valid(!isBlockedEitherWay(actor, c.authorId), 'You cannot reply to this comment because a block exists with its author', 403);
      }
      const comment = { id: id('comment'), ...body, targetOwnerId: parent.authorId, parentCommentId: body.parentCommentId || null, authorId: actor, createdAt: stamp(), updatedAt: stamp(), deleted: false };
      state.comments.unshift(comment); if (body.targetType === 'POST') parent.commentCount++; return publicComment(comment);
    }
    if ((match = path.match(/^\/api\/comments\/([^/]+)\/replies$/)) && method === 'GET') { valid(!find('comments', match[1]).deleted, 'Comment not found', 404); return page(state.comments.filter(c => !c.deleted && c.parentCommentId === match[1]).reverse().map(publicComment), query); }
    if ((match = path.match(/^\/api\/comments\/([^/]+)$/))) {
      const comment = find('comments', match[1]); valid(!comment.deleted, 'Comment not found', 404); valid(comment.authorId === actor, 'Only author may change comment', 403);
      if (method === 'PUT') {
        if (comment.targetType === 'POST') {
          const parentPost = state.posts.find(p => p.id === comment.targetId);
          valid(!(parentPost && isPlaceInteractionLocked(parentPost.placeId)), 'Không thể sửa bình luận: địa điểm đã đóng cửa', 409, 'PLACE_CLOSED');
        }
        comment.content = body.content; comment.updatedAt = stamp(); return publicComment(comment);
      }
      if (method === 'DELETE') { comment.deleted = true; comment.updatedAt = stamp(); return null; }
    }
    if (path === '/api/reactions/summary' && method === 'GET') { const result = {}; for (const r of state.reactions.filter(r => r.targetType === query.get('targetType') && r.targetId === query.get('targetId'))) result[r.type] = (result[r.type] || 0) + 1; return { counts: result, total: Object.values(result).reduce((a, b) => a + b, 0) }; }
    if (['/api/reactions', '/api/reactions/me'].includes(path)) {
      const existing = state.reactions.find(pair);
      if (path.endsWith('/me') && method === 'GET') return existing || null;
      if (method === 'DELETE') { state.reactions = state.reactions.filter(r => !pair(r)); counts(query.get('targetType'), query.get('targetId')); return null; }
      if (method === 'PUT') {
        const content = target(body.targetType, body.targetId);
        valid(['LIKE', 'LOVE', 'HAHA', 'WOW', 'SAD', 'ANGRY'].includes(body.type), 'Invalid reaction');
        valid(!(body.targetType === 'POST' && isPlaceInteractionLocked(content.placeId)), 'Không thể bày tỏ cảm xúc: địa điểm đã đóng cửa', 409, 'PLACE_CLOSED');
        valid(!isBlockedEitherWay(actor, content.authorId), 'Không thể bày tỏ cảm xúc: đang có chặn giữa hai bên', 403);
        if (existing) { existing.type = body.type; return existing; }
        const row = { id: id('reaction'), ...body, targetOwnerId: content.authorId, userId: actor, createdAt: stamp() };
        state.reactions.unshift(row); counts(body.targetType, body.targetId); return row;
      }
    }
    if (['/api/saved', '/api/saved/me', '/api/saved/mine'].includes(path)) {
      const validSavedTypes = ['POST', 'COMMENT', 'REEL', 'STORY'];
      const resolveSavedAccess = (tType, tId) => {
        if (tType === 'REEL' || tType === 'STORY') return { exists: false, accessible: false, denialCode: null, ownerId: null };
        if (tType === 'POST') {
          const post = state.posts.find(p => p.id === tId && (p.publishStatus || 'PUBLISHED') === 'PUBLISHED');
          if (!post) return { exists: false, accessible: false, denialCode: null, ownerId: null };
          const blocked = isBlockedEitherWay(actor, post.authorId);
          if (post.postType !== undefined) {
            if (blocked || !visibleTo(post, actor)) return { exists: false, accessible: false, denialCode: null, ownerId: null };
          } else {
            const readableIgnoringBlock = post.authorId === actor || post.privacy === 'PUBLIC' || (post.privacy === 'FRIENDS' && friends(actor).includes(post.authorId)) || (post.privacy === 'CUSTOM' && post.customAudienceUserIds.includes(actor));
            if (!readableIgnoringBlock) return { exists: false, accessible: false, denialCode: null, ownerId: null };
            if (blocked) return { exists: true, accessible: false, denialCode: null, ownerId: post.authorId };
          }
          if (post.placeId && isPlaceInteractionLocked(post.placeId)) {
            return { exists: true, accessible: false, denialCode: 'PLACE_CLOSED', ownerId: post.authorId };
          }
          return { exists: true, accessible: true, denialCode: null, ownerId: post.authorId };
        }
        if (tType === 'COMMENT') {
          const comment = state.comments.find(c => c.id === tId && !c.deleted);
          if (!comment) return { exists: false, accessible: false, denialCode: null, ownerId: null };
          if (comment.targetType === 'POST') {
            const parentAccess = resolveSavedAccess('POST', comment.targetId);
            if (!parentAccess.exists) return { exists: false, accessible: false, denialCode: null, ownerId: null };
            if (!parentAccess.accessible && parentAccess.denialCode !== 'PLACE_CLOSED') return { exists: true, accessible: false, denialCode: null, ownerId: comment.authorId };
            if (isBlockedEitherWay(actor, comment.authorId)) return { exists: true, accessible: false, denialCode: null, ownerId: comment.authorId };
            if (parentAccess.denialCode === 'PLACE_CLOSED') return { exists: true, accessible: false, denialCode: 'PLACE_CLOSED', ownerId: comment.authorId };
          }
          if (isBlockedEitherWay(actor, comment.authorId)) return { exists: true, accessible: false, denialCode: null, ownerId: comment.authorId };
          return { exists: true, accessible: true, denialCode: null, ownerId: comment.authorId };
        }
        return { exists: false, accessible: false, denialCode: null, ownerId: null };
      };
      const requireSavedParams = (tType, tId) => {
        valid(validSavedTypes.includes(tType) && typeof tId === 'string' && tId.trim().length > 0, 'targetType and targetId are required', 400);
        return [tType, tId];
      };
      if (path === '/api/saved/mine' && method === 'GET') {
        const visibleRows = state.saved.filter(r => {
          if (r.userId !== actor || !validSavedTypes.includes(r.targetType) || typeof r.targetId !== 'string' || !r.targetId.trim()) return false;
          const access = resolveSavedAccess(r.targetType, r.targetId);
          return access.exists && (access.accessible || access.denialCode === 'PLACE_CLOSED');
        });
        return page(visibleRows, query);
      }
      if (path === '/api/saved/me' && method === 'GET') {
        const [tType, tId] = requireSavedParams(query.get('targetType'), query.get('targetId'));
        const access = resolveSavedAccess(tType, tId);
        valid(access.exists && (access.accessible || access.denialCode === 'PLACE_CLOSED'), 'Reaction target not found', 404);
        return state.saved.find(r => r.userId === actor && r.targetType === tType && r.targetId === tId) || null;
      }
      if (path === '/api/saved' && method === 'DELETE') {
        const [tType, tId] = requireSavedParams(query.get('targetType'), query.get('targetId'));
        state.saved = state.saved.filter(r => !(r.userId === actor && r.targetType === tType && r.targetId === tId));
        return null;
      }
      if (path === '/api/saved' && method === 'PUT') {
        valid(body && typeof body === 'object' && !Array.isArray(body), 'targetType and targetId are required', 400);
        const [tType, tId] = requireSavedParams(body.targetType, body.targetId);
        const access = resolveSavedAccess(tType, tId);
        valid(access.exists, 'Reaction target not found', 404);
        if (!access.accessible) {
          if (access.denialCode === 'PLACE_CLOSED') {
            valid(false, 'Place is closed and no longer accepts new interactions', 409, 'PLACE_CLOSED');
          }
          valid(false, 'You do not have permission to interact with this content', 403);
        }
        const existing = state.saved.find(r => r.userId === actor && r.targetType === tType && r.targetId === tId);
        if (existing) {
          existing.targetOwnerId = access.ownerId;
          return existing;
        }
        const row = { id: id('saved'), targetType: tType, targetId: tId, targetOwnerId: access.ownerId, userId: actor, createdAt: stamp() };
        state.saved.unshift(row);
        return row;
      }
    }
    if (path === '/api/moderation/reports/mine' && method === 'GET') return page(state.reports.filter(r => r.reporterId === actor), query);
    if (path === '/api/moderation/reports' && method === 'POST') {
      const validReasons = ['SPAM', 'HARASSMENT', 'HATE_SPEECH', 'NUDITY', 'VIOLENCE', 'MISINFORMATION', 'OTHER'];
      const validTargets = ['POST', 'COMMENT', 'REEL', 'STORY', 'USER', 'GROUP', 'FANPAGE', 'FANPAGE_PROMOTION'];
      valid(validReasons.includes(body?.reason), 'Invalid report reason');
      valid(validTargets.includes(body?.targetType), 'Invalid report targetType');
      valid(!['REEL', 'STORY', 'GROUP'].includes(body.targetType), `Reports on ${body.targetType} are no longer accepted`);
      valid(typeof body?.targetId === 'string' && body.targetId.trim().length > 0, 'targetId is required');
      const r = {
        id: id('report'),
        reporterId: actor,
        targetType: body.targetType,
        targetId: body.targetId.trim(),
        reason: body.reason,
        description: body.description ?? null,
        status: 'PENDING',
        reviewedBy: null,
        reviewedAt: null,
        resolutionNote: null,
        createdAt: stamp(),
      };
      state.reports.unshift(r);
      return r;
    }
    if (path === '/api/moderation/reports' && method === 'GET') {
      valid(isAdmin(actor), 'Admin access required', 403, 'PERMISSION_DENIED');
      const statusFilter = query.get('status');
      const targetTypeFilter = query.get('targetType');
      if (statusFilter) valid(['PENDING', 'DISMISSED', 'ACTION_TAKEN'].includes(statusFilter), 'Invalid status filter');
      if (targetTypeFilter) valid(['POST', 'COMMENT', 'REEL', 'STORY', 'USER', 'GROUP', 'FANPAGE', 'FANPAGE_PROMOTION'].includes(targetTypeFilter), 'Invalid targetType filter');
      const filtered = state.reports
        .filter(r => (!statusFilter || r.status === statusFilter) && (!targetTypeFilter || r.targetType === targetTypeFilter))
        .toSorted((a, b) => compareStrings(String(b.createdAt || ''), String(a.createdAt || '')));
      return page(filtered, query);
    }
    if ((match = path.match(/^\/api\/moderation\/reports\/([^/]+)\/resolve$/)) && method === 'PUT') {
      const reportId = decodeURIComponent(match[1]);
      valid(body && (body.action === 'DISMISS' || body.action === 'REMOVE_CONTENT'), 'Invalid moderation action');
      const auditAction = body.action === 'REMOVE_CONTENT' ? 'REPORT_REMOVE_CONTENT' : 'REPORT_DISMISS';
      const note = typeof body.note === 'string' ? body.note : null;
      if (!isAdmin(actor)) {
        recordAudit(actor, auditAction, 'REPORT', reportId, 'DENIED', null, 'PERMISSION_DENIED');
        valid(false, 'Admin access required', 403, 'PERMISSION_DENIED');
      }
      const report = state.reports.find(r => r.id === reportId);
      if (!report) {
        recordAudit(actor, auditAction, 'REPORT', reportId, 'FAILED', note, 'REPORT_NOT_FOUND');
        valid(false, `Report not found: ${reportId}`, 404);
      }
      if (report.status !== 'PENDING') {
        recordAudit(actor, auditAction, 'REPORT', reportId, 'FAILED', note, 'REPORT_ALREADY_RESOLVED');
        valid(false, 'Report has already been resolved', 409, 'REPORT_ALREADY_RESOLVED');
      }
      if (body.action === 'REMOVE_CONTENT' && ['REEL', 'STORY', 'GROUP'].includes(report.targetType)) {
        recordAudit(actor, auditAction, 'REPORT', reportId, 'FAILED', note, 'RETIRED_TARGET_TYPE');
        valid(false, `Cannot remove ${report.targetType} content: this feature was removed; dismiss the report instead`, 400);
      }
      const reviewedAt = stamp();
      report.status = body.action === 'REMOVE_CONTENT' ? 'ACTION_TAKEN' : 'DISMISSED';
      report.reviewedBy = actor;
      report.reviewedAt = reviewedAt;
      report.resolutionNote = note;
      if (body.action === 'REMOVE_CONTENT' && report.targetType === 'FANPAGE_PROMOTION') {
        const promo = state.fanpagePromotions.find(item => item.id === report.targetId);
        if (promo && promo.status !== 'REMOVED') {
          promo.status = 'REMOVED';
          promo.moderationReason = note;
          promo.moderatedAt = reviewedAt;
          promo.updatedAt = reviewedAt;
        }
      }
      recordAudit(actor, auditAction, 'REPORT', reportId, 'SUCCESS', note, `${report.targetType}:${report.targetId}`);
      return report;
    }
    if ((match = path.match(/^\/api\/moderation\/reports\/([^/]+)$/)) && method === 'GET') {
      valid(isAdmin(actor), 'Admin access required', 403, 'PERMISSION_DENIED');
      return find('reports', decodeURIComponent(match[1]));
    }
    if (path === '/api/moderation/audit-logs' && method === 'GET') {
      valid(isAdmin(actor), 'Admin access required', 403, 'PERMISSION_DENIED');
      const actorId = (query.get('actorId') || '').trim() || null;
      const targetType = (query.get('targetType') || '').trim() || null;
      const targetId = (query.get('targetId') || '').trim() || null;
      const action = (query.get('action') || '').trim() || null;
      const filtered = state.auditLogs
        .filter(item =>
          (!actorId || item.actorId === actorId)
          && (!targetType || item.targetType === targetType)
          && (!targetId || item.targetId === targetId)
          && (!action || item.action === action))
        .toSorted((a, b) => compareStrings(String(b.occurredAt || ''), String(a.occurredAt || '')));
      const p = Math.max(0, Number(query.get('page') || 0));
      const size = Math.max(1, Math.min(Number(query.get('size') || 20), 100));
      return {
        content: filtered.slice(p * size, (p + 1) * size),
        page: p,
        size,
        totalElements: filtered.length,
        totalPages: Math.ceil(filtered.length / size),
        last: (p + 1) * size >= filtered.length,
      };
    }
    if (path === '/api/chat/conversations' && method === 'GET') {
      const headerFp = typeof headers.fanpageId === 'string' ? headers.fanpageId.trim() : '';
      const queryFp = (query.get('fanpageId') || '').trim();
      if (headerFp && queryFp && headerFp !== queryFp) {
        valid(false, 'X-Fanpage-Id does not match fanpageId query parameter', 400, 'INVALID_REQUEST');
      }
      const targetFp = queryFp || headerFp;
      if (targetFp) {
        const fp = state.fanpages.find(p => p.id === targetFp);
        valid(fp && isOfficialFanpage(fp) && isFanpageManager(targetFp, actor), 'Fanpage inbox not accessible', 403, 'FANPAGE_CHAT_NOT_ALLOWED');
        return sortConversationsNewest(state.conversations.filter(c => c.fanpageId === targetFp));
      }
      return sortConversationsNewest(state.conversations.filter(c => c.participantIds.includes(actor)));
    }
    if (path === '/api/chat/conversations' && method === 'POST') {
      const participants = [...new Set([...(body.participantIds || []), actor])];
      const existing = participants.length === 2 && state.conversations.find(c => c.type === 'PRIVATE' && !c.fanpageId && c.participantIds.length === 2 && participants.every(p => c.participantIds.includes(p)));
      if (existing) return existing;
      if (participants.length === 2) {
        const other = participants.find(pid => pid !== actor);
        valid(!isBlockedEitherWay(actor, other), 'Không thể tạo cuộc trò chuyện: đang có chặn giữa hai bên', 403, 'BLOCKED');
        valid(friends(actor).includes(other) || hasAcceptedPersonalRequest(actor, other), 'Cần gửi yêu cầu tin nhắn trước khi trò chuyện với người lạ', 403, 'CHAT_REQUEST_REQUIRED');
      }
      const c = { id: id('conversation'), type: participants.length === 2 ? 'PRIVATE' : 'GROUP', fanpageId: null, participantIds: participants, lastMessagePreview: null, lastMessageAt: null, createdAt: stamp() };
      state.conversations.unshift(c);
      return c;
    }
    if ((match = path.match(/^\/api\/chat\/conversations\/([^/]+)\/(messages|read)$/))) {
      const conversationId = decodeURIComponent(match[1]);
      const c = find('conversations', conversationId);
      const isParticipant = c.participantIds.includes(actor);
      const isMgr = Boolean(c.fanpageId && isFanpageManager(c.fanpageId, actor));
      valid(isParticipant || isMgr, 'Not a participant of this conversation', 403);
      if (match[2] === 'messages' && method === 'GET') return page(state.messages.filter(m => m.conversationId === c.id).toSorted((a, b) => b.sentAt.localeCompare(a.sentAt)), query);
      if (match[2] === 'read' && method === 'POST') {
        const readerId = isMgr ? c.fanpageId : actor;
        for (const m of state.messages.filter(m => m.conversationId === c.id)) if (!m.readBy.includes(readerId)) m.readBy.push(readerId);
        return null;
      }
    }
    if ((match = path.match(/^\/api\/chat\/messages\/([^/]+)$/)) && method === 'DELETE') {
      const m = find('messages', decodeURIComponent(match[1]));
      valid(m.senderId === actor, 'Only sender can delete', 403);
      m.deleted = true; m.content = null; m.mediaUrl = null;
      return m;
    }
    if (path === '/api/chat/requests' && method === 'POST') {
      const recipientId = typeof body?.recipientId === 'string' ? body.recipientId.trim() : '';
      valid(recipientId.length > 0 && recipientId.length <= 128, 'recipientId is required (max 128 chars)', 400, 'INVALID_REQUEST');
      valid(recipientId !== actor, 'Cannot send chat request to yourself', 400, 'INVALID_REQUEST');
      find('profiles', recipientId);
      let note = null;
      if (body.note !== undefined && body.note !== null) {
        valid(typeof body.note === 'string', 'Invalid note', 400, 'INVALID_REQUEST');
        const trimmed = body.note.trim();
        valid(trimmed.length <= 500, 'Note must be <= 500 characters', 400, 'INVALID_REQUEST');
        note = trimmed || null;
      }
      const fanpageId = typeof body.fanpageId === 'string' && body.fanpageId.trim() ? body.fanpageId.trim() : null;
      if (fanpageId) {
        const fp = state.fanpages.find(p => p.id === fanpageId);
        valid(fp && isOfficialFanpage(fp) && isFanpageManager(fanpageId, actor), 'Fanpage cannot send official chat request', 403, 'FANPAGE_CHAT_NOT_ALLOWED');
        valid(!isBlockedEitherWay(fp.ownerId, recipientId) && !isBlockedEitherWay(actor, recipientId), 'Không thể gửi yêu cầu: đang có chặn giữa hai bên', 403, 'BLOCKED');
        const dmId = `dm-page:${fanpageId}:${recipientId}`;
        valid(!state.conversations.some(c => c.id === dmId), 'Chat conversation is already open', 409, 'CHAT_ALREADY_OPEN');
        const existing = state.chatRequests.find(r => r.fanpageId === fanpageId && r.recipientId === recipientId && r.status === 'PENDING');
        if (existing) return redactChatRequest(existing, actor);
        const record = { id: id('creq'), senderId: actor, fanpageId, recipientId, note, status: 'PENDING', conversationId: null, createdAt: stamp(), respondedAt: null };
        state.chatRequests.unshift(record);
        pushWsQueue(recipientId, '/user/queue/chat-requests', redactChatRequest(record, recipientId));
        state.notifications.unshift({ id: id('notification'), recipientId, actorId: null, type: 'CHAT_REQUEST', targetType: 'FANPAGE', targetId: record.id, message: `${fp.name} muốn nhắn tin với bạn`, read: false, createdAt: stamp() });
        const view = redactChatRequest(record, actor);
        createdResponses.add(view);
        return view;
      }
      valid(!isBlockedEitherWay(actor, recipientId), 'Không thể gửi yêu cầu: đang có chặn giữa hai bên', 403, 'BLOCKED');
      valid(!friends(actor).includes(recipientId), 'Already friends', 409, 'ALREADY_FRIENDS');
      const existingConv = state.conversations.find(c => c.type === 'PRIVATE' && !c.fanpageId && c.participantIds.includes(actor) && c.participantIds.includes(recipientId));
      valid(!existingConv, 'Chat conversation is already open', 409, 'CHAT_ALREADY_OPEN');
      const reversePending = state.chatRequests.find(r => r.fanpageId === null && r.senderId === recipientId && r.recipientId === actor && r.status === 'PENDING');
      valid(!reversePending, 'Reverse chat request is already pending', 409, 'REVERSE_REQUEST_PENDING');
      const existingPending = state.chatRequests.find(r => r.fanpageId === null && r.senderId === actor && r.recipientId === recipientId && r.status === 'PENDING');
      if (existingPending) return redactChatRequest(existingPending, actor);
      const record = { id: id('creq'), senderId: actor, fanpageId: null, recipientId, note, status: 'PENDING', conversationId: null, createdAt: stamp(), respondedAt: null };
      state.chatRequests.unshift(record);
      pushWsQueue(recipientId, '/user/queue/chat-requests', redactChatRequest(record, recipientId));
      state.notifications.unshift({ id: id('notification'), recipientId, actorId: actor, type: 'CHAT_REQUEST', targetType: 'USER', targetId: record.id, message: 'đã gửi cho bạn yêu cầu tin nhắn', read: false, createdAt: stamp() });
      const view = redactChatRequest(record, actor);
      createdResponses.add(view);
      return view;
    }
    if ((path === '/api/chat/requests' || path === '/api/chat/requests/incoming' || path === '/api/chat/requests/outgoing') && method === 'GET') {
      const box = path.endsWith('/incoming') ? 'incoming' : path.endsWith('/outgoing') ? 'outgoing' : (query.get('box') || 'incoming').trim().toLowerCase();
      valid(box === 'incoming' || box === 'outgoing', 'box must be incoming or outgoing', 400, 'INVALID_REQUEST');
      const fpQuery = (query.get('fanpageId') || '').trim();
      if (box === 'incoming') {
        valid(!fpQuery, 'fanpageId is not allowed when listing incoming chat requests', 400, 'INVALID_REQUEST');
        return state.chatRequests.filter(r => r.status === 'PENDING' && r.recipientId === actor).map(r => redactChatRequest(r, actor));
      }
      if (fpQuery) {
        const fp = state.fanpages.find(p => p.id === fpQuery);
        valid(fp && isOfficialFanpage(fp) && isFanpageManager(fpQuery, actor), 'Fanpage outgoing requests forbidden', 403, 'FANPAGE_CHAT_NOT_ALLOWED');
        return state.chatRequests.filter(r => r.status === 'PENDING' && r.fanpageId === fpQuery).map(r => redactChatRequest(r, actor));
      }
      return state.chatRequests
        .filter(r => {
          if (r.status !== 'PENDING' || r.senderId !== actor) return false;
          if (r.fanpageId === null) return true;
          const fp = state.fanpages.find(p => p.id === r.fanpageId);
          return Boolean(fp && isOfficialFanpage(fp) && isFanpageManager(r.fanpageId, actor));
        })
        .map(r => redactChatRequest(r, actor));
    }
    if ((match = path.match(/^\/api\/chat\/requests\/([^/]+)\/accept$/)) && method === 'POST') {
      const reqId = decodeURIComponent(match[1]);
      const req = state.chatRequests.find(r => r.id === reqId && r.recipientId === actor);
      valid(req, 'Chat request not found', 404);
      valid(req.status !== 'REJECTED', 'Chat request was already rejected', 409, 'CHAT_REQUEST_REJECTED');
      if (req.status === 'ACCEPTED') return redactChatRequest(req, actor);
      const now = stamp();
      if (req.fanpageId) {
        const fp = state.fanpages.find(p => p.id === req.fanpageId);
        valid(fp && isOfficialFanpage(fp), 'Fanpage is no longer official', 403, 'FANPAGE_CHAT_NOT_ALLOWED');
        valid(!isBlockedEitherWay(fp.ownerId, actor), 'Không thể chấp nhận: đang có chặn giữa hai bên', 403, 'BLOCKED');
        const convId = `dm-page:${req.fanpageId}:${actor}`;
        let conv = state.conversations.find(c => c.id === convId);
        if (!conv) {
          conv = { id: convId, type: 'PRIVATE', fanpageId: req.fanpageId, participantIds: [actor], lastMessagePreview: null, lastMessageAt: now, createdAt: now };
          state.conversations.unshift(conv);
        }
        req.status = 'ACCEPTED'; req.conversationId = convId; req.respondedAt = now;
        for (const mgrId of fanpageManagers(req.fanpageId)) {
          pushWsQueue(mgrId, '/user/queue/chat-requests', redactChatRequest(req, mgrId));
        }
        state.notifications.unshift({ id: id('notification'), recipientId: req.senderId, actorId: actor, type: 'CHAT_REQUEST_ACCEPTED', targetType: 'FANPAGE', targetId: convId, message: 'đã chấp nhận yêu cầu tin nhắn từ Fanpage', read: false, createdAt: now });
        return redactChatRequest(req, actor);
      }
      valid(!isBlockedEitherWay(req.senderId, actor), 'Không thể chấp nhận: đang có chặn giữa hai bên', 403, 'BLOCKED');
      let conv = state.conversations.find(c => c.type === 'PRIVATE' && !c.fanpageId && c.participantIds.includes(req.senderId) && c.participantIds.includes(actor));
      if (!conv) {
        const pair = [req.senderId, actor].toSorted();
        conv = { id: `dm:${pair[0]}:${pair[1]}`, type: 'PRIVATE', fanpageId: null, participantIds: [req.senderId, actor], lastMessagePreview: null, lastMessageAt: now, createdAt: now };
        state.conversations.unshift(conv);
      }
      req.status = 'ACCEPTED'; req.conversationId = conv.id; req.respondedAt = now;
      for (const rev of state.chatRequests.filter(r => r.fanpageId === null && r.status === 'PENDING' && r.senderId === actor && r.recipientId === req.senderId)) {
        rev.status = 'ACCEPTED'; rev.conversationId = conv.id; rev.respondedAt = now;
      }
      pushWsQueue(req.senderId, '/user/queue/chat-requests', redactChatRequest(req, req.senderId));
      state.notifications.unshift({ id: id('notification'), recipientId: req.senderId, actorId: actor, type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CHAT', targetId: conv.id, message: 'đã chấp nhận yêu cầu tin nhắn', read: false, createdAt: now });
      return redactChatRequest(req, actor);
    }
    if ((match = path.match(/^\/api\/chat\/requests\/([^/]+)\/reject$/)) && method === 'POST') {
      const reqId = decodeURIComponent(match[1]);
      const req = state.chatRequests.find(r => r.id === reqId && r.recipientId === actor);
      valid(req, 'Chat request not found', 404);
      valid(req.status !== 'ACCEPTED', 'Chat request was already accepted', 409, 'CHAT_REQUEST_ACCEPTED');
      if (req.status === 'REJECTED') return redactChatRequest(req, actor);
      req.status = 'REJECTED'; req.respondedAt = stamp();
      return redactChatRequest(req, actor);
    }
    if ((match = path.match(/^\/api\/chat\/requests\/([^/]+)$/)) && method === 'GET') {
      const reqId = decodeURIComponent(match[1]);
      const req = state.chatRequests.find(r => r.id === reqId);
      const canView = req && (req.recipientId === actor || (req.fanpageId === null && req.senderId === actor) || (req.fanpageId !== null && isFanpageManager(req.fanpageId, actor)));
      valid(canView, 'Chat request not found', 404);
      return redactChatRequest(req, actor);
    }
    if (path === '/api/chat/presence/batch' && method === 'POST') return Object.fromEntries((body.userIds || []).map(uid => [uid, [...sockets].some(s => s.actor === uid)]));
    if ((match = path.match(/^\/api\/chat\/presence\/([^/]+)$/)) && method === 'GET') return { online: [...sockets].some(s => s.actor === match[1]) };
    if (path === '/api/notifications/me' && method === 'GET') return page(state.notifications.filter(n => n.recipientId === actor), query);
    if (path === '/api/notifications/unread-count' && method === 'GET') return { count: state.notifications.filter(n => n.recipientId === actor && !n.read).length };
    if (path === '/api/notifications/read-all' && method === 'PUT') { for (const n of state.notifications.filter(n => n.recipientId === actor)) n.read = true; return null; }
    if ((match = path.match(/^\/api\/notifications\/([^/]+)(\/read)?$/))) {
      const n = find('notifications', match[1]); valid(n.recipientId === actor, 'Notification owner required', 403);
      if (match[2] && method === 'PUT') { n.read = true; return n; }
      if (!match[2] && method === 'DELETE') { state.notifications = state.notifications.filter(item => item !== n); return null; }
    }
    if (path === '/api/place-proposals' && method === 'GET') {
      valid(isAdmin(actor), 'Chỉ Admin được xem hàng chờ', 403, 'FORBIDDEN');
      const rawPage = query.has('page') ? query.get('page') : '0';
      const rawSize = query.has('size') ? query.get('size') : '20';
      valid(/^-?\d+$/.test(rawPage) && /^-?\d+$/.test(rawSize), 'Phân trang không hợp lệ', 400, 'INVALID_REQUEST');
      const pageNum = Number(rawPage), sizeNum = Number(rawSize);
      valid(Number.isSafeInteger(pageNum) && Number.isSafeInteger(sizeNum) && pageNum >= 0 && sizeNum >= 1 && sizeNum <= 100, 'Phân trang không hợp lệ', 400, 'INVALID_REQUEST');
      return state.placeProposals
        .filter(item => item.status === 'PENDING')
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .slice(pageNum * sizeNum, (pageNum + 1) * sizeNum)
        .map(proposalView);
    }
    if (path === '/api/place-proposals/me' && method === 'GET') {
      const rawPage = query.has('page') ? query.get('page') : '0';
      const rawSize = query.has('size') ? query.get('size') : '20';
      valid(/^-?\d+$/.test(rawPage) && /^-?\d+$/.test(rawSize), 'Phân trang không hợp lệ', 400, 'INVALID_REQUEST');
      const pageNum = Number(rawPage), sizeNum = Number(rawSize);
      valid(Number.isSafeInteger(pageNum) && Number.isSafeInteger(sizeNum) && pageNum >= 0 && sizeNum >= 1 && sizeNum <= 100, 'Phân trang không hợp lệ', 400, 'INVALID_REQUEST');
      const statusFilter = (query.get('status') || '').trim().toUpperCase();
      if (statusFilter) valid(['PENDING', 'APPROVED', 'REJECTED'].includes(statusFilter), 'Trạng thái không hợp lệ', 400, 'INVALID_REQUEST');
      return state.placeProposals
        .filter(item => item.proposerId === actor && (!statusFilter || item.status === statusFilter))
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(pageNum * sizeNum, (pageNum + 1) * sizeNum)
        .map(proposalView);
    }
    if ((match = path.match(/^\/api\/place-proposals\/([^/]+)(\/decision)?$/))) {
      if (method === 'GET' && !match[2]) {
        const proposal = state.placeProposals.find(item => item.id === match[1]);
        valid(proposal && (proposal.proposerId === actor || isAdmin(actor)), 'Không tìm thấy đề xuất', 404, 'PROPOSAL_NOT_FOUND');
        return proposalView(proposal);
      }
      if (method === 'POST' && match[2]) {
        valid(isAdmin(actor), 'Chỉ Admin được duyệt đề xuất', 403, 'FORBIDDEN');
        const key = requireIdempotencyKey(headers.idempotencyKey);
        const proposal = state.placeProposals.find(item => item.id === match[1]);
        valid(proposal, 'Không tìm thấy đề xuất', 404, 'PROPOSAL_NOT_FOUND');
        valid(
          body && typeof body === 'object' && !Array.isArray(body) && (body.decision === 'APPROVE' || body.decision === 'REJECT'),
          'Quyết định không hợp lệ',
          422,
          'INVALID_DECISION',
        );
        const idemKey = `${actor}:decide-proposal:${proposal.id}:${key}`;
        if (body.decision === 'REJECT') {
          valid(typeof body.reason === 'string' && body.reason.trim().length > 0, 'Cần lý do từ chối', 422, 'INVALID_DECISION');
          const reason = body.reason.trim();
          const fp = JSON.stringify({ decision: 'REJECT', reason });
          const previous = state.proposalIdempotency[idemKey];
          if (previous) {
            valid(previous.fingerprint === fp, 'Khóa đã dùng cho dữ liệu khác', 409, 'IDEMPOTENCY_CONFLICT');
            return previous.response;
          }
          if (proposal.status === 'APPROVED') valid(false, 'Đề xuất đã được quyết định ngược lại', 409, 'PROPOSAL_ALREADY_DECIDED');
          if (proposal.status === 'REJECTED') {
            const view = proposalView(proposal);
            state.proposalIdempotency[idemKey] = { fingerprint: fp, response: view };
            return view;
          }
          Object.assign(proposal, { status: 'REJECTED', rejectionReason: reason });
          const linked = state.pendingPlacePosts.filter(item => item.placeProposalId === proposal.id && item.publishStatus === 'PENDING_PLACE');
          for (const pending of linked) {
            pending.publishStatus = 'DISCARDED';
            pending.discardReason = reason;
            state.notifications.unshift({
              id: id('notification'),
              recipientId: pending.authorId,
              actorId: actor,
              type: 'POST_DISCARDED',
              targetType: 'POST',
              targetId: pending.postId,
              message: reason,
              read: false,
              createdAt: stamp(),
            });
          }
          const view = proposalView(proposal);
          state.proposalIdempotency[idemKey] = { fingerprint: fp, response: view };
          return view;
        }
        let explicitLocation = null;
        if (body.location !== undefined) {
          const loc = body.location;
          valid(
            loc && typeof loc === 'object' && !Array.isArray(loc)
              && typeof loc.address === 'string' && loc.address.trim().length > 0
              && validAxis(loc.latitude, 90) && validAxis(loc.longitude, 180),
            'Cần địa chỉ và cặp tọa độ hợp lệ',
            422,
            'INVALID_LOCATION',
          );
          explicitLocation = { address: loc.address.trim(), latitude: normalizeZero(loc.latitude), longitude: normalizeZero(loc.longitude) };
        }
        const areaId = typeof body.areaId === 'string' && body.areaId.trim() ? body.areaId.trim() : undefined;
        const priceLevel = typeof body.priceLevel === 'string' && body.priceLevel.trim() ? body.priceLevel.trim() : undefined;
        const fp = JSON.stringify({
          decision: 'APPROVE',
          ...(explicitLocation ? { location: explicitLocation } : {}),
          ...(areaId ? { areaId } : {}),
          ...(priceLevel ? { priceLevel } : {}),
        });
        const previous = state.proposalIdempotency[idemKey];
        if (previous) {
          valid(previous.fingerprint === fp, 'Khóa đã dùng cho dữ liệu khác', 409, 'IDEMPOTENCY_CONFLICT');
          return previous.response;
        }
        if (proposal.status === 'REJECTED') valid(false, 'Đề xuất đã được quyết định ngược lại', 409, 'PROPOSAL_ALREADY_DECIDED');
        if (proposal.status === 'APPROVED') {
          if (explicitLocation) {
            valid(
              proposal.address === explicitLocation.address && proposal.latitude === explicitLocation.latitude && proposal.longitude === explicitLocation.longitude,
              'Đề xuất đã được quyết định với vị trí khác',
              409,
              'PROPOSAL_ALREADY_DECIDED',
            );
          }
          const view = proposalView(proposal);
          state.proposalIdempotency[idemKey] = { fingerprint: fp, response: view };
          return view;
        }
        let resolved = explicitLocation;
        if (!resolved) {
          valid(
            typeof proposal.address === 'string' && proposal.address.trim().length > 0
              && validAxis(proposal.latitude, 90) && validAxis(proposal.longitude, 180),
            'Đề xuất chưa đủ địa chỉ và tọa độ để duyệt',
            422,
            'INVALID_LOCATION',
          );
          resolved = { address: proposal.address.trim(), latitude: normalizeZero(proposal.latitude), longitude: normalizeZero(proposal.longitude) };
        }
        // One synchronous fixture mutation, not evidence of PostgreSQL transaction atomicity.
        const firstCoverUpload = proposal.imageIds?.length
          ? state.uploads.find(item => item.id === proposal.imageIds[0])
          : null;
        const place = {
          id: id('place'),
          proposalId: proposal.id,
          name: proposal.name,
          primaryCategoryId: proposal.primaryCategoryId,
          secondaryCategoryIds: [...proposal.secondaryCategoryIds],
          imageIds: [...proposal.imageIds],
          coverImageUrl: firstCoverUpload?.url ?? null,
          address: resolved.address,
          latitude: resolved.latitude,
          longitude: resolved.longitude,
          ...(areaId ? { areaId } : {}),
          ...(priceLevel ? { priceLevel } : {}),
        };
        state.places.push(place);
        Object.assign(proposal, { status: 'APPROVED', address: resolved.address, latitude: resolved.latitude, longitude: resolved.longitude, placeId: place.id });
        const linked = state.pendingPlacePosts.filter(item => item.placeProposalId === proposal.id && item.publishStatus === 'PENDING_PLACE');
        const publishedIds = new Set();
        const reviewedAuthors = new Set();
        const publishedScores = [];
        for (const pending of linked) {
          if (pending.postType === 'REVIEW' && reviewedAuthors.has(pending.authorId)) {
            const retryAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
            pending.publishStatus = 'DISCARDED';
            pending.discardReason = 'REVIEW requires 30 days between publications';
            state.notifications.unshift({
              id: id('notification'),
              recipientId: pending.authorId,
              actorId: actor,
              type: 'POST_DISCARDED',
              targetType: 'POST',
              targetId: pending.postId,
              message: `REVIEW requires 30 days between publications. Có thể tạo REVIEW mới từ ${retryAt}`,
              read: false,
              createdAt: stamp(),
            });
            continue;
          }
          publishedIds.add(pending.postId);
          const publishedAt = stamp();
          state.posts.unshift({
            id: pending.postId, authorId: pending.authorId, content: pending.content || '', mediaUrls: pending.mediaUrls,
            privacy: pending.visibility, customAudienceUserIds: [], taggedUserIds: [], groupId: null, pageId: null,
            sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0,
            createdAt: publishedAt, updatedAt: publishedAt,
            postType: pending.postType, placeId: place.id, publishStatus: 'PUBLISHED', editCount: 0, version: 1, accessMode: 'FULL',
            ...(pending.review !== undefined ? { review: pending.review } : {}),
          });
          state.placePosts.push({
            postId: pending.postId,
            placeId: place.id,
            authorId: pending.authorId,
            postType: pending.postType,
            visibility: pending.visibility,
            ...(pending.content !== undefined ? { content: pending.content } : {}),
            ...(pending.mediaUrls.length ? { mediaUrls: pending.mediaUrls } : {}),
            ...(pending.review !== undefined ? { review: pending.review } : {}),
            publishedAt,
          });
          if (pending.postType === 'REVIEW') {
            reviewedAuthors.add(pending.authorId);
            if (typeof pending.review?.authorScore === 'number') publishedScores.push(pending.review.authorScore);
          }
        }
        if (publishedIds.size) {
          state.pendingPlacePosts = state.pendingPlacePosts.filter(item => !publishedIds.has(item.postId));
        }
        if (publishedScores.length) {
          const avg = publishedScores.reduce((sum, score) => sum + score, 0) / publishedScores.length;
          state.placeRatings[place.id] = { placeId: place.id, rating: Number(avg.toFixed(1)), nReview: publishedScores.length, summaryVersion: 1 };
        }
        const view = proposalView(proposal);
        state.proposalIdempotency[idemKey] = { fingerprint: fp, response: view };
        return view;
      }
    }
    if (path === '/api/place-proposals' && method === 'POST') {
      const key = requireIdempotencyKey(headers.idempotencyKey);
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Cần tên, lĩnh vực và 1–20 ảnh hợp lệ không trùng', 422, 'INVALID_PROPOSAL');
      valid(
        typeof body.name === 'string' && body.name.trim().length >= 1 && body.name.trim().length <= 255
          && typeof body.primaryCategoryId === 'string' && body.primaryCategoryId.trim().length > 0
          && Array.isArray(body.imageIds) && body.imageIds.length >= 1 && body.imageIds.length <= 20 && uniqueNonBlankStrings(body.imageIds)
          && (body.secondaryCategoryIds === undefined || uniqueNonBlankStrings(body.secondaryCategoryIds)),
        'Cần tên, lĩnh vực và 1–20 ảnh hợp lệ không trùng',
        422,
        'INVALID_PROPOSAL',
      );
      const secondaryCategoryIds = body.secondaryCategoryIds ? [...body.secondaryCategoryIds] : [];
      valid(!secondaryCategoryIds.includes(body.primaryCategoryId), 'Lĩnh vực phụ không được trùng lĩnh vực chính', 422, 'INVALID_CATEGORY');
      valid(validCategories.includes(body.primaryCategoryId) && secondaryCategoryIds.every(cat => validCategories.includes(cat)), 'Lĩnh vực không tồn tại', 422, 'INVALID_CATEGORY');
      const hasAddress = body.address !== undefined;
      if (hasAddress) valid(typeof body.address === 'string' && body.address.trim().length > 0, 'Cần địa chỉ hoặc cặp tọa độ hợp lệ', 422, 'INVALID_LOCATION');
      const hasLat = body.latitude !== undefined, hasLon = body.longitude !== undefined;
      if (hasLat || hasLon) {
        valid(hasLat && hasLon && validAxis(body.latitude, 90) && validAxis(body.longitude, 180), 'Cần địa chỉ hoặc cặp tọa độ hợp lệ', 422, 'INVALID_LOCATION');
      }
      valid(hasAddress || (hasLat && hasLon), 'Cần địa chỉ hoặc cặp tọa độ hợp lệ', 422, 'INVALID_LOCATION');
      const normalized = {
        name: body.name.trim(),
        primaryCategoryId: body.primaryCategoryId,
        secondaryCategoryIds,
        imageIds: [...body.imageIds],
        address: hasAddress ? body.address.trim() : null,
        latitude: hasLat ? normalizeZero(body.latitude) : null,
        longitude: hasLon ? normalizeZero(body.longitude) : null,
      };
      const idemKey = `${actor}:create-proposal:${key}`;
      const fp = JSON.stringify(normalized);
      const previous = state.proposalIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fp, 'Khóa đã dùng cho dữ liệu khác', 409, 'IDEMPOTENCY_CONFLICT');
        return previous.response;
      }
      for (const imageId of normalized.imageIds) {
        const upload = state.uploads.find(item => item.id === imageId);
        valid(upload && images.includes(upload.contentType), 'Đề xuất chỉ nhận ảnh đã tải lên hợp lệ', 422, 'INVALID_MEDIA');
        valid(upload.ownerId === actor, 'Bạn không có quyền sử dụng ảnh này', 403, 'FORBIDDEN');
      }
      const proposal = {
        id: id('proposal'),
        proposerId: actor,
        status: 'PENDING',
        name: normalized.name,
        primaryCategoryId: normalized.primaryCategoryId,
        secondaryCategoryIds: [...normalized.secondaryCategoryIds],
        imageIds: [...normalized.imageIds],
        address: normalized.address,
        latitude: normalized.latitude,
        longitude: normalized.longitude,
        createdAt: stamp(),
        placeId: null,
        rejectionReason: null,
      };
      state.placeProposals.push(proposal);
      const view = proposalView(proposal);
      state.proposalIdempotency[idemKey] = { fingerprint: fp, response: view };
      return view;
    }
    if (path === '/api/media/upload' && method === 'POST') {
      const purpose = String(body.purpose || '').trim().toUpperCase();
      valid(body.multipart, 'multipart/form-data required', 415);
      valid(body.file && body.sizeBytes > 0 && mediaPurposes.includes(purpose), 'file and purpose required');
      valid(body.sizeBytes <= 50 * 1024 * 1024 && body.requestSize <= 50 * 1024 * 1024, 'Internal error: Maximum upload size exceeded', 500);
      valid(images.includes(body.contentType) || videos.includes(body.contentType) || purpose === 'CHAT' && chatFiles.includes(body.contentType), `Unsupported file type: ${body.contentType}`);
      if (['AVATAR', 'COVER', 'PAGE'].includes(purpose)) { valid(images.includes(body.contentType), `${purpose} must be an image, not a video`); valid(body.sizeBytes <= 10 * 1024 * 1024, `${purpose} image must be 10MB or smaller`); }
      if (purpose === 'POST' && images.includes(body.contentType)) {
        valid(body.sizeBytes <= 10 * 1024 * 1024, 'POST image must be 10MB or smaller');
        valid(body.imageSignature, 'POST image bytes must match its image type');
        // Pixel-derived stats force decoding; metadata alone accepts truncated pixel data.
        try { await sharp(mediaBytes, { failOn: 'warning' }).stats(); }
        catch { valid(false, 'POST image must decode successfully'); }
      }
      const filename = body.file.replace(/[^a-zA-Z0-9._-]/g, '_');
      const mediaId = id('media');
      const upload = { id: mediaId, url: purpose === 'POST' ? `/api/media/${mediaId}/content/${filename}` : `${origin}/media/${purpose}/${actor}/${id('upload')}-${filename}`, purpose, ownerId: actor, contentType: body.contentType, sizeBytes: body.sizeBytes, createdAt: stamp() };
      state.uploads.push(upload); return { id: upload.id, url: upload.url };
    }
    if ((match = path.match(/^\/api\/media\/([^/]+)$/))) {
      const upload = find('uploads', match[1]);
      if (method === 'GET') {
        if (upload.purpose === 'POST') {
          const linked = state.posts.filter(post => post.mediaUrls.includes(upload.url));
          valid(upload.ownerId === actor || linked.some(post => canViewPost(post, actor)) || canViewProposalMedia(upload.id, actor) || canViewPlaceCoverMedia(upload.url, actor), 'Media not found', 404);
        }
        return upload;
      }
      if (method === 'DELETE') { valid(upload.ownerId === actor, 'Owner required', 403); state.uploads = state.uploads.filter(u => u !== upload); return null; }
    }
    const profanityRe = /\b(fuck|shit|bitch|asshole|bastard|cunt|dick|vcl|dcm|đcm|địt|đụ|lồn|cặc|đéo)\b/i;
    const isFoodCat = value => /(caf|food|quán|nhà hàng|ẩm thực)/i.test(String(value || ''));
    const isFashionCat = value => /(fashion|thời trang|quần áo)/i.test(String(value || ''));
    const validEvidenceTypes = new Set(['SPACE', 'MENU', 'CATALOG', 'LICENSE', 'LEASE', 'OTHER']);
    const submitVerification = (fanpageId, payload) => {
      valid(typeof payload.fanpageId === 'string' && payload.fanpageId.trim().length > 0, 'fanpageId is required', 400);
      valid(typeof payload.placeId === 'string' && payload.placeId.trim().length > 0, 'placeId is required', 400);
      const fanpage = find('fanpages', fanpageId);
      valid(fanpage.ownerId === actor, 'Only page owner may submit verification', 403);
      const place = state.places.find(item => item.id === payload.placeId);
      valid(place, 'Place not found', 404);
      valid(place.businessStatus !== 'PERMANENTLY_CLOSED' && place.businessStatus !== 'RELOCATED', 'Cannot verify a closed or relocated place', 409, 'PLACE_CLOSED');
      valid(Array.isArray(payload.evidence) && payload.evidence.length >= 1 && payload.evidence.length <= 10, 'Evidence must contain 1 to 10 items', 400);
      const evidenceTypes = new Set();
      const evidenceMediaIds = [];
      for (const item of payload.evidence) {
        valid(item && typeof item.mediaId === 'string' && item.mediaId.trim().length > 0 && validEvidenceTypes.has(item.type), 'Invalid evidence item', 400);
        evidenceTypes.add(item.type);
        evidenceMediaIds.push(item.mediaId.trim());
      }
      if (isFoodCat(place.primaryCategoryId) || isFoodCat(payload.businessCategory)) {
        valid(evidenceTypes.has('SPACE') && evidenceTypes.has('MENU'), 'BR-15 requires SPACE and MENU evidence for food/cafe', 400);
      }
      if (isFashionCat(place.primaryCategoryId) || isFashionCat(payload.businessCategory)) {
        valid(evidenceTypes.has('SPACE') && evidenceTypes.has('CATALOG'), 'BR-15 requires SPACE and CATALOG evidence for fashion', 400);
      }
      valid(!(fanpage.verified && fanpage.officialPlaceId === place.id), 'Fanpage is already verified for this place', 409);
      valid(!state.fanpageVerifications.some(v => v.fanpageId === fanpage.id && v.placeId === place.id && v.status === 'PENDING'), 'Duplicate pending verification', 409);
      const now = stamp();
      const record = {
        id: id('verif'),
        fanpageId: fanpage.id,
        placeId: place.id,
        applicantId: actor,
        status: 'PENDING',
        evidenceMediaIds,
        businessCategory: payload.businessCategory?.trim() || null,
        businessRegistration: payload.businessRegistration?.trim() || null,
        contactPhone: payload.contactPhone?.trim() || null,
        contactEmail: payload.contactEmail?.trim() || null,
        note: payload.note?.trim() || null,
        rejectionReason: null,
        reviewedBy: null,
        reviewedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      state.fanpageVerifications.unshift(record);
      return record;
    };
    if (path === '/api/pages' && method === 'POST') {
      valid(typeof body.name === 'string' && body.name.trim().length > 0, 'name is required', 400);
      valid(!profanityRe.test(body.name) && !profanityRe.test(body.description || ''), 'Content contains prohibited language', 400);
      const now = stamp();
      const fanpage = {
        id: id('page'),
        name: body.name.trim(),
        category: body.category?.trim() || null,
        description: body.description?.trim() || null,
        avatarUrl: null,
        coverUrl: null,
        ownerId: actor,
        followerCount: 0,
        verified: false,
        officialPlaceId: null,
        verifiedAt: null,
        createdAt: now,
      };
      state.fanpages.unshift(fanpage);
      state.pageAdmins.push({ id: id('padmin'), pageId: fanpage.id, userId: actor, role: 'OWNER', addedAt: now });
      return fanpage;
    }
    if (path === '/api/pages' && method === 'GET') {
      const nameFilter = (query.get('name') || '').trim().toLowerCase();
      const matches = nameFilter
        ? state.fanpages.filter(item => item.name.toLowerCase().includes(nameFilter))
        : state.fanpages;
      return page(matches, query);
    }
    if (path === '/api/pages/me/managed' && method === 'GET') {
      const managedIds = new Set(state.pageAdmins.filter(item => item.userId === actor).map(item => item.pageId));
      return page(state.fanpages.filter(item => managedIds.has(item.id)), query);
    }
    if (path === '/api/pages/me/followed' && method === 'GET') {
      const followedIds = new Set(state.pageFollowers.filter(item => item.userId === actor).map(item => item.pageId));
      return page(state.fanpages.filter(item => followedIds.has(item.id)), query);
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/follow$/))) {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      const existing = state.pageFollowers.find(item => item.pageId === fanpage.id && item.userId === actor);
      if (method === 'POST') {
        valid(!existing, 'Already following this fanpage', 409);
        const row = { id: id('pfollow'), pageId: fanpage.id, userId: actor, createdAt: stamp() };
        state.pageFollowers.unshift(row);
        fanpage.followerCount += 1;
        return row;
      }
      if (method === 'DELETE') {
        valid(existing, 'Not following this fanpage', 404);
        state.pageFollowers = state.pageFollowers.filter(item => item !== existing);
        fanpage.followerCount = Math.max(0, fanpage.followerCount - 1);
        return null;
      }
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/followers$/)) && method === 'GET') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      return page(state.pageFollowers.filter(item => item.pageId === fanpage.id), query);
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/admins$/)) && method === 'GET') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      const roster = state.pageAdmins.filter(item => item.pageId === fanpage.id);
      const isPageManager = fanpage.ownerId === actor || roster.some(item => item.userId === actor);
      valid(isAdmin(actor) || isPageManager, 'Forbidden', 403, 'PERMISSION_DENIED');
      const hasOwnerRow = roster.some(item => item.userId === fanpage.ownerId && item.role === 'OWNER');
      const normalizedRoster = hasOwnerRow
        ? roster
        : [{ id: `padmin-owner-${fanpage.id}`, pageId: fanpage.id, userId: fanpage.ownerId, role: 'OWNER', addedAt: fanpage.createdAt }, ...roster];
      return [...normalizedRoster].sort((a, b) => (a.role === 'OWNER' ? -1 : b.role === 'OWNER' ? 1 : compareStrings(a.addedAt, b.addedAt)));
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/admins$/)) && method === 'POST') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(fanpage.ownerId === actor, 'Only page owner may manage admins', 403, 'PERMISSION_DENIED');
      valid(body.role !== 'OWNER', 'Cannot assign OWNER role', 403, 'OWNER_ESCALATION_FORBIDDEN');
      valid(typeof body.userId === 'string' && body.userId.trim().length > 0, 'userId is required', 400);
      valid(body.role === 'ADMIN' || body.role === 'EDITOR', 'Role must be ADMIN or EDITOR', 400);
      const targetUserId = body.userId.trim();
      const existing = state.pageAdmins.find(item => item.pageId === fanpage.id && item.userId === targetUserId);
      valid(targetUserId !== fanpage.ownerId && existing?.role !== 'OWNER', 'Cannot modify OWNER role', 403, 'OWNER_MODIFICATION_FORBIDDEN');
      if (existing) {
        existing.role = body.role;
        return existing;
      }
      const created = { id: id('padmin'), pageId: fanpage.id, userId: targetUserId, role: body.role, addedAt: stamp() };
      state.pageAdmins.push(created);
      return created;
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/admins\/([^/]+)$/)) && method === 'DELETE') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      const targetUserId = decodeURIComponent(match[2]);
      const existing = state.pageAdmins.find(item => item.pageId === fanpage.id && item.userId === targetUserId);
      if (targetUserId === actor) {
        valid(fanpage.ownerId !== actor && existing?.role !== 'OWNER', 'Cannot remove page OWNER', 400);
        valid(existing, 'Only Fanpage admins may self-leave', 403, 'PERMISSION_DENIED');
        state.pageAdmins = state.pageAdmins.filter(item => item !== existing);
        return null;
      }
      valid(fanpage.ownerId === actor, 'Only page owner may remove admins', 403, 'PERMISSION_DENIED');
      valid(existing, 'Admin not found', 404);
      valid(existing.role !== 'OWNER', 'Cannot remove page OWNER', 400);
      state.pageAdmins = state.pageAdmins.filter(item => item !== existing);
      return null;
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/owner-transfer$/)) && method === 'POST') {
      valid(isAdmin(actor), 'System ADMIN required', 403, 'PERMISSION_DENIED');
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(typeof body?.newOwnerUserId === 'string' && body.newOwnerUserId.trim().length > 0, 'newOwnerUserId is required', 400, 'INVALID_REQUEST');
      const newOwnerUserId = body.newOwnerUserId.trim();
      find('profiles', newOwnerUserId);
      valid(newOwnerUserId !== fanpage.ownerId, 'Target user is already the OWNER', 400, 'INVALID_REQUEST');
      const demoteRole = body?.demotePreviousOwnerTo ?? 'ADMIN';
      valid(demoteRole === 'ADMIN' || demoteRole === 'EDITOR', 'demotePreviousOwnerTo must be ADMIN or EDITOR', 400, 'INVALID_REQUEST');
      if (body?.reason !== undefined && body.reason !== null) {
        valid(typeof body.reason === 'string' && body.reason.trim().length <= 500, 'reason cannot exceed 500 chars', 400, 'INVALID_REQUEST');
      }
      const previousOwnerId = fanpage.ownerId;
      const now = stamp();
      fanpage.ownerId = newOwnerUserId;
      state.pageAdmins = state.pageAdmins.filter(item => !(item.pageId === fanpage.id && (item.userId === previousOwnerId || item.userId === newOwnerUserId)));
      state.pageAdmins.unshift(
        { id: id('padmin'), pageId: fanpage.id, userId: newOwnerUserId, role: 'OWNER', addedAt: now },
        { id: id('padmin'), pageId: fanpage.id, userId: previousOwnerId, role: demoteRole, addedAt: now },
      );
      return {
        pageId: fanpage.id,
        previousOwnerId,
        newOwnerId: newOwnerUserId,
        previousOwnerNewRole: demoteRole,
        transferredBy: actor,
        reason: typeof body?.reason === 'string' && body.reason.trim() ? body.reason.trim() : null,
        transferredAt: now,
      };
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/place-profile$/)) && method === 'PUT') {
      const fanpage = state.fanpages.find(item => item.id === decodeURIComponent(match[1]));
      valid(fanpage, 'Fanpage not found', 404, 'FANPAGE_NOT_FOUND');
      const isManager = fanpage.ownerId === actor || state.pageAdmins.some(item => item.pageId === fanpage.id && item.userId === actor);
      valid(isManager, 'Only Fanpage managers may update branch profile', 403, 'PERMISSION_DENIED');
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Invalid payload', 400, 'INVALID_REQUEST');
      const forbiddenFields = Object.keys(body).filter(k => FORBIDDEN_CANONICAL_PLACE_FIELDS.has(k));
      valid(forbiddenFields.length === 0, 'Canonical Place fields cannot be mutated via Fanpage profile', 403, 'CANONICAL_PLACE_FIELD_FORBIDDEN', { forbiddenFields: [...forbiddenFields].sort() });
      valid(fanpage.verified && fanpage.officialPlaceId, 'Fanpage must be verified first', 403, 'FANPAGE_NOT_VERIFIED');
      const ALLOWED_PROFILE_FIELDS = new Set(['openingHours', 'galleryImageIds', 'menuImageIds', 'catalogImageIds', 'menuItems', 'catalogItems', 'amenityIds']);
      const ALLOWED_ITEM_FIELDS = new Set(['name', 'price', 'currency', 'description', 'mediaId']);
      const unknownFields = Object.keys(body).filter(k => !ALLOWED_PROFILE_FIELDS.has(k));
      valid(unknownFields.length === 0, `Unsupported field in self-declared profile: ${unknownFields.sort().join(', ')}`, 400, 'INVALID_REQUEST');

      const prevProfile = state.fanpagePlaceProfiles[fanpage.id];
      const existingMediaIds = new Set([
        ...(prevProfile?.galleryImageIds || []),
        ...(prevProfile?.menuImageIds || []),
        ...(prevProfile?.catalogImageIds || []),
        ...(prevProfile?.menuItems || []).map(i => i.mediaId).filter(Boolean),
        ...(prevProfile?.catalogItems || []).map(i => i.mediaId).filter(Boolean),
      ]);
      const resolveVerifiedMediaId = (mediaId) => {
        if (existingMediaIds.has(mediaId)) return mediaId;
        const upload = state.uploads.find(item => item.id === mediaId);
        valid(upload && images.includes(upload.contentType), 'Only valid JPEG, PNG, GIF or WebP images are accepted', 422, 'INVALID_MEDIA');
        valid(upload.ownerId === actor, 'Cannot attach media belonging to another account', 403, 'FORBIDDEN');
        return upload.id;
      };

      const openingHours = {};
      if (body.openingHours !== undefined && body.openingHours !== null) {
        valid(typeof body.openingHours === 'object' && !Array.isArray(body.openingHours), 'openingHours must be a JSON object', 422, 'VALIDATION_ERROR');
        for (const [rawKey, dayVal] of Object.entries(body.openingHours)) {
          const dayKey = rawKey.trim().toLowerCase();
          valid(OPENING_HOURS_KEYS.has(dayKey), `Invalid openingHours key: ${rawKey}`, 422, 'VALIDATION_ERROR');
          if (dayVal === undefined || dayVal === null) continue;
          valid(typeof dayVal === 'string', `openingHours value for '${dayKey}' must be a string`, 422, 'VALIDATION_ERROR');
          const trimmed = dayVal.trim();
          if (trimmed) {
            valid(trimmed.length <= 120, `openingHours value for '${dayKey}' must not exceed 120 characters`, 422, 'VALIDATION_ERROR');
            valid(!profanityRe.test(trimmed), 'openingHours content violates community guidelines', 422, 'VALIDATION_ERROR');
            openingHours[dayKey] = trimmed;
          }
        }
      }

      const requestedAmenities = new Set();
      if (body.amenityIds !== undefined && body.amenityIds !== null) {
        valid(Array.isArray(body.amenityIds), 'amenityIds must be an array of amenity IDs', 422, 'VALIDATION_ERROR');
        for (const rawAid of body.amenityIds) {
          valid(typeof rawAid === 'string' && rawAid.trim().length > 0, 'Amenity ID must not be blank', 422, 'INVALID_AMENITY');
          requestedAmenities.add(rawAid.trim().toLowerCase());
        }
        valid(requestedAmenities.size <= 20, 'Cannot exceed 20 amenities', 422, 'INVALID_AMENITY');
        const invalidAmenityIds = [...requestedAmenities].filter(aid => !VALID_AMENITY_IDS.has(aid));
        valid(invalidAmenityIds.length === 0, `Unsupported amenity IDs: ${invalidAmenityIds.join(', ')}`, 422, 'INVALID_AMENITY', { invalidAmenityIds });
      }

      const validateImageIds = (arr, label) => {
        if (arr === undefined || arr === null) return [];
        valid(Array.isArray(arr), `${label} must be an array of media IDs`, 422, 'VALIDATION_ERROR');
        const ids = new Set();
        for (const rawMid of arr) {
          valid(typeof rawMid === 'string' && rawMid.trim().length > 0, `Media ID in ${label} must not be blank`, 422, 'INVALID_MEDIA');
          ids.add(rawMid.trim());
        }
        valid(ids.size <= 20, `${label} must not exceed 20 images`, 422, 'INVALID_MEDIA');
        return [...ids].map(resolveVerifiedMediaId);
      };

      const validateItems = (arr, label) => {
        if (arr === undefined || arr === null) return [];
        valid(Array.isArray(arr), `${label} must be an array of items`, 422, 'VALIDATION_ERROR');
        valid(arr.length <= 100, `${label} must not exceed 100 items`, 422, 'VALIDATION_ERROR');
        return arr.map(item => {
          valid(item && typeof item === 'object' && !Array.isArray(item), `Each entry in ${label} must be a JSON object`, 422, 'VALIDATION_ERROR');
          for (const k of Object.keys(item)) {
            valid(ALLOWED_ITEM_FIELDS.has(k), `Unsupported field in ${label}: ${k}`, 400, 'INVALID_REQUEST');
          }
          valid(typeof item.name === 'string' && item.name.trim().length > 0, `Item name in ${label} is required`, 422, 'VALIDATION_ERROR');
          const name = item.name.trim();
          valid(name.length <= 120 && !profanityRe.test(name), `Item name in ${label} is invalid or exceeds 120 characters`, 422, 'VALIDATION_ERROR');
          let price = null;
          if (item.price !== undefined && item.price !== null) {
            valid(typeof item.price === 'number' && Number.isFinite(item.price) && item.price >= 0, `Item price in ${label} must be a non-negative number`, 422, 'VALIDATION_ERROR');
            price = item.price;
          }
          let currency = null;
          if (item.currency !== undefined && item.currency !== null) {
            valid(typeof item.currency === 'string' && item.currency.trim().length <= 10, 'Invalid currency code', 422, 'VALIDATION_ERROR');
            currency = item.currency.trim().toUpperCase();
          } else if (price !== null) {
            currency = 'VND';
          }
          let description = null;
          if (item.description !== undefined && item.description !== null) {
            valid(typeof item.description === 'string', 'Item description must be a string', 422, 'VALIDATION_ERROR');
            const trimmedDesc = item.description.trim();
            valid(trimmedDesc.length <= 500 && !profanityRe.test(trimmedDesc), 'Item description is invalid or exceeds 500 characters', 422, 'VALIDATION_ERROR');
            description = trimmedDesc.length === 0 ? null : trimmedDesc;
          }
          let mediaId = null;
          if (item.mediaId !== undefined && item.mediaId !== null) {
            valid(typeof item.mediaId === 'string' && item.mediaId.trim().length > 0, `Invalid mediaId in ${label}`, 422, 'INVALID_MEDIA');
            mediaId = resolveVerifiedMediaId(item.mediaId.trim());
          }
          return { name, price, currency, description, mediaId };
        });
      };

      state.fanpagePlaceProfiles[fanpage.id] = {
        openingHours,
        galleryImageIds: validateImageIds(body.galleryImageIds, 'galleryImageIds'),
        menuImageIds: validateImageIds(body.menuImageIds, 'menuImageIds'),
        catalogImageIds: validateImageIds(body.catalogImageIds, 'catalogImageIds'),
        menuItems: validateItems(body.menuItems, 'menuItems'),
        catalogItems: validateItems(body.catalogItems, 'catalogItems'),
        amenityIds: [...requestedAmenities],
        updatedAt: stamp(),
      };
      return buildFanpagePlaceProfileDto(fanpage);
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/promotions$/)) && method === 'POST') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(isFanpageManager(fanpage.id, actor), 'Only Fanpage managers may manage promotions', 403, 'PERMISSION_DENIED');
      valid(fanpage.verified && fanpage.officialPlaceId, 'Fanpage must be verified first', 403, 'FANPAGE_NOT_VERIFIED');
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Invalid payload', 400, 'INVALID_REQUEST');
      const forbidden = Object.keys(body).filter(k => k !== 'placeId' && (k === 'postType' || FORBIDDEN_CANONICAL_PLACE_FIELDS.has(k)));
      valid(forbidden.length === 0, 'Forbidden canonical/review fields', 403, 'CANONICAL_PLACE_FIELD_FORBIDDEN', { forbiddenFields: [...forbidden].sort() });
      if (body.placeId !== undefined && body.placeId !== null) {
        valid(body.placeId === fanpage.officialPlaceId, 'Promotion must target officialPlaceId', 403, 'PLACE_SCOPE_MISMATCH');
      }
      const key = typeof headers.idempotencyKey === 'string' && headers.idempotencyKey.trim() ? headers.idempotencyKey.trim() : null;
      const fingerprint = JSON.stringify(body);
      if (key) {
        const idemKey = `${fanpage.id}:${key}`;
        const prev = state.fanpagePromotionIdempotency[idemKey];
        if (prev) {
          valid(prev.fingerprint === fingerprint, 'Idempotency-Key reused with different payload', 409, 'IDEMPOTENCY_KEY_REUSED');
          const stored = state.fanpagePromotions.find(item => item.id === prev.id);
          return projectPromotion(stored, { privileged: true, authenticated: true });
        }
      }
      const place = state.places.find(item => item.id === fanpage.officialPlaceId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
      valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
      valid(!['PERMANENTLY_CLOSED', 'RELOCATED'].includes(place.businessStatus), 'Place is closed', 409, 'PLACE_CLOSED', { businessStatus: place.businessStatus });
      valid(['PROMOTION', 'OFFER', 'EVENT'].includes(body.type), 'Invalid promotion type', 422, 'VALIDATION_ERROR');
      valid(typeof body.title === 'string' && body.title.trim().length > 0 && body.title.trim().length <= 160 && !profanityRe.test(body.title), 'Invalid title', 422, 'VALIDATION_ERROR');
      valid(typeof body.summary === 'string' && body.summary.trim().length > 0 && body.summary.trim().length <= 2000 && !profanityRe.test(body.summary), 'Invalid summary', 422, 'VALIDATION_ERROR');
      if (body.type === 'OFFER') {
        valid(typeof body.discountLabel === 'string' && body.discountLabel.trim().length > 0, 'discountLabel required', 422, 'VALIDATION_ERROR');
        if (body.publishNow) valid(Boolean(body.endAt), 'endAt required for published OFFER', 422, 'VALIDATION_ERROR');
      }
      if (body.type === 'EVENT') {
        valid(Boolean(body.eventStartAt && body.eventEndAt && Date.parse(body.eventEndAt) > Date.parse(body.eventStartAt)), 'Valid event window required', 422, 'VALIDATION_ERROR');
      }
      const media = Array.isArray(body.mediaIds) ? body.mediaIds.slice(0, 5).map(mid => {
        const up = state.uploads.find(item => item.id === mid);
        valid(up && images.includes(up.contentType), 'Invalid media', 422, 'INVALID_MEDIA');
        return { mediaId: up.id, url: `/api/media/${up.id}/content/${up.filename || 'img.png'}` };
      }) : [];
      const nowIso = stamp();
      const publishNow = Boolean(body.publishNow);
      const startAt = body.startAt ?? (publishNow ? nowIso : null);
      const endAt = body.endAt ?? (publishNow && body.type === 'EVENT' ? body.eventEndAt : null);
      const status = publishNow ? (Date.parse(startAt) > Date.now() ? 'SCHEDULED' : 'ACTIVE') : 'DRAFT';
      const promo = {
        id: id('promo'),
        fanpageId: fanpage.id,
        placeId: fanpage.officialPlaceId,
        type: body.type,
        title: body.title.trim(),
        summary: body.summary.trim(),
        audience: body.audience === 'FOLLOWERS_ONLY' ? 'FOLLOWERS_ONLY' : 'PUBLIC',
        status,
        media,
        startAt,
        endAt,
        ctaLabel: body.ctaLabel?.trim() || null,
        ctaUrl: body.ctaUrl?.trim() || null,
        discountLabel: body.discountLabel?.trim() || null,
        voucherCode: body.voucherCode?.trim() || null,
        offerTerms: body.offerTerms?.trim() || null,
        maxRedemptions: body.maxRedemptions ?? null,
        eventStartAt: body.eventStartAt ?? null,
        eventEndAt: body.eventEndAt ?? null,
        eventLocationNote: body.eventLocationNote?.trim() || null,
        eventCapacity: body.eventCapacity ?? null,
        createdBy: actor,
        updatedBy: actor,
        moderationReason: null,
        moderatedAt: null,
        publishedAt: publishNow ? nowIso : null,
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 0,
      };
      state.fanpagePromotions.unshift(promo);
      if (key) {
        state.fanpagePromotionIdempotency[`${fanpage.id}:${key}`] = { id: promo.id, fingerprint };
      }
      const projected = projectPromotion(promo, { privileged: true, authenticated: true });
      createdResponses.add(projected);
      return projected;
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/promotions\/([^/]+)$/)) && method === 'PATCH') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(isFanpageManager(fanpage.id, actor), 'Permission denied', 403, 'PERMISSION_DENIED');
      valid(fanpage.verified && fanpage.officialPlaceId, 'Not verified', 403, 'FANPAGE_NOT_VERIFIED');
      const promo = state.fanpagePromotions.find(item => item.id === decodeURIComponent(match[2]) && item.fanpageId === fanpage.id);
      valid(promo, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
      const eff = effectivePromoStatus(promo);
      valid(eff !== 'REMOVED', 'Removed by moderation', 409, 'PROMOTION_MODERATION_REMOVED');
      valid(eff !== 'ENDED' && eff !== 'EXPIRED', 'Invalid state', 409, 'INVALID_PROMOTION_STATE');
      const place = state.places.find(item => item.id === fanpage.officialPlaceId);
      valid(!place || !['PERMANENTLY_CLOSED', 'RELOCATED'].includes(place.businessStatus), 'Place is closed', 409, 'PLACE_CLOSED');
      for (const field of ['title', 'summary', 'audience', 'startAt', 'endAt', 'ctaLabel', 'ctaUrl', 'discountLabel', 'voucherCode', 'offerTerms', 'maxRedemptions', 'eventStartAt', 'eventEndAt', 'eventLocationNote', 'eventCapacity']) {
        if (field in (body || {})) promo[field] = body[field];
      }
      promo.updatedBy = actor;
      promo.updatedAt = stamp();
      promo.version += 1;
      return projectPromotion(promo, { privileged: true, authenticated: true });
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/promotions\/([^/]+)\/status$/)) && method === 'POST') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(isFanpageManager(fanpage.id, actor), 'Permission denied', 403, 'PERMISSION_DENIED');
      valid(fanpage.verified && fanpage.officialPlaceId, 'Not verified', 403, 'FANPAGE_NOT_VERIFIED');
      const promo = state.fanpagePromotions.find(item => item.id === decodeURIComponent(match[2]) && item.fanpageId === fanpage.id);
      valid(promo, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
      const eff = effectivePromoStatus(promo);
      valid(eff !== 'REMOVED', 'Removed by moderation', 409, 'PROMOTION_MODERATION_REMOVED');
      const action = body?.action;
      const nowIso = stamp();
      if (action === 'PUBLISH') {
        valid(eff === 'DRAFT', 'Only DRAFT can be published', 409, 'INVALID_PROMOTION_STATE');
        promo.startAt = promo.startAt || nowIso;
        promo.endAt = promo.endAt || (promo.type === 'EVENT' ? promo.eventEndAt : null);
        promo.publishedAt = promo.publishedAt || nowIso;
        promo.status = Date.parse(promo.startAt) > Date.now() ? 'SCHEDULED' : 'ACTIVE';
      } else if (action === 'PAUSE') {
        valid(eff === 'ACTIVE' || eff === 'SCHEDULED', 'Cannot pause', 409, 'INVALID_PROMOTION_STATE');
        promo.status = 'PAUSED';
      } else if (action === 'RESUME') {
        valid(eff === 'PAUSED', 'Cannot resume', 409, 'INVALID_PROMOTION_STATE');
        valid(!promo.endAt || Date.parse(promo.endAt) > Date.now(), 'Promotion expired', 409, 'PROMOTION_EXPIRED');
        promo.status = promo.startAt && Date.parse(promo.startAt) > Date.now() ? 'SCHEDULED' : 'ACTIVE';
      } else if (action === 'END') {
        valid(['DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED'].includes(eff), 'Cannot end', 409, 'INVALID_PROMOTION_STATE');
        promo.status = 'ENDED';
      } else {
        valid(false, 'Invalid action', 400, 'INVALID_REQUEST');
      }
      promo.updatedBy = actor;
      promo.updatedAt = nowIso;
      promo.version += 1;
      return projectPromotion(promo, { privileged: true, authenticated: true });
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/promotions\/([^/]+)$/)) && method === 'DELETE') {
      const fanpage = find('fanpages', decodeURIComponent(match[1]));
      valid(isFanpageManager(fanpage.id, actor), 'Permission denied', 403, 'PERMISSION_DENIED');
      valid(fanpage.verified && fanpage.officialPlaceId, 'Not verified', 403, 'FANPAGE_NOT_VERIFIED');
      const idx = state.fanpagePromotions.findIndex(item => item.id === decodeURIComponent(match[2]) && item.fanpageId === fanpage.id);
      valid(idx >= 0, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
      valid(effectivePromoStatus(state.fanpagePromotions[idx]) === 'DRAFT', 'Use END for published promotions', 409, 'INVALID_PROMOTION_STATE');
      state.fanpagePromotions.splice(idx, 1);
      return null;
    }
    if ((match = path.match(/^\/api\/reviews\/([^/]+)\/fanpage-reply$/)) && method === 'POST') {
      const key = typeof headers.idempotencyKey === 'string' && headers.idempotencyKey.trim().length > 0 && headers.idempotencyKey.length <= 128
        ? headers.idempotencyKey
        : null;
      valid(Boolean(key), 'Idempotency-Key is required (1–128 characters)', 400, 'BAD_REQUEST');
      valid(body && typeof body === 'object' && !Array.isArray(body), 'Expected a JSON object', 400, 'BAD_REQUEST');
      const ALLOWED_REPLY_KEYS = new Set(['fanpageId', 'content']);
      for (const field of Object.keys(body)) {
        valid(ALLOWED_REPLY_KEYS.has(field), `Unsupported field: ${field}`, 400, 'BAD_REQUEST');
      }
      if (body.fanpageId !== undefined && body.fanpageId !== null) {
        valid(typeof body.fanpageId === 'string', 'fanpageId must be a string', 400, 'BAD_REQUEST');
      }
      const rawHeader = Array.isArray(headers.xFanpageId) ? headers.xFanpageId[0] : headers.xFanpageId;
      const replyCandidates = [
        typeof body.fanpageId === 'string' ? body.fanpageId.trim() : '',
        typeof rawHeader === 'string' ? rawHeader.trim() : '',
        typeof query?.get('actingFanpageId') === 'string' ? query.get('actingFanpageId').trim() : '',
      ].filter(Boolean);
      valid(new Set(replyCandidates).size <= 1, 'Conflicting fanpageId / X-Fanpage-Id / actingFanpageId', 400, 'BAD_REQUEST');
      const replyFanpageId = replyCandidates[0] || null;
      valid(Boolean(replyFanpageId), 'Only the verified Official Fanpage of this Place branch may reply to a REVIEW', 403, 'PERMISSION_DENIED');

      valid(typeof body.content === 'string' && body.content.trim().length > 0, 'Reply content must not be blank', 422, 'VALIDATION_ERROR');
      const content = body.content.trim();
      valid(content.length <= 2000, 'Reply content must not exceed 2000 characters', 422, 'VALIDATION_ERROR');
      valid(!profanityRe.test(content), 'Reply content violates community guidelines', 422, 'VALIDATION_ERROR');

      const reviewId = decodeURIComponent(match[1]);
      const idemKey = `${actor}:fanpage-reply:${reviewId}:${key}`;
      const fingerprint = JSON.stringify({ fanpageId: replyFanpageId, content });
      const previous = state.fanpageReplyIdempotency[idemKey];
      if (previous) {
        valid(previous.fingerprint === fingerprint, 'Idempotency key reused', 409, 'IDEMPOTENCY_KEY_REUSED');
        return previous.response;
      }

      const reviewTarget = findReviewTarget(reviewId);
      valid(reviewTarget, 'Review not found', 404, 'RESOURCE_NOT_FOUND');
      const fanpage = assertActingFanpageAuthorized(replyFanpageId, actor, { requireVerifiedPlace: true, placeId: reviewTarget.placeId });
      valid(!isBlockedEitherWay(reviewTarget.authorId, actor), 'Cannot reply to blocked user', 403, 'PERMISSION_DENIED');
      const place = state.places.find(item => item.id === reviewTarget.placeId);
      valid(place && (place.recordStatus || 'ACTIVE') === 'ACTIVE', 'Place not found', 404, 'PLACE_NOT_FOUND');
      if (['PERMANENTLY_CLOSED', 'RELOCATED'].includes(place.businessStatus)) {
        valid(false, 'Place is closed', 409, 'PLACE_CLOSED', { businessStatus: place.businessStatus || 'PERMANENTLY_CLOSED' });
      }
      const now = stamp();
      const createdReply = {
        id: id('reply'),
        reviewId: reviewTarget.id,
        placeId: reviewTarget.placeId,
        fanpageId: fanpage.id,
        fanpageName: fanpage.name ?? null,
        official: true,
        content,
        createdAt: now,
        updatedAt: now,
      };
      state.fanpageReviewReplies.push(createdReply);
      state.fanpageReplyIdempotency[idemKey] = { fingerprint, response: createdReply };
      return createdReply;
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)\/verifications$/)) && method === 'POST') {
      return submitVerification(decodeURIComponent(match[1]), body);
    }
    if ((match = path.match(/^\/api\/pages\/([^/]+)$/)) && method === 'GET') {
      return find('fanpages', decodeURIComponent(match[1]));
    }
    if (path === '/api/fanpage-verifications' && method === 'POST') {
      return submitVerification(body.fanpageId, body);
    }
    if (path === '/api/fanpage-verifications/me' && method === 'GET') {
      return page(state.fanpageVerifications.filter(item => item.applicantId === actor), query);
    }
    if (path === '/api/fanpage-verifications' && method === 'GET') {
      valid(isAdmin(actor), 'System ADMIN required', 403);
      const status = query.get('status');
      const items = status
        ? state.fanpageVerifications.filter(item => item.status === status)
        : state.fanpageVerifications;
      return page(items, query);
    }
    if ((match = path.match(/^\/api\/fanpage-verifications\/([^/]+)\/decision$/)) && method === 'POST') {
      valid(isAdmin(actor), 'System ADMIN required', 403);
      const verif = find('fanpageVerifications', decodeURIComponent(match[1]));
      valid(verif.status === 'PENDING', 'Verification is not pending', 409);
      valid(body.action === 'APPROVE' || body.action === 'REJECT', 'Invalid decision action', 400);
      const now = stamp();
      if (body.action === 'REJECT') {
        valid(typeof body.rejectionReason === 'string' && body.rejectionReason.trim().length > 0, 'rejectionReason is required', 400);
        Object.assign(verif, { status: 'REJECTED', rejectionReason: body.rejectionReason.trim(), reviewedBy: actor, reviewedAt: now, updatedAt: now });
        return verif;
      }
      const place = state.places.find(item => item.id === verif.placeId);
      valid(place, 'Place not found', 404);
      valid(place.businessStatus !== 'PERMANENTLY_CLOSED' && place.businessStatus !== 'RELOCATED', 'Place is closed or relocated', 409, 'PLACE_CLOSED');
      const existingOfficial = state.fanpages.find(item => item.verified && item.officialPlaceId === verif.placeId && item.id !== verif.fanpageId);
      if (existingOfficial) {
        Object.assign(verif, {
          status: 'CONFLICT',
          rejectionReason: 'FANPAGE_PLACE_CONFLICT: Place already has an active official fanpage',
          reviewedBy: actor,
          reviewedAt: now,
          updatedAt: now,
        });
        throw Object.assign(new Error('FANPAGE_PLACE_CONFLICT: Place already has an active official fanpage'), { status: 409 });
      }
      const fanpage = find('fanpages', verif.fanpageId);
      Object.assign(fanpage, { verified: true, officialPlaceId: verif.placeId, verifiedAt: now });
      Object.assign(verif, { status: 'APPROVED', reviewedBy: actor, reviewedAt: now, updatedAt: now });
      return verif;
    }
    if ((match = path.match(/^\/api\/fanpage-verifications\/([^/]+)$/)) && method === 'GET') {
      const verif = find('fanpageVerifications', decodeURIComponent(match[1]));
      valid(isAdmin(actor) || verif.applicantId === actor, 'Forbidden', 403);
      return verif;
    }
    if ((match = path.match(/^\/api\/places\/([^/]+)$/)) && method === 'PATCH') {
      valid(isAdmin(actor), 'Admin role required', 403, 'PERMISSION_DENIED');
      const placeId = decodeURIComponent(match[1]);
      const place = state.places.find(item => item.id === placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
      valid(place, 'Place not found', 404, 'RESOURCE_NOT_FOUND');
      valid(place.businessStatus !== 'RELOCATED', 'Relocated Place cannot be modified', 409, 'PLACE_STATE_CONFLICT');
      valid(body && typeof body === 'object' && Object.keys(body).length > 0, 'At least one Place field is required', 400, 'INVALID_REQUEST');
      if (body.name !== undefined) {
        valid(typeof body.name === 'string' && body.name.trim().length > 0 && body.name.trim().length <= 255, 'Invalid Place name', 400, 'INVALID_REQUEST');
      }
      if (body.businessStatus !== undefined) {
        valid(
          ['ACTIVE', 'TEMPORARILY_CLOSED', 'PERMANENTLY_CLOSED'].includes(body.businessStatus),
          'Invalid business status',
          400,
          'INVALID_REQUEST',
        );
      }
      if (body.priceLevel !== undefined && body.priceLevel !== null) {
        valid(typeof body.priceLevel === 'string' && VALID_PRICE_LEVELS.has(body.priceLevel.toUpperCase()), 'Invalid priceLevel', 400, 'INVALID_REQUEST');
      }
      if (body.areaId !== undefined && body.areaId !== null) {
        valid(typeof body.areaId === 'string' && FIXTURE_AREA_IDS.has(body.areaId.trim().toLowerCase()), 'Unknown area ID', 400, 'INVALID_REQUEST');
      }
      if (body.name !== undefined) place.name = body.name.trim();
      if (body.businessStatus !== undefined) place.businessStatus = body.businessStatus;
      if (body.priceLevel !== undefined) place.priceLevel = body.priceLevel === null ? null : body.priceLevel.toUpperCase();
      if (body.areaId !== undefined) {
        place.areaId = body.areaId === null ? null : body.areaId.trim().toLowerCase();
        place.area = place.areaId ? FIXTURE_AREA_BY_ID.get(place.areaId) ?? null : null;
      }
      return placeView(place);
    }
    if ((match = path.match(/^\/api\/places\/([^/]+)\/(relocate|merge)$/)) && method === 'POST') {
      valid(isAdmin(actor), 'Admin role required', 403, 'PERMISSION_DENIED');
      const key = requireIdempotencyKey(headers?.idempotencyKey);
      const placeId = decodeURIComponent(match[1]);
      const op = match[2];
      const cacheKey = `${op}:${placeId}:${key}`;
      if (state.placeChangeIdempotency[cacheKey]) return state.placeChangeIdempotency[cacheKey];
      const place = state.places.find(item => item.id === placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
      valid(place, 'Place not found', 404, 'RESOURCE_NOT_FOUND');
      valid(place.businessStatus !== 'RELOCATED', 'Relocated Place cannot be modified', 409, 'PLACE_STATE_CONFLICT');
      if (op === 'relocate') {
        // post-service takes a flat {address, latitude, longitude} body.
        valid(typeof body?.address === 'string' && body.address.trim().length > 0, 'New address is required', 400, 'INVALID_REQUEST');
        valid(validAxis(body.latitude, 90) && validAxis(body.longitude, 180), 'Valid coordinates required', 400, 'INVALID_REQUEST');
        const newPlace = {
          ...place,
          id: id('place'),
          businessStatus: 'ACTIVE',
          recordStatus: 'ACTIVE',
          location: {
            address: body.address.trim(),
            latitude: normalizeZero(body.latitude),
            longitude: normalizeZero(body.longitude),
          },
          relocatedToPlaceId: null,
          mergedIntoPlaceId: null,
        };
        state.places.push(newPlace);
        place.businessStatus = 'RELOCATED';
        place.relocatedToPlaceId = newPlace.id;
        const result = { sourcePlaceId: place.id, targetPlaceId: newPlace.id, status: 'RELOCATED' };
        state.placeChangeIdempotency[cacheKey] = result;
        return result;
      }
      const targetId = typeof body?.targetId === 'string' ? body.targetId.trim() : '';
      valid(targetId && targetId !== place.id, 'Valid targetId required', 400, 'INVALID_REQUEST');
      valid(body.confirmedSamePhysicalPlace === true, 'confirmedSamePhysicalPlace must be true', 422, 'INVALID_MERGE');
      const targetPlace = state.places.find(item => item.id === targetId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
      valid(targetPlace, 'Target place not found', 404, 'RESOURCE_NOT_FOUND');
      place.recordStatus = 'MERGED';
      place.mergedIntoPlaceId = targetPlace.id;
      const result = { sourcePlaceId: place.id, targetPlaceId: targetPlace.id, status: 'MERGED' };
      state.placeChangeIdempotency[cacheKey] = result;
      return result;
    }
    throw Object.assign(new Error(`Unexpected fixture endpoint: ${method} ${path}`), { status: 404 });
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin), path = url.pathname, method = req.method;
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Idempotency-Key,X-Fanpage-Id'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const reply = (status, data, success = true, code, details) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(success ? { success: true, message: 'OK', ...(data == null ? {} : { data }), timestamp: stamp() } : { success: false, ...(code ? { code } : {}), message: data, ...(details ? { details } : {}), timestamp: stamp() })); };
    let body = {}, entry, mediaBytes;
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk); const raw = Buffer.concat(chunks);
      if (raw.length && req.headers['content-type']?.includes('application/json')) {
        try { body = JSON.parse(raw); }
        catch (error) {
          if (path.startsWith('/api/place-proposals')) {
            state.requests.push({ method, path, query: Object.fromEntries(url.searchParams), headers: { idempotencyKey: req.headers['idempotency-key'] ?? null }, body: {}, malformedJson: true, status: 400 });
            throw Object.assign(new Error('JSON không hợp lệ'), { status: 400, code: 'INVALID_REQUEST' });
          }
          throw error;
        }
      }
      else if (raw.length && req.headers['content-type']?.includes('multipart/form-data')) {
        const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(req.headers['content-type']);
        const parts = raw.toString('latin1').split(`--${boundary?.[1] || boundary?.[2]}`);
        const file = parts.find(part => /name="file"/.test(part)) || '', metadataEnd = file.indexOf('\r\n\r\n');
        const bytes = metadataEnd < 0 ? Buffer.alloc(0) : Buffer.from(file.slice(metadataEnd + 4).replace(/\r\n$/, ''), 'latin1');
        mediaBytes = bytes;
        const contentType = /Content-Type: ([^\r]+)/i.exec(file)?.[1];
        const imageSignature = contentType === 'image/png' ? bytes.subarray(0, 8).equals(png.subarray(0, 8))
          : contentType === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
          : contentType === 'image/gif' ? ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())
          : contentType === 'image/webp' && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
        body = { multipart: true, purpose: url.searchParams.get('purpose') || parts.find(part => /name="purpose"/.test(part))?.split('\r\n\r\n')[1]?.trim(), file: /filename="([^"]*)"/.exec(file)?.[1], contentType, sizeBytes: bytes.length, requestSize: raw.length, imageSignature };
      }
      if (path === '/__test/reset' && method === 'POST') { reset(); reply(200, { reset: true }); return; }
      if (path === '/__test/seed-proposal' && method === 'POST') {
        valid(body?.proposal?.id, 'proposal.id required');
        state.placeProposals = state.placeProposals.filter(item => item.id !== body.proposal.id);
        state.placeProposals.push({ proposerId: own, status: 'PENDING', secondaryCategoryIds: [], imageIds: [], createdAt: stamp(), placeId: null, rejectionReason: null, ...body.proposal });
        reply(200, { seeded: body.proposal.id });
        return;
      }
      if (path === '/__test/seed-place' && method === 'POST') {
        valid(body?.place?.id, 'place.id required');
        state.places = state.places.filter(item => item.id !== body.place.id);
        state.places.push(body.place);
        if (Array.isArray(body.posts)) {
          state.placePosts = state.placePosts.filter(item => item.placeId !== body.place.id);
          state.placePosts.push(...body.posts);
        }
        if (body.rating) state.placeRatings[body.place.id] = body.rating;
        if (body.attributes) state.placeAttributes[body.place.id] = body.attributes;
        if (Array.isArray(body.amenities)) {
          state.placeAmenities[body.place.id] = [
            ...new Set(body.amenities.map(a => String(a).trim().toLowerCase()).filter(Boolean)),
          ];
        } else {
          delete state.placeAmenities[body.place.id];
        }
        reply(200, { seeded: body.place.id });
        return;
      }
      if (path === '/__test/seed-report' && method === 'POST') {
        valid(body?.report?.id, 'report.id required');
        state.reports = state.reports.filter(item => item.id !== body.report.id);
        state.reports.unshift({
          reporterId: 'user-2',
          targetType: 'POST',
          targetId: 'post-1',
          reason: 'SPAM',
          description: null,
          status: 'PENDING',
          reviewedBy: null,
          reviewedAt: null,
          resolutionNote: null,
          createdAt: stamp(),
          ...body.report,
        });
        reply(200, { seeded: body.report.id });
        return;
      }
      if (path === '/__test/fail-next' && method === 'POST') {
        valid(body.path && body.method, 'path and method required');
        if (body.phase === 'after-write') {
          valid(body.method.toUpperCase() === 'POST' && (body.path === '/api/place-proposals' || /^\/api\/place-proposals\/[^/]+\/decision$/.test(body.path)), 'after-write hook is proposal create/decision-only');
          valid(['drop', 'status', 'invalid-json'].includes(body.response), 'Invalid after-write response');
          valid(body.delayMs === undefined || Number.isInteger(body.delayMs) && body.delayMs >= 0 && body.delayMs <= 2000, 'delayMs must be 0..2000');
          valid(body.status === undefined || Number.isInteger(body.status) && body.status >= 500 && body.status <= 599, 'after-write status must be 5xx');
        }
        failures.push({ ...body, method: body.method.toUpperCase() }); reply(200, { armed: true }); return;
      }
      if (path === '/__test/replay-message' && method === 'POST') {
        const message = find('messages', body.id), conversation = find('conversations', message.conversationId);
        for (const client of sockets) if (conversation.participantIds.includes(client.actor)) for (const [subscription, destination] of client.subscriptions) if (destination === '/user/queue/messages') frame(client, 'MESSAGE', { subscription, destination, 'message-id': message.id, 'content-type': 'application/json' }, JSON.stringify(message));
        state.wsEvents.push({ event: 'replayed', messageId: message.id, at: stamp() }); reply(200, { replayed: message.id }); return;
      }
      if (path === '/__test/drop-ws' && method === 'POST') {
        const targetActor = body?.actor ? String(body.actor) : null;
        let closed = 0;
        for (const client of [...sockets]) {
          if (client.endpoint === '/ws/websocket' && (!targetActor || client.actor === targetActor)) {
            client.close(1012, 'Simulated WS drop');
            closed += 1;
          }
        }
        state.wsEvents.push({ event: 'dropped', actor: targetActor, closed, at: stamp() });
        reply(200, { closed });
        return;
      }
      if (path === '/__test/state' && method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(state)); return; }
      if (path.startsWith('/media/') && method === 'GET') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(png); return; }
      entry = {
        method,
        path,
        query: Object.fromEntries(url.searchParams),
        queryAll: Object.fromEntries([...new Set(url.searchParams.keys())].map(k => [k, url.searchParams.getAll(k)])),
        headers: { idempotencyKey: req.headers['idempotency-key'] ?? null },
        body,
        status: 0,
      }; state.requests.push(entry);
      const failIndex = failures.findIndex(f => f.method === method && f.path === path);
      const failure = failIndex === -1 ? null : failures.splice(failIndex, 1)[0];
      if (failure && failure.phase !== 'after-write') throw Object.assign(new Error(failure.message || 'Lỗi backend kiểm thử'), { status: failure.status || 500 });
      if (path === '/api/auth/password-reset/request' && method === 'POST') {
        if (fixturePasswords.has(body.email) && !resetRequests.has(body.email)) resetRequests.set(body.email, { attempts: 0, used: false });
        entry.status = 202; reply(202, null); return;
      }
      if (path === '/api/auth/password-reset/confirm' && method === 'POST') {
        const otp = resetRequests.get(body.email);
        valid(otp && !otp.used, 'OTP không hợp lệ');
        valid(otp.attempts < 5, 'OTP không hợp lệ', 429);
        if (body.otp !== '246810') { otp.attempts++; valid(false, 'OTP không hợp lệ', otp.attempts >= 5 ? 429 : 400); }
        fixturePasswords.set(body.email, body.newPassword); otp.used = true;
        entry.status = 200; reply(200, null); return;
      }
      if (path === '/api/auth/password/change' && method === 'POST') {
        const caller = req.headers.authorization?.replace(/^Bearer /, '');
        const account = accounts.find(item => `access-${item.id}` === caller);
        valid(account, 'Missing or invalid access token', 401);
        valid(typeof body?.newPassword === 'string' && body.newPassword.length >= 8, 'Mật khẩu cần ít nhất 8 ký tự và tối đa 72 byte UTF-8');
        valid(body.currentPassword === fixturePasswords.get(account.email), 'Mật khẩu hiện tại không đúng');
        valid(body.newPassword !== body.currentPassword, 'Mật khẩu mới phải khác mật khẩu hiện tại');
        fixturePasswords.set(account.email, body.newPassword);
        entry.status = 200; reply(200, { accountId: account.id, email: account.email, accessToken: caller, refreshToken: `refresh-${account.id}` }); return;
      }
      if (path === '/api/auth/login' && method === 'POST') {
        const account = accounts.find(item => item.email === body?.email);
        valid(account && body.password === fixturePasswords.get(account.email), 'Email hoặc mật khẩu không đúng', 401);
        valid((state.accountStatuses[account.id] || 'ACTIVE') !== 'BANNED', 'Tài khoản đã bị khóa', 403, 'ACCOUNT_BANNED');
        entry.status = 200; reply(200, { accountId: account.id, email: account.email, accessToken: `access-${account.id}`, refreshToken: `refresh-${account.id}` }); return;
      }
      if (path === '/api/auth/refresh' && method === 'POST') {
        valid(refreshTokens.includes(body?.refreshToken), 'Invalid refresh token', 401);
        const refreshedId = body.refreshToken.replace('refresh-', '');
        valid((state.accountStatuses[refreshedId] || 'ACTIVE') !== 'BANNED', 'Tài khoản đã bị khóa', 403, 'ACCOUNT_BANNED');
        entry.status = 200; reply(200, { accessToken: `access-${refreshedId}` }); return;
      }
      const resolveOptionalActor = () => {
        if (!req.headers.authorization) return null;
        const optToken = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1];
        valid(accessTokens.includes(optToken), 'Missing or invalid access token', 401, 'UNAUTHENTICATED');
        return optToken.replace('access-', '');
      };
      if (path === '/api/chatbot/messages' && method === 'POST') {
        entry.actor = resolveOptionalActor();
        valid(entry.actor, 'Missing access token', 401);
        valid(typeof body.message === 'string' && Array.isArray(body.history), 'Invalid chatbot message');
        const places = [
          { placeId: 'assistant-cafe-a', name: 'Cà phê Thư Viện', link: '/places/assistant-cafe-a', rating: 4.7,
            reviewCount: 12, categoryId: 'cafe', area: { id: 'thu-duc', name: 'Thủ Đức' },
            attributes: [{ attributeId: 'quiet-space', name: 'Không gian yên tĩnh', averageScore: 4.5 }] },
          { placeId: 'assistant-cafe-b', name: 'Góc Sách', link: '/places/assistant-cafe-b', rating: 4.5,
            reviewCount: 8, categoryId: 'cafe', attributes: [] },
        ];
        entry.status = 200;
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'private, no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
        const emit = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        emit('status', { message: 'Đang tìm quán...' });
        // Leave the stream open between phases so the browser can observe progress and stop it.
        let timer = setTimeout(() => {
          emit('places', { places });
          emit('places', { places: [places[0]] });
          emit('comparison', { places });
          emit('delta', { text: '**Gợi ý** ' });
          timer = setTimeout(() => {
            emit('delta', { text: '[Cà phê Thư Viện](/places/assistant-cafe-a).' });
            emit('done', { usage: { promptTokens: 3, completionTokens: 5, totalTokens: 8 } });
            res.end();
          }, 500);
        }, 1600);
        res.once('close', () => clearTimeout(timer));
        return;
      }
      if (method === 'GET' && path === '/api/areas') {
        entry.actor = resolveOptionalActor();
        entry.status = 200;
        reply(200, FIXTURE_AREAS);
        return;
      }
      if (method === 'GET' && path === '/api/amenities') {
        entry.actor = resolveOptionalActor();
        entry.status = 200;
        reply(200, FIXTURE_AMENITIES);
        return;
      }
      if (method === 'GET' && /^\/api\/places\/([^/]+)\/fanpage-profile$/.test(path)) {
        entry.actor = resolveOptionalActor();
        const placeId = decodeURIComponent(path.match(/^\/api\/places\/([^/]+)\/fanpage-profile$/)[1]);
        const place = state.places.find(item => item.id === placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
        valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
        const fanpage = state.fanpages.find(item => item.verified && item.officialPlaceId === place.id);
        valid(fanpage, 'Official Fanpage profile not found', 404, 'FANPAGE_PROFILE_NOT_FOUND');
        entry.status = 200;
        reply(200, buildFanpagePlaceProfileDto(fanpage));
        return;
      }
      if (method === 'GET' && /^\/api\/pages\/([^/]+)\/place-profile$/.test(path)) {
        entry.actor = resolveOptionalActor();
        const pageId = decodeURIComponent(path.match(/^\/api\/pages\/([^/]+)\/place-profile$/)[1]);
        const fanpage = find('fanpages', pageId);
        valid(fanpage.verified && fanpage.officialPlaceId, 'Official Fanpage profile not found', 404, 'FANPAGE_PROFILE_NOT_FOUND');
        entry.status = 200;
        reply(200, buildFanpagePlaceProfileDto(fanpage));
        return;
      }
      if (method === 'GET' && /^\/api\/pages\/([^/]+)\/promotions$/.test(path)) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        const pageId = decodeURIComponent(path.match(/^\/api\/pages\/([^/]+)\/promotions$/)[1]);
        const fanpage = find('fanpages', pageId);
        const typeFilter = url.searchParams.get('type');
        const statusFilter = url.searchParams.get('status');
        const privileged = Boolean(actor) && (isAdmin(actor) || isFanpageManager(pageId, actor));
        const follower = Boolean(actor) && isFanpageFollower(pageId, actor);
        if (!privileged && statusFilter && statusFilter !== 'ACTIVE') {
          valid(false, 'Permission denied', 403, 'PERMISSION_DENIED');
        }
        if (!fanpage.verified || !fanpage.officialPlaceId) {
          if (actor && isFanpageManager(pageId, actor)) {
            valid(false, 'Fanpage not verified', 403, 'FANPAGE_NOT_VERIFIED');
          }
          entry.status = 200;
          reply(200, page([], url.searchParams));
          return;
        }
        const nowMs = Date.now();
        const items = state.fanpagePromotions
          .filter(item => item.fanpageId === pageId)
          .filter(item => !typeFilter || item.type === typeFilter)
          .map(item => projectPromotion(item, { privileged, authenticated: Boolean(actor), nowMs }))
          .filter(item => (privileged ? !statusFilter || item.status === statusFilter : item.status === 'ACTIVE' && (item.audience === 'PUBLIC' || follower)));
        entry.status = 200;
        reply(200, page(items, url.searchParams));
        return;
      }
      if (method === 'GET' && /^\/api\/places\/([^/]+)\/promotions$/.test(path)) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        const placeId = decodeURIComponent(path.match(/^\/api\/places\/([^/]+)\/promotions$/)[1]);
        const place = state.places.find(item => item.id === placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
        valid(place, 'Place not found', 404, 'PLACE_NOT_FOUND');
        const fanpage = state.fanpages.find(item => item.verified && item.officialPlaceId === place.id);
        if (!fanpage || ['PERMANENTLY_CLOSED', 'RELOCATED'].includes(place.businessStatus)) {
          entry.status = 200;
          reply(200, page([], url.searchParams));
          return;
        }
        const typeFilter = url.searchParams.get('type');
        const privileged = Boolean(actor) && (isAdmin(actor) || isFanpageManager(fanpage.id, actor));
        const follower = Boolean(actor) && isFanpageFollower(fanpage.id, actor);
        const nowMs = Date.now();
        const items = state.fanpagePromotions
          .filter(item => item.fanpageId === fanpage.id && item.placeId === place.id)
          .filter(item => !typeFilter || item.type === typeFilter)
          .map(item => projectPromotion(item, { privileged, authenticated: Boolean(actor), nowMs }))
          .filter(item => item.status === 'ACTIVE' && (privileged || item.audience === 'PUBLIC' || follower));
        entry.status = 200;
        reply(200, page(items, url.searchParams));
        return;
      }
      if (method === 'GET' && /^\/api\/promotions\/([^/]+)$/.test(path)) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        const promoId = decodeURIComponent(path.match(/^\/api\/promotions\/([^/]+)$/)[1]);
        const promo = state.fanpagePromotions.find(item => item.id === promoId);
        valid(promo, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
        const fanpage = state.fanpages.find(item => item.id === promo.fanpageId);
        valid(fanpage, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
        const privileged = Boolean(actor) && (isAdmin(actor) || isFanpageManager(fanpage.id, actor));
        const follower = Boolean(actor) && isFanpageFollower(fanpage.id, actor);
        const projected = projectPromotion(promo, { privileged, authenticated: Boolean(actor) });
        if (!privileged) {
          valid(fanpage.verified && fanpage.officialPlaceId === promo.placeId && projected.status === 'ACTIVE', 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
          valid(projected.audience === 'PUBLIC' || follower, 'Promotion not found', 404, 'PROMOTION_NOT_FOUND');
        }
        entry.status = 200;
        reply(200, projected);
        return;
      }
      if (method === 'GET' && /^\/api\/reviews\/([^/]+)\/fanpage-replies$/.test(path)) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        const reviewId = decodeURIComponent(path.match(/^\/api\/reviews\/([^/]+)\/fanpage-replies$/)[1]);
        const reviewTarget = findReviewTarget(reviewId);
        valid(reviewTarget && reviewTarget.placeId, 'Review not found', 404, 'RESOURCE_NOT_FOUND');
        const place = state.places.find(item => item.id === reviewTarget.placeId);
        valid(place && (place.recordStatus || 'ACTIVE') === 'ACTIVE', 'Place not found', 404, 'PLACE_NOT_FOUND');
        valid(!actor || !isBlockedEitherWay(reviewTarget.authorId, actor), 'Review not found', 404, 'RESOURCE_NOT_FOUND');
        entry.status = 200;
        reply(200, repliesForReview(reviewId));
        return;
      }
      if (method === 'GET' && /^\/api\/reviews\/([^/]+)\/rating-summary$/.test(path)) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        const fpCtx = parseOptionalFanpageContext({ query: url.searchParams, headerFanpageId: req.headers['x-fanpage-id'] });
        if (fpCtx) valid(Boolean(actor), 'Missing or invalid access token', 401, 'UNAUTHENTICATED');
        const reviewId = decodeURIComponent(path.match(/^\/api\/reviews\/([^/]+)\/rating-summary$/)[1]);
        const reviewTarget = findReviewTarget(reviewId);
        valid(reviewTarget, 'Review not found', 404, 'RESOURCE_NOT_FOUND');
        valid(!actor || !isBlockedEitherWay(reviewTarget.authorId, actor), 'Review not found', 404, 'RESOURCE_NOT_FOUND');
        if (fpCtx) {
          assertActingFanpageAuthorized(fpCtx, actor, { requireVerifiedPlace: true, placeId: reviewTarget.placeId });
        } else {
          const readable =
            reviewTarget.visibility === 'PUBLIC' ||
            (actor && (actor === reviewTarget.authorId || friends(actor).includes(reviewTarget.authorId)));
          valid(readable, 'Review not found', 404, 'RESOURCE_NOT_FOUND');
        }
        entry.status = 200;
        res.setHeader('Cache-Control', 'no-store, private');
        reply(200, reviewScoringSummary(reviewTarget, fpCtx ? null : actor));
        return;
      }
      if (method === 'GET' && (path === '/api/places' || /^\/api\/places\/[^/]+(?:\/(rating|posts|attributes))?$/.test(path))) {
        const actor = resolveOptionalActor();
        entry.actor = actor;
        if (path === '/api/places') {
          const supported = new Set(['q', 'categoryId', 'minRating', 'page', 'size', 'attributeIds', 'amenityIds', 'priceLevels', 'areaIds', 'minPriceLevel', 'maxPriceLevel', 'areaId']);
          for (const key of url.searchParams.keys()) {
            valid(supported.has(key), 'Unsupported Place filter', 400, 'INVALID_REQUEST');
          }
          for (const single of ['q', 'categoryId', 'minRating', 'page', 'size', 'minPriceLevel', 'maxPriceLevel', 'areaId']) {
            valid(url.searchParams.getAll(single).length <= 1, `Duplicate Place parameter: ${single}`, 400, 'INVALID_REQUEST');
          }
          const parsePlaceFilterIds = (name, validSet, transform, enforceRawTokenLimit = false) => {
            if (!url.searchParams.has(name)) return [];
            const rawValues = url.searchParams.getAll(name);
            valid(rawValues.length > 0, `Invalid ${name}`, 400, 'INVALID_REQUEST');
            const ids = new Set();
            let rawTokenCount = 0;
            for (const raw of rawValues) {
              valid(typeof raw === 'string' && raw.trim().length > 0, `Invalid ${name}`, 400, 'INVALID_REQUEST');
              for (const segment of raw.split(',')) {
                const token = segment.trim();
                valid(token.length > 0 && token.length <= 255, `Invalid ${name}`, 400, 'INVALID_REQUEST');
                rawTokenCount += 1;
                if (enforceRawTokenLimit) valid(rawTokenCount <= 20, `Too many ${name}`, 400, 'INVALID_REQUEST');
                ids.add(transform ? transform(token) : token);
              }
            }
            valid(ids.size <= 20, `Too many ${name}`, 400, 'INVALID_REQUEST');
            for (const itemId of ids) {
              valid(validSet.has(itemId), `Unknown ${name}: ${itemId}`, 400, 'INVALID_REQUEST');
            }
            return [...ids];
          };
          const attributeIds = parsePlaceFilterIds('attributeIds', new Set(Object.keys(ATTRIBUTE_LABELS)), null, false);
          const amenityIds = parsePlaceFilterIds('amenityIds', CANONICAL_AMENITY_IDS, t => t.toLowerCase(), false);
          const priceLevels = parsePlaceFilterIds('priceLevels', VALID_PRICE_LEVELS, t => t.toUpperCase(), true);
          const areaIds = parsePlaceFilterIds('areaIds', FIXTURE_AREA_IDS, t => t.toLowerCase(), true);
          // post-service form: an inclusive 1..4 price range and one areaId.
          const priceRank = name => {
            if (!url.searchParams.has(name)) return null;
            const raw = url.searchParams.get(name).trim();
            valid(/^[1-4]$/.test(raw), `Invalid ${name}`, 400, 'INVALID_REQUEST');
            return Number(raw);
          };
          const minPrice = priceRank('minPriceLevel'), maxPrice = priceRank('maxPriceLevel');
          if (url.searchParams.has('areaId')) {
            const single = url.searchParams.get('areaId').trim().toLowerCase();
            valid(FIXTURE_AREA_IDS.has(single), 'Unknown areaId', 400, 'INVALID_REQUEST');
            areaIds.push(single);
          }
          if (url.searchParams.has('page')) {
            const rawPage = url.searchParams.get('page').trim();
            valid(/^-?\d+$/.test(rawPage) && Number(rawPage) >= 0, 'Invalid page', 400, 'INVALID_REQUEST');
          }
          if (url.searchParams.has('size')) {
            const rawSize = url.searchParams.get('size').trim();
            valid(/^-?\d+$/.test(rawSize) && Number(rawSize) >= 1 && Number(rawSize) <= 100, 'Invalid size', 400, 'INVALID_REQUEST');
          }
          let categoryId = null;
          if (url.searchParams.has('categoryId')) {
            categoryId = url.searchParams.get('categoryId');
            valid(categoryId.trim().length > 0 && categoryId.length <= 255, 'Invalid category ID', 400, 'INVALID_REQUEST');
          }
          let minRating = null;
          if (url.searchParams.has('minRating')) {
            const rawMin = url.searchParams.get('minRating').trim();
            valid(rawMin.length > 0, 'Invalid minRating', 400, 'INVALID_REQUEST');
            minRating = Number(rawMin);
            valid(Number.isFinite(minRating) && minRating >= 1 && minRating <= 5, 'Invalid minRating', 400, 'INVALID_REQUEST');
          }
          const qRaw = url.searchParams.get('q');
          valid(qRaw === null || [...qRaw].length <= 200, 'Invalid Place search parameters', 400, 'INVALID_REQUEST');
          const keywords = extractPlaceKeywords(qRaw);
          const foldedKeywords = keywords.map(foldVietnamese);
          const phrase = foldedKeywords.length ? foldVietnamese(keywords.join(' ')) : '';

          const matches = state.places
            .filter(item => (item.recordStatus || 'ACTIVE') === 'ACTIVE')
            .map(item => {
              const view = placeView(item);
              const foldedName = foldVietnamese(item.name);
              const foldedAddress = foldVietnamese(view.location.address ?? '');
              return { item, view, foldedName, foldedAddress };
            })
            .filter(({ item, view, foldedName, foldedAddress }) => {
              if (categoryId !== null && item.primaryCategoryId !== categoryId && !(item.secondaryCategoryIds || []).includes(categoryId)) {
                return false;
              }
              if (minRating !== null && (view.rating === null || view.rating < minRating)) {
                return false;
              }
              if (foldedKeywords.length) {
                const haystack = `${foldedName} ${foldedAddress}`;
                if (!foldedKeywords.every(kw => haystack.includes(kw))) return false;
              }
              if (attributeIds.length) {
                const advIds = new Set(computePlaceAttributes(item.id, true).advantages.map(a => a.attributeId));
                if (!attributeIds.every(attrId => advIds.has(attrId))) return false;
              }
              if (amenityIds.length) {
                const declared = new Set(state.placeAmenities[item.id] || []);
                if (!amenityIds.every(amenId => declared.has(amenId))) return false;
              }
              if (priceLevels.length && !priceLevels.includes(view.priceLevel)) {
                return false;
              }
              if (minPrice !== null || maxPrice !== null) {
                const rank = [...VALID_PRICE_LEVELS].indexOf(view.priceLevel) + 1;
                if (rank === 0 || rank < (minPrice ?? 1) || rank > (maxPrice ?? 4)) return false;
              }
              if (areaIds.length && (!view.area || !areaIds.includes(view.area.id))) {
                return false;
              }
              return true;
            });

          const rank = entryItem => {
            if (entryItem.foldedName === phrase) return 0;
            if (entryItem.foldedName.startsWith(phrase)) return 1;
            if (entryItem.foldedName.includes(phrase)) return 2;
            if (entryItem.foldedAddress.includes(phrase)) return 3;
            return 4;
          };
          matches.sort((a, b) => {
            if (foldedKeywords.length) {
              const rankDiff = rank(a) - rank(b);
              if (rankDiff !== 0) return rankDiff;
            } else if (minRating !== null) {
              const ratingDiff = (b.view.rating ?? -1) - (a.view.rating ?? -1);
              if (ratingDiff !== 0) return ratingDiff;
            }
            return compareStrings(a.item.name.toLowerCase(), b.item.name.toLowerCase()) || compareStrings(a.item.id, b.item.id);
          });

          entry.status = 200;
          reply(200, page(matches.map(m => m.view), url.searchParams));
          return;
        }
        const placeMatch = path.match(/^\/api\/places\/([^/]+)(?:\/(rating|posts|attributes))?$/);
        let placeId;
        try { placeId = decodeURIComponent(placeMatch[1]); } catch { placeId = placeMatch[1]; }
        const place = state.places.find(item => item.id === placeId && (item.recordStatus || 'ACTIVE') === 'ACTIVE');
        valid(place, 'Không tìm thấy địa điểm', 404, 'PLACE_NOT_FOUND');
        let data;
        if (!placeMatch[2]) data = placeView(place);
        else if (placeMatch[2] === 'rating') data = computePlaceRating(placeId);
        else if (placeMatch[2] === 'attributes') {
          const expandedParam = url.searchParams.get('expanded');
          valid(
            expandedParam === null || expandedParam === 'true' || expandedParam === 'false',
            'Invalid expanded parameter',
            400,
            'INVALID_REQUEST',
          );
          data = computePlaceAttributes(placeId, expandedParam === 'true');
        } else {
          const fpCtx = parseOptionalFanpageContext({ query: url.searchParams, headerFanpageId: req.headers['x-fanpage-id'] });
          const actingFanpage = fpCtx
            ? assertActingFanpageAuthorized(fpCtx, actor, { requireVerifiedPlace: true, placeId })
            : null;
          const visiblePosts = state.placePosts
            .filter(item => item.placeId === placeId)
            .map(item => placePostView(item, actor, actingFanpage))
            .filter(Boolean);
          data = page(visiblePosts, url.searchParams);
        }
        entry.status = 200;
        reply(200, data);
        return;
      }
      if (method === 'GET' && !req.headers.authorization && /^\/api\/posts\/([^/]+)$/.test(path) && !['/api/posts/batch', '/api/posts/search'].includes(path)) {
        const fpCtx = parseOptionalFanpageContext({ query: url.searchParams, headerFanpageId: req.headers['x-fanpage-id'] });
        valid(!fpCtx, 'Missing or invalid access token', 401, 'UNAUTHENTICATED');
        const postId = path.slice('/api/posts/'.length);
        if (state.pendingPlacePosts.some(item => item.postId === postId)) {
          entry.actor = null;
          valid(false, 'Post not found', 404, 'RESOURCE_NOT_FOUND');
        }
        const post = state.posts.find(item => item.id === postId);
        if (post && post.postType !== undefined) {
          entry.actor = null;
          valid(post.privacy === 'PUBLIC', 'Post not found', 404, 'RESOURCE_NOT_FOUND');
          const view = postFullView(post);
          view.permissions = { canViewAuthor: true, canReact: false, canComment: false, canRate: false };
          entry.status = 200;
          reply(200, view);
          return;
        }
      }
      const token = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1]; valid(accessTokens.includes(token), 'Missing or invalid access token', 401, path.startsWith('/api/place-proposals') ? 'UNAUTHENTICATED' : undefined);
      const actor = token.replace('access-', '');
      if (/^\/api\/media\/[^/]+\/content\/[^/]+$/.test(path) && method === 'GET') {
        const upload = state.uploads.find(item => item.url === path); valid(upload, 'Media not found', 404);
        const linked = state.posts.filter(post => post.mediaUrls.includes(path));
        valid(upload.ownerId === actor && !linked.length || linked.some(post => canViewPost(post, actor)) || canViewProposalMedia(upload.id, actor) || canViewPlaceCoverMedia(upload.url, actor), 'Media is not visible to this account', 403);
        entry.status = 200; entry.actor = actor;
        res.writeHead(200, { 'Content-Type': upload.contentType, 'Cache-Control': 'private, no-store' }); res.end(png); return;
      }
      if (path === '/api/auth/logout' && method === 'POST') { entry.status = 200; reply(200, null); return; }
      const data = await dispatch(method, path, url.searchParams, body, actor, mediaBytes, {
        idempotencyKey: req.headers['idempotency-key'],
        xFanpageId: req.headers['x-fanpage-id'],
        fanpageId: req.headers['x-fanpage-id'],
      });
      if (failure?.phase === 'after-write') {
        entry.committed = true; entry.response = failure.response;
        if (failure.delayMs) await new Promise(resolve => setTimeout(resolve, failure.delayMs));
        if (failure.response === 'drop') { entry.status = 0; res.destroy(); return; }
        if (failure.response === 'invalid-json') { entry.status = 200; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('invalid JSON'); return; }
        entry.status = failure.status || 502; reply(entry.status, failure.message || 'Write committed; response failed', false); return;
      }
      entry.status = (createdResponses.has(data) || method === 'POST' && (
        ['/api/posts', '/api/comments', '/api/chat/conversations', '/api/moderation/reports', '/api/place-proposals', '/api/pages', '/api/fanpage-verifications'].includes(path) ||
        /^\/api\/pages\/[^/]+\/(follow|verifications)$/.test(path) ||
        /^\/api\/reviews\/[^/]+\/fanpage-reply$/.test(path)
      )) ? 201 : 200;
      if (/^\/api\/users\/[^/]+\/friend-ids$/.test(path)) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); } else reply(entry.status, data);
    } catch (error) { if (entry) entry.status = error.status || 500; reply(error.status || 500, error.message, false, error.code, error.details); }
  });
  const ws = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    // api-gateway takes the JWT from the `auth.<jwt>` subprotocol; the query form stays for the raw-socket checks.
    const url = new URL(req.url, origin), protocolToken = /(?:^|,\s*)auth\.([^,\s]+)/.exec(req.headers['sec-websocket-protocol'] || '')?.[1];
    const token = protocolToken ?? url.searchParams.get('token');
    state.wsEvents.push({ event: 'upgrade', endpoint: url.pathname, tokenValid: accessTokens.includes(token), at: stamp() });
    if (!['/ws/websocket', '/ws-notifications/websocket'].includes(url.pathname) || !accessTokens.includes(token)) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
    ws.handleUpgrade(req, socket, head, client => { client.actor = token.replace('access-', ''); client.endpoint = url.pathname; ws.emit('connection', client, req); });
  });
  function frame(socket, command, headers = {}, body = '') { socket.send(`${command}\n${Object.entries(headers).map(([k, v]) => `${k}:${v}`).join('\n')}\n\n${body}\0`); }
  ws.on('connection', socket => {
    sockets.add(socket); socket.subscriptions = new Map(); let buffer = '';
    state.wsEvents.push({ event: 'connected', actor: socket.actor, endpoint: socket.endpoint, at: stamp() });
    socket.on('close', (code, reason) => { sockets.delete(socket); state.wsEvents.push({ event: 'closed', actor: socket.actor, endpoint: socket.endpoint, code, reason: reason.toString(), at: stamp() }); });
    socket.on('error', error => state.wsEvents.push({ event: 'error', actor: socket.actor, endpoint: socket.endpoint, message: error.message, at: stamp() }));
    socket.on('message', data => {
      buffer += data.toString(); let end;
      while ((end = buffer.indexOf('\0')) !== -1) {
        const text = buffer.slice(0, end).replace(/^\n+/, '').replace(/\r\n/g, '\n'); buffer = buffer.slice(end + 1); if (!text.trim()) continue;
        const [headerText, ...bodyParts] = text.split('\n\n'), lines = headerText.split('\n'), command = lines.shift();
        const headers = Object.fromEntries(lines.map(line => { const colon = line.indexOf(':'); return [line.slice(0, colon), line.slice(colon + 1)]; }));
        state.wsEvents.push({ event: 'frame', actor: socket.actor, endpoint: socket.endpoint, command, destination: headers.destination, at: stamp() });
        try {
          if (command === 'CONNECT' || command === 'STOMP') frame(socket, 'CONNECTED', { version: '1.2', 'heart-beat': '0,0', session: id('session') });
          else if (command === 'SUBSCRIBE') {
            const allowedSubs = socket.endpoint.startsWith('/ws-notifications')
              ? ['/user/queue/notifications']
              : ['/user/queue/messages', '/user/queue/errors', '/user/queue/chat-requests', '/user/queue/read-receipts'];
            valid(Boolean(headers.id), 'Missing subscription id');
            valid(allowedSubs.includes(headers.destination), 'Unsupported subscription');
            valid(![...socket.subscriptions.values()].includes(headers.destination), 'Duplicate destination subscription');
            valid(socket.subscriptions.size < 5, 'Too many active subscriptions');
            socket.subscriptions.set(headers.id, headers.destination);
          }
          else if (command === 'UNSUBSCRIBE') socket.subscriptions.delete(headers.id);
          else if (command === 'DISCONNECT') { if (headers.receipt) frame(socket, 'RECEIPT', { 'receipt-id': headers.receipt }); socket.close(); continue; }
          else if (command === 'SEND') {
            if (socket.endpoint !== '/ws/websocket' || headers.destination !== '/app/chat.send') {
              throw Object.assign(new Error('Unsupported SEND'), { status: 400, forcedStompError: true });
            }
            const body = JSON.parse(bodyParts.join('\n\n')), entry = { method: 'STOMP', path: headers.destination, query: {}, body, status: 200 }; state.requests.push(entry);
            const failIndex = failures.findIndex(f => ['STOMP', 'SEND'].includes(f.method) && f.path === headers.destination);
            if (failIndex !== -1) {
              const failure = failures.splice(failIndex, 1)[0];
              entry.status = failure.status || 500;
              throw Object.assign(new Error(failure.message || 'Lỗi gửi tin kiểm thử'), { status: entry.status, forcedStompError: true });
            }
            const conversation = find('conversations', body.conversationId);
            const isMgr = Boolean(conversation.fanpageId && isFanpageManager(conversation.fanpageId, socket.actor));
            const isParticipant = conversation.participantIds.includes(socket.actor);
            if (conversation.fanpageId) {
              valid(isParticipant || isMgr, 'Not a participant of this conversation', 403);
              const fp = state.fanpages.find(p => p.id === conversation.fanpageId);
              valid(fp && isOfficialFanpage(fp), 'Fanpage is no longer official for messaging', 403, 'FANPAGE_CHAT_NOT_ALLOWED');
              const custId = parseFanpageDm(conversation.id)?.recipientId || conversation.participantIds[0];
              valid(!isBlockedEitherWay(isMgr ? socket.actor : fp.ownerId, custId), 'Không thể gửi tin nhắn: đang có chặn giữa hai bên', 403, 'BLOCKED');
            } else if (conversation.type === 'PRIVATE') {
              valid(isParticipant, 'Not a participant', 403);
              const other = conversation.participantIds.find(uid => uid !== socket.actor);
              valid(!isBlockedEitherWay(socket.actor, other), 'Không thể gửi tin nhắn: đang có chặn giữa hai bên', 403, 'BLOCKED');
              valid(friends(socket.actor).includes(other) || hasAcceptedPersonalRequest(socket.actor, other), 'Cần gửi yêu cầu tin nhắn trước khi trò chuyện với người lạ', 403, 'CHAT_REQUEST_REQUIRED');
            } else {
              valid(isParticipant, 'Not a participant', 403);
            }
            valid(body.content?.trim() || body.mediaUrl, 'Text or attachment required', 400, 'INVALID_REQUEST');
            const senderId = isMgr ? conversation.fanpageId : socket.actor;
            const message = { id: id('message'), conversationId: conversation.id, senderId, content: body.content || null, mediaUrl: body.mediaUrl || null, storyReplyId: null, storyReplyPreviewUrl: null, sentAt: stamp(), readBy: [], deleted: false };
            state.messages.push(message); conversation.lastMessagePreview = message.content?.slice(0, 100) || 'Đã gửi tệp đính kèm'; conversation.lastMessageAt = message.sentAt;
            const recipients = conversation.fanpageId
              ? new Set([...conversation.participantIds, ...fanpageManagers(conversation.fanpageId)])
              : new Set(conversation.participantIds);
            for (const client of sockets) if (client.endpoint === '/ws/websocket' && recipients.has(client.actor)) for (const [subscription, destination] of client.subscriptions) if (destination === '/user/queue/messages') frame(client, 'MESSAGE', { subscription, destination, 'message-id': message.id, 'content-type': 'application/json' }, JSON.stringify(message));
          } else throw Object.assign(new Error(`Unsupported STOMP ${command}`), { forcedStompError: true });
          if (headers.receipt) frame(socket, 'RECEIPT', { 'receipt-id': headers.receipt });
        } catch (error) {
          state.wsEvents.push({ event: 'rejected', actor: socket.actor, endpoint: socket.endpoint, message: error.message, code: error.code ?? null, at: stamp() });
          const errSub = [...socket.subscriptions.entries()].find(([, dest]) => dest === '/user/queue/errors');
          if (!error.forcedStompError && command === 'SEND' && errSub) {
            let parsed = {};
            try { parsed = JSON.parse(bodyParts.join('\n\n')); } catch {}
            const payload = {
              conversationId: typeof parsed.conversationId === 'string' ? parsed.conversationId : '',
              clientMessageId: typeof parsed.clientMessageId === 'string' ? parsed.clientMessageId : null,
              status: error.status || 400,
              code: error.code ?? null,
              message: error.message,
            };
            frame(socket, 'MESSAGE', { subscription: errSub[0], destination: '/user/queue/errors', 'message-id': id('err'), 'content-type': 'application/json' }, JSON.stringify(payload));
            continue;
          }
          frame(socket, 'ERROR', { message: error.message, ...(headers.receipt ? { 'receipt-id': headers.receipt } : {}) }, error.message);
        }
      }
    });
  });
  return { server, get state() { return state; }, reset, listen: () => new Promise(resolve => server.listen(port, host, resolve)), close: () => new Promise(resolve => { for (const socket of sockets) socket.terminate(); ws.close(); server.closeAllConnections(); server.close(resolve); }) };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const fixture = createFixture(); await fixture.listen();
  console.log(`Backend fixture listening on http://127.0.0.1:${process.env.FIXTURE_PORT || 3399} (test contracts, not live Java)`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => fixture.close().then(() => process.exit(0)));
}
