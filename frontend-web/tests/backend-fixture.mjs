/** Test-only HTTP/STOMP fixture mirroring Java contracts. This is not a live Java backend. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { WebSocketServer } = require('next/dist/compiled/ws');
const stamp = () => new Date().toISOString();
const own = 'user-1';
const images = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const videos = ['video/mp4', 'video/webm', 'video/quicktime'];
const chatFiles = ['audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/x-wav', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip', 'application/x-zip-compressed', 'text/plain'];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const fixtureCategories = [
  { id: 'cafe', name: 'Café' },
  { id: 'fashion-store', name: 'Fashion Store' },
  { id: 'restaurant-food', name: 'Restaurant/Food' },
];
const fixtureCategoryAttributes = {
  cafe: [
    { id: 'drink-quality', name: 'Chất lượng đồ uống' },
    { id: 'quiet-space', name: 'Không gian yên tĩnh' },
    { id: 'service-quality', name: 'Chất lượng phục vụ' },
    { id: 'study-work-friendly', name: 'Phù hợp học tập/làm việc' },
  ],
  'restaurant-food': [
    { id: 'comfortable-space', name: 'Không gian thoải mái' },
    { id: 'food-quality', name: 'Chất lượng món ăn' },
    { id: 'hygiene', name: 'Vệ sinh' },
    { id: 'staff-attitude', name: 'Thái độ nhân viên' },
  ],
  'fashion-store': [
    { id: 'fitting-room-experience', name: 'Trải nghiệm phòng thử' },
    { id: 'staff-attitude', name: 'Thái độ nhân viên' },
    { id: 'style-variety', name: 'Đa dạng mẫu mã' },
    { id: 'value-for-money', name: 'Tương xứng giá – chất lượng' },
  ],
};
const fixtureAttributeNames = Object.fromEntries(
  Object.values(fixtureCategoryAttributes).flat().map(attr => [attr.id, attr.name]),
);
const validTokens = ['access-user-1', 'access-user-2', 'access-user-3', 'access-admin-1'];
const valid = (condition, message, status = 400) => { if (!condition) throw Object.assign(new Error(message), { status }); };
export function createFixture({ port = Number(process.env.FIXTURE_PORT || 3399), host = '127.0.0.1' } = {}) {
  const origin = `http://${host}:${port}`;
  let state, failures = [], sequence = 10;
  let fixturePasswords, resetRequests;
  const sockets = new Set();
  const id = prefix => `${prefix}-${++sequence}`;
  const find = (collection, key) => {
    const result = state[collection]?.find(item => item.id === key);
    valid(result, `${collection}: ${key} not found`, 404);
    return result;
  };
  function reset() {
    for (const socket of sockets) socket.close();
    sequence = 10; failures = [];
    fixturePasswords = new Map([["son@example.test", "Passw0rd!test"], ["friend@example.test", "Passw0rd!test"], ["stranger@example.test", "Passw0rd!test"], ["admin@example.test", "Passw0rd!test"]]);
    resetRequests = new Map();
    const now = stamp();
    const profile = (uid, name) => ({ id: uid, fullName: name, avatarUrl: `${origin}/media/avatar.png`, coverUrl: `${origin}/media/cover.png`, bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh', workplace: 'UIT', dob: '2000-01-01', gender: 'OTHER', readReceiptsEnabled: true, createdAt: now, updatedAt: now });
    const post = (pid, authorId, content, extra = {}) => ({ id: pid, authorId, content, mediaUrls: [], privacy: 'PUBLIC', customAudienceUserIds: [], taggedUserIds: [], groupId: null, pageId: null, sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0, createdAt: now, updatedAt: now, ...extra });
    state = {
      requests: [], wsEvents: [], profiles: [profile(own, 'Thiên Sơn'), profile('user-2', 'Bạn Kiểm Thử'), profile('user-3', 'Người gửi lời mời')],
      posts: [post('post-1', 'user-2', 'Bài viết từ backend'), post('post-2', own, 'Bài viết của Thiên Sơn')],
      comments: [], reactions: [], saved: [], reports: [], uploads: [], proposals: [], postKeys: [], visibilityKeys: [], decisionKeys: [], reviewLedger: [],
      attributeNames: { ...fixtureAttributeNames },
      places: [{ id: 'place-test', name: 'Café từ SE347', primaryCategoryId: 'cafe', secondaryCategoryIds: [], businessStatus: 'ACTIVE', recordStatus: 'ACTIVE', location: { address: '268 Lý Thường Kiệt', latitude: 10.7735, longitude: 106.659 } }],
      friendships: [{ id: 'friendship-1', requesterId: 'user-3', addresseeId: own, status: 'PENDING', createdAt: now, respondedAt: null }, { id: 'friendship-2', requesterId: 'user-2', addresseeId: own, status: 'ACCEPTED', createdAt: now, respondedAt: now }],
      follows: [{ followerId: own, followeeId: 'user-2' }, { followerId: 'user-2', followeeId: own }], blocks: [], dismissed: [],
      conversations: [{ id: 'conversation-1', type: 'PRIVATE', participantIds: [own, 'user-2'], lastMessagePreview: 'Tin nhắn từ backend', lastMessageAt: now, createdAt: now }],
      messages: [{ id: 'message-1', conversationId: 'conversation-1', senderId: 'user-2', content: 'Tin nhắn từ backend', mediaUrl: null, storyReplyId: null, storyReplyPreviewUrl: null, sentAt: now, readBy: ['user-2'], deleted: false }],
      chatRequests: [],
      notifications: [{ id: 'notification-1', recipientId: own, actorId: 'user-2', type: 'COMMENT', targetType: 'POST', targetId: 'post-1', message: 'đã bình luận bài viết', read: false, createdAt: now }],
    };
  }
  reset();
  const page = (items, query) => {
    const p = Math.max(0, Number(query.get('page') || 0)), size = Math.max(1, Number(query.get('size') || 20));
    return { content: items.slice(p * size, (p + 1) * size), page: p, size, totalElements: items.length, totalPages: Math.ceil(items.length / size), last: (p + 1) * size >= items.length };
  };
  const friendship = (actor, target) => state.friendships.find(f => [f.requesterId, f.addresseeId].includes(actor) && [f.requesterId, f.addresseeId].includes(target));
  const friends = actor => state.friendships.filter(f => f.status === 'ACCEPTED' && [f.requesterId, f.addresseeId].includes(actor)).map(f => f.requesterId === actor ? f.addresseeId : f.requesterId);
  // PB-34 contract: strangers need an ACCEPTED chat request; a Block in either direction stops everything.
  const refuse = (message, code, status = 403) => { throw Object.assign(new Error(message), { status, code }); };
  const acceptedRequest = (a, b) => state.chatRequests.some(r => r.status === 'ACCEPTED' && !r.fanpageId && [r.senderId, r.recipientId].includes(a) && [r.senderId, r.recipientId].includes(b));
  const requireDirect = (a, b) => {
    if (isBlocked(a, b)) refuse('A block exists between these users', 'BLOCKED');
    if (!friends(a).includes(b) && !acceptedRequest(a, b)) refuse('Send a chat request and wait until it is accepted', 'CHAT_REQUEST_REQUIRED');
  };
  const requestView = r => ({ id: r.id, senderId: r.senderId, fanpageId: r.fanpageId, recipientId: r.recipientId, status: r.status, conversationId: r.conversationId, createdAt: r.createdAt, respondedAt: r.respondedAt });
  const pushTo = (userId, destination, payload) => {
    for (const client of sockets) if (client.actor === userId) for (const [subscription, subscribed] of client.subscriptions) if (subscribed === destination) frame(client, 'MESSAGE', { subscription, destination, 'content-type': 'application/json' }, JSON.stringify(payload));
  };
  const isBlocked = (userA, userB) => Boolean(userA && userB && userA !== userB) && state.blocks.some(b => (b.userId === userA && b.targetId === userB) || (b.userId === userB && b.targetId === userA));
  const canReadPost = (p, viewer, { allowLegacyPrivateMetadata = false } = {}) => {
    if (p.publishStatus && p.publishStatus !== 'PUBLISHED') return false;
    if (viewer && p.authorId === viewer) return true;
    if (viewer && isBlocked(p.authorId, viewer)) return false;
    if (p.privacy === 'PUBLIC') return true;
    if (p.privacy === 'FRIENDS') return Boolean(viewer && friends(p.authorId).includes(viewer));
    if (p.privacy === 'PRIVATE') return Boolean(allowLegacyPrivateMetadata && !p.postType);
    if (p.privacy === 'CUSTOM') return Boolean(viewer && p.customAudienceUserIds?.includes(viewer));
    return false;
  };
  function target(type, key) {
    return find(({ POST: 'posts', COMMENT: 'comments' })[type] || '', key);
  }
  function counts(type, key) {
    const item = target(type, key);
    item.reactionCount = state.reactions.filter(r => r.targetType === type && r.targetId === key).length;
  }
  function computePlaceAttributes(placeId, expanded) {
    const round4 = value => Math.round(value * 10000) / 10000;
    const eligible = state.posts
      .filter(p => p.placeId === placeId && p.postType === 'REVIEW' && p.publishStatus === 'PUBLISHED')
      .toSorted((a, b) => {
        const timeA = Date.parse(a.publishedAt || a.createdAt || '') || 0;
        const timeB = Date.parse(b.publishedAt || b.createdAt || '') || 0;
        return (timeB - timeA) || String(b.id || '').localeCompare(String(a.id || ''));
      });
    const effective = new Map();
    for (const review of eligible) {
      for (const answer of review.reviewAttributes || []) {
        if (!answer || typeof answer.attributeId !== 'string' || !Number.isInteger(answer.score) || answer.score < 1 || answer.score > 5) continue;
        const key = `${review.authorId}\u0000${answer.attributeId}`;
        if (!effective.has(key)) effective.set(key, { attributeId: answer.attributeId, score: answer.score });
      }
    }
    const buckets = new Map();
    for (const { attributeId, score } of effective.values()) {
      const list = buckets.get(attributeId);
      if (list) list.push(score); else buckets.set(attributeId, [score]);
    }
    const advantages = [];
    const disadvantages = [];
    for (const [attributeId, scores] of buckets.entries()) {
      const respondents = scores.length;
      if (respondents < 1) continue;
      const sum = scores.reduce((acc, s) => acc + s, 0);
      const positiveCount = scores.filter(s => s >= 4).length;
      const negativeCount = scores.filter(s => s <= 2).length;
      const averageScore = round4(sum / respondents);
      const name = state.attributeNames[attributeId] || attributeId;
      if (positiveCount * 2 > respondents) {
        advantages.push({ attributeId, name, averageScore, respondents, positiveRatio: round4(positiveCount / respondents), _count: positiveCount, _ratio: positiveCount / respondents });
      } else if (negativeCount * 2 > respondents) {
        disadvantages.push({ attributeId, name, averageScore, respondents, negativeRatio: round4(negativeCount / respondents), _count: negativeCount, _ratio: negativeCount / respondents });
      }
    }
    advantages.sort((a, b) => (b._count - a._count) || (b._ratio - a._ratio) || (b.averageScore - a.averageScore) || a.attributeId.localeCompare(b.attributeId));
    disadvantages.sort((a, b) => (b._count - a._count) || (b._ratio - a._ratio) || (a.averageScore - b.averageScore) || a.attributeId.localeCompare(b.attributeId));
    const clean = list => list.map(({ _count, _ratio, ...rest }) => { void _count; void _ratio; return rest; });
    if (expanded) return { placeId, advantages: clean(advantages), disadvantages: clean(disadvantages), hasMore: false };
    return { placeId, advantages: clean(advantages.slice(0, 5)), disadvantages: clean(disadvantages.slice(0, 2)), hasMore: advantages.length > 5 || disadvantages.length > 2 };
  }
  function dispatch(method, path, query, body, actor) {
    let match;
    const pair = item => item.targetType === (body.targetType || query.get('targetType')) && item.targetId === (body.targetId || query.get('targetId')) && item.userId === actor;
    if (path === '/api/auth/me' && method === 'GET') return { id: actor, email: actor === own ? 'son@example.test' : actor === 'admin-1' ? 'admin@example.test' : 'friend@example.test', roles: actor === 'admin-1' ? ['ADMIN'] : ['USER'], status: 'ACTIVE' };
    if (path === '/api/users/me' && method === 'GET') return find('profiles', actor);
    const publicProfile = p => {
      const rest = { ...p };
      delete rest.dob;
      delete rest.readReceiptsEnabled;
      return rest;
    };
    const readUserProfile = (targetId, viewerId) => {
      if (targetId !== viewerId && isBlocked(viewerId, targetId)) valid(false, 'This profile is not accessible due to block settings', 403);
      const profile = find('profiles', targetId);
      return targetId === viewerId ? profile : publicProfile(profile);
    };
    if (path === '/api/users/me' && method === 'PUT') {
      const item = find('profiles', actor);
      if (body.fullName !== undefined && body.fullName !== null) {
        valid(typeof body.fullName === 'string' && body.fullName.trim().length > 0 && body.fullName.trim().length <= 100, 'Full name is invalid');
      }
      if (body.bio !== undefined && body.bio !== null) valid(typeof body.bio === 'string' && body.bio.length <= 500, 'Bio is too long');
      if (body.location !== undefined && body.location !== null) valid(typeof body.location === 'string' && body.location.length <= 120, 'Location is too long');
      if (body.workplace !== undefined && body.workplace !== null) valid(typeof body.workplace === 'string' && body.workplace.length <= 150, 'Workplace is too long');
      if (body.gender !== undefined && body.gender !== null) valid(['MALE', 'FEMALE', 'OTHER'].includes(body.gender), 'Invalid gender');
      if (body.dob !== undefined && body.dob !== null) {
        valid(typeof body.dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dob), 'Invalid date of birth');
        const today = new Date().toISOString().slice(0, 10);
        valid(body.dob >= '1900-01-01' && body.dob <= today, 'Date of birth cannot be in the future');
      }
      if (body.fullName != null) item.fullName = body.fullName.trim();
      for (const field of ['bio', 'dob', 'gender', 'location', 'workplace', 'readReceiptsEnabled']) if (body[field] != null) item[field] = body[field];
      item.updatedAt = stamp(); return item;
    }
    if ((match = path.match(/^\/api\/users\/me\/(avatar|cover)$/)) && method === 'PUT') {
      const expectedPurpose = match[1].toUpperCase();
      valid(body.mediaUrl || body.mediaId, 'mediaUrl or mediaId is required');
      const upload = body.mediaId
        ? state.uploads.find(u => u.id === body.mediaId)
        : state.uploads.find(u => u.url === body.mediaUrl);
      valid(upload, 'Media file not found or not uploaded through media-service', 400);
      valid(upload.ownerId === actor, 'Media does not belong to the current account', 403);
      if (body.mediaUrl && body.mediaId) valid(body.mediaUrl === upload.url, 'Media URL does not match media ID', 400);
      valid(images.includes(upload.contentType), 'Profile media must be an image', 400);
      valid(upload.purpose === expectedPurpose, `Media must be uploaded for ${expectedPurpose}`, 400);
      const item = find('profiles', actor);
      item[`${match[1]}Url`] = upload.url;
      item.updatedAt = stamp();
      return item;
    }
    if (path === '/api/users/search' && method === 'GET') return page(state.profiles.filter(p => !isBlocked(actor, p.id) && p.fullName.toLowerCase().includes((query.get('q') || '').toLowerCase())).map(publicProfile), query);
    if (path === '/api/users/me/friends' && method === 'GET') return page(state.profiles.filter(p => friends(actor).includes(p.id)).map(publicProfile), query);
    if (path === '/api/users/me/following' && method === 'GET') return page(state.profiles.filter(p => !isBlocked(actor, p.id) && state.follows.some(f => f.followerId === actor && f.followeeId === p.id)).map(publicProfile), query);
    if (path === '/api/users/me/friend-requests' && method === 'GET') return page(state.friendships.filter(f => f.addresseeId === actor && f.status === 'PENDING'), query);
    if (path === '/api/users/me/friend-requests/sent' && method === 'GET') return page(state.friendships.filter(f => f.requesterId === actor && f.status === 'PENDING'), query);
    if (path === '/api/users/me/blocked' && method === 'GET') return page(state.profiles.filter(p => state.blocks.some(b => b.userId === actor && b.targetId === p.id)).map(publicProfile), query);
    if (path === '/api/users/me/suggestions' && method === 'GET') return state.profiles.filter(p => p.id !== actor && !isBlocked(actor, p.id) && !friendship(actor, p.id) && !state.dismissed.includes(p.id)).slice(0, Number(query.get('limit') || 10)).map(profile => ({ profile: publicProfile(profile), mutualFriendCount: 0 }));
    if ((match = path.match(/^\/api\/users\/me\/suggestions\/([^/]+)$/)) && method === 'DELETE') { state.dismissed.push(match[1]); return null; }
    if ((match = path.match(/^\/api\/users\/friend-requests\/([^/]+)\/(accept|decline)$/)) && method === 'PUT') {
      const item = find('friendships', match[1]); valid([item.requesterId, item.addresseeId].includes(actor), 'Not a party', 403);
      if (match[2] === 'accept') {
        valid(item.addresseeId === actor, 'Only addressee may accept', 403);
        valid(!isBlocked(item.requesterId, item.addresseeId), 'Cannot accept friend request; a block exists between these users', 409);
        item.status = 'ACCEPTED'; item.respondedAt = stamp();
        for (const [a, b] of [[item.requesterId, item.addresseeId], [item.addresseeId, item.requesterId]]) if (!state.follows.some(f => f.followerId === a && f.followeeId === b)) state.follows.push({ followerId: a, followeeId: b });
      } else { item.status = 'DECLINED'; item.respondedAt = stamp(); state.friendships = state.friendships.filter(f => f !== item); }
      return item;
    }
    if ((match = path.match(/^\/api\/users\/friends\/([^/]+)$/)) && method === 'DELETE') { state.friendships = state.friendships.filter(f => f !== friendship(actor, match[1])); return null; }
    if ((match = path.match(/^\/api\/users\/([^/]+)\/(friend-request|friendship-status|friend-ids|follow|follow-status|block)$/))) {
      const uid = match[1], action = match[2]; find('profiles', uid);
      if (action === 'friend-ids' && method === 'GET') return friends(uid);
      if (action === 'friendship-status' && method === 'GET') {
        if (isBlocked(actor, uid)) return { status: 'NONE', friendshipId: null, blocked: true };
        const f = friendship(actor, uid);
        return { status: !f ? 'NONE' : f.status === 'ACCEPTED' ? 'FRIENDS' : f.requesterId === actor ? 'PENDING_SENT' : 'PENDING_RECEIVED', friendshipId: f?.id || null, blocked: false };
      }
      if (action === 'friend-request' && method === 'POST') {
        valid(uid !== actor && !friendship(actor, uid), 'Friendship already exists', 409);
        valid(!isBlocked(actor, uid), 'Cannot send a friend request; a block exists between these users', 409);
        const f = { id: id('friendship'), requesterId: actor, addresseeId: uid, status: 'PENDING', createdAt: stamp(), respondedAt: null }; state.friendships.push(f); return f;
      }
      if (action === 'follow-status' && method === 'GET') return { following: !isBlocked(actor, uid) && state.follows.some(f => f.followerId === actor && f.followeeId === uid), followerCount: state.follows.filter(f => f.followeeId === uid).length, followingCount: state.follows.filter(f => f.followerId === uid).length };
      if (action === 'follow' && ['POST', 'DELETE'].includes(method)) {
        if (method === 'POST') {
          valid(uid !== actor, 'Cannot follow yourself', 409);
          valid(!isBlocked(actor, uid), 'Cannot follow user; a block exists between these users', 409);
          if (!state.follows.some(f => f.followerId === actor && f.followeeId === uid)) state.follows.push({ followerId: actor, followeeId: uid });
          return null;
        }
        state.follows = state.follows.filter(f => !(f.followerId === actor && f.followeeId === uid));
        return null;
      }
      if (action === 'block' && ['POST', 'DELETE'].includes(method)) {
        if (method === 'POST') {
          valid(uid !== actor, 'Cannot block yourself', 409);
          if (!state.blocks.some(b => b.userId === actor && b.targetId === uid)) state.blocks.push({ userId: actor, targetId: uid });
          state.friendships = state.friendships.filter(f => !([f.requesterId, f.addresseeId].includes(actor) && [f.requesterId, f.addresseeId].includes(uid)));
          state.follows = state.follows.filter(f => !((f.followerId === actor && f.followeeId === uid) || (f.followerId === uid && f.followeeId === actor)));
          return null;
        }
        state.blocks = state.blocks.filter(b => !(b.userId === actor && b.targetId === uid));
        return null;
      }
    }
    if ((match = path.match(/^\/api\/users\/([^/]+)$/)) && method === 'GET') return readUserProfile(match[1], actor);
    // PB-16 AC3: Posts waiting on a Proposal never reach feed, search, batch or author lists.
    const listed = p => !p.publishStatus || p.publishStatus === 'PUBLISHED';
    if (path === '/api/feed/me' && method === 'GET') { const result = page(state.posts.filter(p => !p.groupId && !p.pageId && canReadPost(p, actor, { allowLegacyPrivateMetadata: true })), query); return { items: result.content, page: result.page, size: result.size, hasNext: !result.last, nextPage: result.last ? null : result.page + 1 }; }
    if (path === '/api/feed/seen' && method === 'POST') return null;
    if (path === '/api/posts/batch' && method === 'GET') return state.posts.filter(p => canReadPost(p, actor) && (query.get('ids') || '').split(',').includes(p.id));
    if (path === '/api/posts/search' && method === 'GET') return page(state.posts.filter(p => listed(p) && p.privacy === 'PUBLIC' && p.content.toLowerCase().includes((query.get('q') || '').toLowerCase())), query);
    if ((match = path.match(/^\/api\/posts\/(author|page)\/([^/]+)$/)) && method === 'GET') return page(state.posts.filter(p => p[`${match[1]}Id`] === match[2] && canReadPost(p, actor)), query);
    if (path === '/api/place-proposals/mine' && method === 'GET') return state.proposals.filter(p => p.actor === actor && p.proposal.status === 'PENDING').map(p => p.proposal);
    // PB-16: unlinked legacy create/repost is rejected; place-linked create is handled with its Idempotency-Key below.
    if ((path === '/api/posts' || /^\/api\/posts\/[^/]+\/share$/.test(path)) && method === 'POST') {
      throw Object.assign(new Error('A new Post must reference exactly one Place or pending Place proposal'), { status: 422, code: 'INVALID_PLACE_REFERENCE' });
    }
    if ((match = path.match(/^\/api\/posts\/([^/]+)(\/pin)?$/))) {
      const post = find('posts', match[1]);
      if (method === 'GET' && !match[2] && post.postType) {
        // Place-linked read contract (PB-02/PB-28): pending Posts are owner-only; FRIENDS & Block enforced.
        valid(post.authorId === actor || (post.publishStatus === 'PUBLISHED' && canReadPost(post, actor)), 'Post not found', 404);
        const linkedPlace = post.placeId ? state.places.find(p => p.id === post.placeId) : null;
        const interactive = Boolean(actor) && (!linkedPlace || ['ACTIVE', 'TEMPORARILY_CLOSED'].includes(linkedPlace.businessStatus || 'ACTIVE'));
        return { postId: post.id, postType: post.postType, author: { id: post.authorId }, visibility: post.privacy, placeId: post.placeId || undefined,
          placeProposalId: post.placeProposalId || undefined, publishStatus: post.publishStatus,
          ...(post.publishStatus === 'PUBLISHED' ? { publishedAt: post.publishedAt || post.createdAt, accessMode: 'FULL', permissions: { canViewAuthor: true, canReact: interactive, canComment: interactive, canRate: interactive && post.postType === 'REVIEW' && post.authorId !== actor } } : { accessMode: 'OWNER_STATE' }),
          ...(post.discardReason ? { discardReason: post.discardReason } : {}),
          ...(post.discardRetryAt ? { retryAt: post.discardRetryAt } : {}),
          version: post.version || 1,
          content: post.content || undefined, mediaUrls: post.mediaUrls,
          ...(post.postType === 'REVIEW' ? { review: { authorScore: post.authorScore, attributes: post.reviewAttributes || [] } } : {}) };
      }
      if (method === 'GET' && !match[2]) {
        // Legacy PRIVATE/CUSTOM ACL (PB-20 AC5) + PB-28 Block/FRIENDS: PRIVATE is author-only; CUSTOM is author or explicit allow-list.
        if (post.authorId !== actor) {
          valid(!isBlocked(post.authorId, actor), 'Post not found', 404);
          if (post.privacy === 'PRIVATE') valid(false, 'Post not found', 404);
          if (post.privacy === 'CUSTOM') valid((post.customAudienceUserIds || []).includes(actor), 'Post not found', 404);
          if (post.privacy === 'FRIENDS') valid(friends(post.authorId).includes(actor), 'Post not found', 404);
        }
        return post;
      }
      valid(post.authorId === actor, 'Only author may change post', 403);
      if (post.postType && method === 'PUT') throw Object.assign(new Error('Place-linked Posts must be updated through their typed PATCH endpoint'), { status: 409, code: 'USE_TYPED_PATCH' });
      if (match[2] && ['PUT', 'DELETE'].includes(method)) { post.pinned = method === 'PUT'; return post; }
      if (method === 'PUT') { for (const field of ['content', 'mediaUrls', 'privacy', 'customAudienceUserIds', 'taggedUserIds']) if (body[field] != null) post[field] = body[field]; post.updatedAt = stamp(); return post; }
      if (method === 'DELETE') { state.posts = state.posts.filter(p => p !== post); return null; }
    }
    if (path === '/api/comments' && method === 'GET') return page(state.comments.filter(c => !c.deleted && !c.parentCommentId && c.targetType === query.get('targetType') && c.targetId === query.get('targetId')), query);
    if (path === '/api/comments' && method === 'POST') {
      valid(body.content?.trim() && body.targetOwnerId, 'content and targetOwnerId are required'); valid(body.targetType !== 'COMMENT', 'Comments cannot be content targets');
      const parent = target(body.targetType, body.targetId);
      if (body.parentCommentId) { const c = find('comments', body.parentCommentId); valid(!c.deleted, 'Comment not found', 404); valid(c.targetId === body.targetId && c.targetType === body.targetType, 'Reply parent mismatch'); }
      const comment = { id: id('comment'), ...body, targetOwnerId: parent.authorId, parentCommentId: body.parentCommentId || null, authorId: actor, createdAt: stamp(), updatedAt: stamp(), deleted: false };
      state.comments.unshift(comment); if (body.targetType === 'POST') parent.commentCount++; return comment;
    }
    if ((match = path.match(/^\/api\/comments\/([^/]+)\/replies$/)) && method === 'GET') { valid(!find('comments', match[1]).deleted, 'Comment not found', 404); return page(state.comments.filter(c => !c.deleted && c.parentCommentId === match[1]).reverse(), query); }
    if ((match = path.match(/^\/api\/comments\/([^/]+)$/))) {
      const comment = find('comments', match[1]); valid(!comment.deleted, 'Comment not found', 404); valid(comment.authorId === actor, 'Only author may change comment', 403);
      if (method === 'PUT') { comment.content = body.content; comment.updatedAt = stamp(); return comment; }
      if (method === 'DELETE') { comment.deleted = true; comment.updatedAt = stamp(); return null; }
    }
    if (path === '/api/reactions/summary' && method === 'GET') { const result = {}; for (const r of state.reactions.filter(r => r.targetType === query.get('targetType') && r.targetId === query.get('targetId'))) result[r.type] = (result[r.type] || 0) + 1; return { counts: result, total: Object.values(result).reduce((a, b) => a + b, 0) }; }
    if (['/api/reactions', '/api/reactions/me'].includes(path)) {
      const existing = state.reactions.find(pair);
      if (path.endsWith('/me') && method === 'GET') return existing || null;
      if (method === 'DELETE') { state.reactions = state.reactions.filter(r => !pair(r)); counts(query.get('targetType'), query.get('targetId')); return null; }
      if (method === 'PUT') {
        const content = target(body.targetType, body.targetId); valid(['LIKE', 'LOVE', 'HAHA', 'WOW', 'SAD', 'ANGRY'].includes(body.type), 'Invalid reaction');
        if (existing) { existing.type = body.type; return existing; }
        const row = { id: id('reaction'), ...body, targetOwnerId: content.authorId, userId: actor, createdAt: stamp() };
        state.reactions.unshift(row); counts(body.targetType, body.targetId); return row;
      }
    }
    if (['/api/saved', '/api/saved/me', '/api/saved/mine'].includes(path)) {
      const checkSavedAccess = (targetType, targetId) => {
        if (targetType === 'POST') {
          const post = state.posts.find(p => p.id === targetId);
          if (!post) return { exists: false, accessible: false, content: null };
          return { exists: true, accessible: canReadPost(post, actor), content: post };
        }
        if (targetType === 'COMMENT') {
          const comment = state.comments.find(c => c.id === targetId && !c.deleted);
          if (!comment) return { exists: false, accessible: false, content: null };
          const parent = comment.targetType === 'POST' ? state.posts.find(p => p.id === comment.targetId) : null;
          return { exists: true, accessible: Boolean(parent && canReadPost(parent, actor)), content: comment };
        }
        return { exists: false, accessible: false, content: null };
      };
      if ((path === '/api/saved/mine' || path === '/api/saved') && method === 'GET') {
        const p = Math.max(0, Number(query.get('page') || 0));
        const size = Math.min(Math.max(1, Number(query.get('size') || 20)), 100);
        const offset = p * size;
        const userRows = state.saved
          .filter(r => r.userId === actor)
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
        const pageContent = [];
        let visibleSeen = 0;
        let hasMoreVisible = false;
        for (const row of userRows) {
          if (!checkSavedAccess(row.targetType, row.targetId).accessible) continue;
          visibleSeen++;
          if (visibleSeen > offset) {
            if (pageContent.length < size) {
              pageContent.push(row);
            } else {
              hasMoreVisible = true;
              break;
            }
          }
        }
        const totalElements = hasMoreVisible ? offset + size + 1 : visibleSeen;
        const totalPages = Math.ceil(totalElements / size);
        return { content: pageContent, page: p, size, totalElements, totalPages, last: !hasMoreVisible };
      }
      const targetType = body.targetType || query.get('targetType');
      const targetId = typeof (body.targetId || query.get('targetId')) === 'string' ? (body.targetId || query.get('targetId')).trim() : '';
      valid(targetType && targetId, 'targetType and targetId are required', 400);
      const savedPair = item => item.targetType === targetType && item.targetId === targetId && item.userId === actor;
      if (method === 'DELETE') { state.saved = state.saved.filter(r => !savedPair(r)); return null; }
      const access = checkSavedAccess(targetType, targetId);
      if (!access.exists) throw Object.assign(new Error('Reaction target not found'), { status: 404, code: 'RESOURCE_NOT_FOUND' });
      if (!access.accessible) throw Object.assign(new Error('You do not have permission to interact with this content'), { status: 403, code: 'PERMISSION_DENIED' });
      const existing = state.saved.find(savedPair);
      if (path === '/api/saved/me' && method === 'GET') return existing || null;
      if (path === '/api/saved' && (method === 'PUT' || method === 'POST')) {
        if (existing) return existing;
        const row = { id: id('saved'), targetType, targetId, targetOwnerId: access.content.authorId, userId: actor, createdAt: stamp() };
        state.saved.unshift(row); return row;
      }
    }
    if (path === '/api/moderation/reports/mine' && method === 'GET') return page(state.reports.filter(r => r.reporterId === actor), query);
    if (path === '/api/moderation/reports' && method === 'POST') { valid(['SPAM', 'HARASSMENT', 'HATE_SPEECH', 'NUDITY', 'VIOLENCE', 'MISINFORMATION', 'OTHER'].includes(body.reason), 'Invalid report reason'); const r = { id: id('report'), ...body, reporterId: actor, status: 'PENDING', createdAt: stamp() }; state.reports.unshift(r); return r; }
    if (path === '/api/chat/conversations' && method === 'GET') return state.conversations.filter(c => c.participantIds.includes(actor));
    if (path === '/api/chat/conversations' && method === 'POST') {
      const participants = [...new Set([...(body.participantIds || []), actor])];
      if (participants.length === 2) requireDirect(actor, participants.find(p => p !== actor));
      const existing = participants.length === 2 && state.conversations.find(c => c.type === 'PRIVATE' && c.participantIds.length === 2 && participants.every(p => c.participantIds.includes(p)));
      if (existing) return existing;
      const c = { id: id('conversation'), type: participants.length === 2 ? 'PRIVATE' : 'GROUP', participantIds: participants, lastMessagePreview: null, lastMessageAt: null, createdAt: stamp() }; state.conversations.unshift(c); return c;
    }
    if ((match = path.match(/^\/api\/chat\/conversations\/([^/]+)\/(messages|read)$/))) {
      const c = find('conversations', match[1]); valid(c.participantIds.includes(actor), 'Not a participant', 403);
      if (match[2] === 'messages' && method === 'GET') return page(state.messages.filter(m => m.conversationId === c.id).toSorted((a, b) => b.sentAt.localeCompare(a.sentAt)), query);
      if (match[2] === 'read' && method === 'POST') { for (const m of state.messages.filter(m => m.conversationId === c.id)) if (!m.readBy.includes(actor)) m.readBy.push(actor); return null; }
    }
    if (path === '/api/chat/requests' && method === 'GET') {
      const box = query.get('box') || 'incoming'; valid(['incoming', 'outgoing'].includes(box), 'box must be incoming or outgoing');
      return state.chatRequests.filter(r => r.status === 'PENDING' && (box === 'incoming' ? r.recipientId === actor : r.senderId === actor)).toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)).map(requestView);
    }
    if (path === '/api/chat/requests' && method === 'POST') {
      const recipientId = body.recipientId; valid(recipientId && recipientId !== actor, 'recipientId is required');
      if (isBlocked(actor, recipientId)) refuse('A block exists between these users', 'BLOCKED');
      if (friends(actor).includes(recipientId)) refuse('You are friends already; open the conversation directly', 'ALREADY_FRIENDS', 409);
      if (acceptedRequest(actor, recipientId)) refuse('A chat request between you was already accepted', 'CHAT_ALREADY_OPEN', 409);
      const existing = state.chatRequests.find(r => r.status === 'PENDING' && r.senderId === actor && r.recipientId === recipientId && !r.fanpageId);
      if (existing) return requestView(existing);
      const r = { id: id('chat-request'), senderId: actor, fanpageId: null, recipientId, status: 'PENDING', conversationId: null, createdAt: stamp(), respondedAt: null };
      state.chatRequests.unshift(r); pushTo(recipientId, '/user/queue/chat-requests', requestView(r)); return requestView(r);
    }
    if ((match = path.match(/^\/api\/chat\/requests\/([^/]+)(?:\/(accept|reject))?$/))) {
      const r = state.chatRequests.find(item => item.id === match[1] && (match[2] ? item.recipientId === actor : [item.recipientId, item.senderId].includes(actor)));
      if (!r) refuse('Chat request not found: ' + match[1], 'RESOURCE_NOT_FOUND', 404);
      if (!match[2] && method === 'GET') return requestView(r);
      if (match[2] === 'accept' && method === 'POST') {
        if (r.status === 'REJECTED') refuse('This chat request was rejected', 'CHAT_REQUEST_REJECTED', 409);
        if (isBlocked(r.senderId, actor)) refuse('A block exists between these users', 'BLOCKED');
        const decidedNow = r.status === 'PENDING';
        if (decidedNow) { r.status = 'ACCEPTED'; r.respondedAt = stamp(); }
        let c = state.conversations.find(item => item.type === 'PRIVATE' && item.participantIds.length === 2 && [r.senderId, actor].every(p => item.participantIds.includes(p)));
        if (!c) { c = { id: id('conversation'), type: 'PRIVATE', participantIds: [r.senderId, actor], lastMessagePreview: null, lastMessageAt: null, createdAt: stamp() }; state.conversations.unshift(c); }
        r.conversationId = c.id;
        if (decidedNow) pushTo(r.senderId, '/user/queue/chat-requests', requestView(r));
        return requestView(r);
      }
      if (match[2] === 'reject' && method === 'POST') {
        if (r.status === 'ACCEPTED') refuse('This chat request was already accepted', 'CHAT_REQUEST_ACCEPTED', 409);
        if (r.status === 'PENDING') { r.status = 'REJECTED'; r.respondedAt = stamp(); }
        return requestView(r);
      }
    }
    if ((match = path.match(/^\/api\/chat\/messages\/([^/]+)$/)) && method === 'DELETE') { const m = find('messages', match[1]); valid(m.senderId === actor, 'Only sender can delete', 403); m.deleted = true; m.content = null; m.mediaUrl = null; return m; }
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
    if (path === '/api/media/upload' && method === 'POST') {
      const purpose = String(body.purpose || '').trim().toUpperCase();
      valid(body.multipart, 'multipart/form-data required', 415);
      valid(body.file && body.sizeBytes > 0 && ['AVATAR', 'COVER', 'POST', 'CHAT', 'PAGE'].includes(purpose), 'file and purpose required');
      valid(body.sizeBytes <= 50 * 1024 * 1024 && body.requestSize <= 50 * 1024 * 1024, 'Internal error: Maximum upload size exceeded', 500);
      valid(images.includes(body.contentType) || videos.includes(body.contentType) || purpose === 'CHAT' && chatFiles.includes(body.contentType), `Unsupported file type: ${body.contentType}`);
      if (['AVATAR', 'COVER', 'PAGE'].includes(purpose)) { valid(images.includes(body.contentType), `${purpose} must be an image, not a video`); valid(body.sizeBytes <= 10 * 1024 * 1024, `${purpose} image must be 10MB or smaller`); }
      const filename = body.file.replace(/[^a-zA-Z0-9._-]/g, '_');
      const mediaId = id('media');
      // Post media gets a neutral name so the URL never carries the uploader's original file name.
      const neutral = `media.${{ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' }[body.contentType] || 'bin'}`;
      const upload = { id: mediaId, url: purpose === 'POST' ? `/api/media/${mediaId}/content/${neutral}` : `${origin}/media/${purpose}/${actor}/${id('upload')}-${filename}`, purpose, ownerId: actor, contentType: body.contentType, sizeBytes: body.sizeBytes, createdAt: stamp() };
      state.uploads.push(upload); return { id: upload.id, url: upload.url };
    }
    if ((match = path.match(/^\/api\/media\/([^/]+)$/))) { const upload = find('uploads', match[1]); if (method === 'GET') return upload; if (method === 'DELETE') { valid(upload.ownerId === actor, 'Owner required', 403); state.uploads = state.uploads.filter(u => u !== upload); return null; } }
    throw Object.assign(new Error(`Unexpected fixture endpoint: ${method} ${path}`), { status: 404 });
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, origin), path = url.pathname, method = req.method;
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Idempotency-Key'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    if (method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    const reply = (status, data, success = true, code, details, errors) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(success ? { success: true, message: 'OK', ...(data == null ? {} : { data }), timestamp: stamp() } : { success: false, message: data, ...(code ? { code } : {}), ...(details ? { details } : {}), ...(errors ? { errors } : {}), timestamp: stamp() })); };
    let body = {}, entry;
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk); const raw = Buffer.concat(chunks);
      if (raw.length && req.headers['content-type']?.includes('application/json')) body = JSON.parse(raw);
      else if (raw.length && req.headers['content-type']?.includes('multipart/form-data')) {
        const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(req.headers['content-type']);
        const parts = raw.toString('latin1').split(`--${boundary?.[1] || boundary?.[2]}`);
        const file = parts.find(part => /name="file"/.test(part)) || '', metadataEnd = file.indexOf('\r\n\r\n');
        body = { multipart: true, purpose: url.searchParams.get('purpose') || parts.find(part => /name="purpose"/.test(part))?.split('\r\n\r\n')[1]?.trim(), file: /filename="([^"]*)"/.exec(file)?.[1], contentType: /Content-Type: ([^\r]+)/i.exec(file)?.[1], sizeBytes: metadataEnd < 0 ? 0 : file.slice(metadataEnd + 4).replace(/\r\n$/, '').length, requestSize: raw.length };
      }
      if (path === '/__test/reset' && method === 'POST') { reset(); reply(200, { reset: true }); return; }
      if (path === '/__test/seed-legacy-post' && method === 'POST') {
        // Pre-PB-16 data: an unlinked legacy row (e.g. PRIVATE/CUSTOM) that can no longer be created through the API.
        const now = stamp();
        const post = { id: id('post'), authorId: body.authorId || own, content: body.content || '', mediaUrls: body.mediaUrls || [], privacy: body.privacy || 'PUBLIC', customAudienceUserIds: Array.isArray(body.customAudienceUserIds) ? body.customAudienceUserIds : [], taggedUserIds: [], groupId: null, pageId: null, sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0, createdAt: now, updatedAt: now };
        state.posts.unshift(post); reply(200, post); return;
      }
      if (path === '/__test/seed-proposal' && method === 'POST') {
        const proposal = { id: id('proposal'), name: body.name || 'Đề xuất kiểm thử', primaryCategoryId: 'cafe', address: 'Chờ duyệt', status: 'PENDING', createdAt: stamp() };
        state.proposals.push({ actor: body.actor || own, key: `seed-${proposal.id}`, body: {}, proposal }); reply(200, proposal); return;
      }
      if (path === '/__test/seed-place' && method === 'POST') {
        const placeId = body.id || id('place');
        const place = {
          id: placeId,
          name: body.name || 'Địa điểm kiểm thử',
          primaryCategoryId: body.primaryCategoryId || 'cafe',
          secondaryCategoryIds: Array.isArray(body.secondaryCategoryIds) ? body.secondaryCategoryIds : [],
          businessStatus: body.businessStatus || 'ACTIVE',
          recordStatus: body.recordStatus || 'ACTIVE',
          location: body.location ?? { address: '268 Lý Thường Kiệt, TP.HCM', latitude: 10.7735, longitude: 106.659 },
        };
        state.places = state.places.filter(p => p.id !== placeId);
        state.places.push(place);
        if (body.attributeNames && typeof body.attributeNames === 'object') Object.assign(state.attributeNames, body.attributeNames);
        reply(200, place); return;
      }
      if (path === '/__test/seed-place-review' && method === 'POST') {
        const now = body.publishedAt || stamp();
        const post = {
          id: body.id || id('post'), authorId: body.authorId || own, content: body.content || 'Đánh giá thuộc tính kiểm thử',
          mediaUrls: [], privacy: body.privacy || 'PUBLIC', customAudienceUserIds: [], taggedUserIds: [],
          groupId: null, pageId: null, sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0,
          createdAt: body.createdAt || now, updatedAt: now, publishedAt: now,
          postType: body.postType || 'REVIEW', placeId: body.placeId || 'place-test', placeProposalId: null,
          publishStatus: body.publishStatus || 'PUBLISHED', version: 1, authorScore: body.authorScore ?? 5,
          reviewAttributes: Array.isArray(body.attributes) ? body.attributes : [],
        };
        state.posts.unshift(post); reply(200, post); return;
      }
      if (path === '/__test/fail-next' && method === 'POST') { valid(body.path && body.method, 'path and method required'); failures.push({ ...body, method: body.method.toUpperCase() }); reply(200, { armed: true }); return; }
      if (path === '/__test/replay-message' && method === 'POST') {
        const message = find('messages', body.id), conversation = find('conversations', message.conversationId);
        for (const client of sockets) if (conversation.participantIds.includes(client.actor)) for (const [subscription, destination] of client.subscriptions) if (destination === '/user/queue/messages') frame(client, 'MESSAGE', { subscription, destination, 'message-id': message.id, 'content-type': 'application/json' }, JSON.stringify(message));
        state.wsEvents.push({ event: 'replayed', messageId: message.id, at: stamp() }); reply(200, { replayed: message.id }); return;
      }
      if (path === '/__test/state' && method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(state)); return; }
      if (path.startsWith('/media/') && method === 'GET') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(png); return; }
      entry = { method, path, query: Object.fromEntries(url.searchParams), body, status: 0 };
      if (path === '/api/place-proposals' || /^\/api\/place-proposals\/[^/]+\/decision$/.test(path) || path === '/api/posts' || /^\/api\/posts\/[^/]+\/visibility$/.test(path)) entry.idempotencyKey = req.headers['idempotency-key'];
      state.requests.push(entry);
      const failIndex = failures.findIndex(f => f.method === method && f.path === path);
      // dropAfterCommit: the write is applied, then the connection is cut before any response (lost response).
      const dropAfterCommit = failIndex !== -1 && failures[failIndex].dropAfterCommit ? failures.splice(failIndex, 1)[0] : null;
      if (failIndex !== -1 && !dropAfterCommit) { const failure = failures.splice(failIndex, 1)[0]; throw Object.assign(new Error(failure.message || 'Lỗi backend kiểm thử'), { status: failure.status || 500, code: failure.code, details: failure.details, errors: failure.errors }); }
      if (path === '/api/auth/password-reset/request' && method === 'POST') {
        if (fixturePasswords.has(body.email) && !resetRequests.has(body.email)) resetRequests.set(body.email, { attempts: 0, used: false });
        entry.status = 202; reply(202, null); return;
      }
      if (path === '/api/auth/password-reset/confirm' && method === 'POST') {
        const otp = resetRequests.get(body.email);
        valid(otp && !otp.used, 'OTP không hợp lệ');
        valid(otp.attempts < 5, 'OTP không hợp lệ', 429);
        if (body.otp !== '246810') { otp.attempts++; valid(false, 'OTP không hợp lệ', 400); }
        fixturePasswords.set(body.email, body.newPassword); otp.used = true;
        entry.status = 200; reply(200, null); return;
      }
      if (path === '/api/auth/password/change' && method === 'POST') {
        const caller = req.headers.authorization?.replace(/^Bearer /, '');
        valid(['access-user-1', 'access-user-2'].includes(caller), 'Missing or invalid access token', 401);
        const accountId = caller.replace('access-', ''), email = accountId === own ? 'son@example.test' : 'friend@example.test';
        valid(typeof body.newPassword === 'string' && body.newPassword.length >= 8, 'Mật khẩu cần ít nhất 8 ký tự và tối đa 72 byte UTF-8');
        valid(body.currentPassword === fixturePasswords.get(email), 'Mật khẩu hiện tại không đúng');
        valid(body.newPassword !== body.currentPassword, 'Mật khẩu mới phải khác mật khẩu hiện tại');
        fixturePasswords.set(email, body.newPassword);
        entry.status = 200; reply(200, { accountId, email, accessToken: caller, refreshToken: `refresh-${accountId}` }); return;
      }
      if (path === '/api/auth/login' && method === 'POST') {
        valid(fixturePasswords.has(body.email) && body.password === fixturePasswords.get(body.email), 'Email hoặc mật khẩu không đúng', 401);
        const accountId = body.email === 'son@example.test' ? own : body.email === 'friend@example.test' ? 'user-2' : body.email === 'admin@example.test' ? 'admin-1' : 'user-3'; entry.status = 200; reply(200, { accountId, email: body.email, accessToken: `access-${accountId}`, refreshToken: `refresh-${accountId}` }); return;
      }
      if (path === '/api/auth/refresh' && method === 'POST') { valid(['refresh-user-1', 'refresh-user-2', 'refresh-user-3', 'refresh-admin-1'].includes(body.refreshToken), 'Invalid refresh token', 401); entry.status = 200; reply(200, { accessToken: body.refreshToken.replace('refresh-', 'access-') }); return; }
      if (path === '/api/auth/logout' && method === 'POST') { entry.status = 200; reply(200, null); return; }
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      if (method === 'GET' && path === '/api/places/areas') {
        reply(200, [{ id: 'district-1', name: 'Quận 1' },
          { id: 'area-long', name: 'KhuVucKhongKhoangTrang_' + 'A'.repeat(100) }]);
        return;
      }
      if (method === 'GET' && path === '/api/places/amenities') {
        reply(200, [{ id: 'wifi', name: 'Wi-Fi' }]);
        return;
      }
      if (method === 'GET' && path === '/api/categories') {
        valid(!token || validTokens.includes(token), 'Invalid access token', 401);
        entry.status = 200; reply(200, fixtureCategories); return;
      }
      const categoryAttrMatch = method === 'GET' && path.match(/^\/api\/categories\/([^/]+)\/attributes$/);
      if (categoryAttrMatch) {
        valid(!token || validTokens.includes(token), 'Invalid access token', 401);
        const attrs = fixtureCategoryAttributes[categoryAttrMatch[1]];
        valid(Boolean(attrs), 'Category not found', 404);
        entry.status = 200; reply(200, attrs); return;
      }
      if (method === 'GET' && path === '/api/places') {
        valid(!token || validTokens.includes(token), 'Invalid access token', 401);
        const viewer = token ? token.replace('access-', '') : null;
        entry.viewer = viewer || 'guest';
        entry.status = 200;
        // Same rule as the backend: NFC, no Vietnamese marks, đ -> d, lower case, single spaces; name/address only.
        const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
        const location = (address, latitude = 10.77, longitude = 106.69) => ({ address, latitude, longitude });
        // Places created in this run (state.places) plus fixed branches used by the search page checks.
        const searchable = [
          ...state.places.filter(place => place.recordStatus === 'ACTIVE'),
          { id: 'place-soc', name: 'Cà phê Sóc', primaryCategoryId: 'cafe', secondaryCategoryIds: [], businessStatus: 'ACTIVE', recordStatus: 'ACTIVE', location: location('12 Lê Lợi, Quận 1') },
          { id: 'place-soc-closed', name: 'Cà Phê SÓC', primaryCategoryId: 'cafe', secondaryCategoryIds: [], businessStatus: 'TEMPORARILY_CLOSED', recordStatus: 'ACTIVE', location: location('88 Nguyễn Huệ, Quận 1') },
          ...Array.from({ length: 12 }, (_, i) => ({ id: 'place-chain-' + String(i).padStart(2, '0'), name: 'Highlands Coffee', primaryCategoryId: 'cafe', secondaryCategoryIds: [], businessStatus: 'ACTIVE', recordStatus: 'ACTIVE', location: location((100 + i) + ' Lê Văn Sỹ') })),
        ].filter((place, index, all) => all.findIndex(other => other.id === place.id) === index);
        const keyword = fold(url.searchParams.get('q'));
        const matches = searchable
          .filter(place => !keyword || fold(place.name).includes(keyword) || fold(place.location?.address).includes(keyword))
          .sort((a, b) => fold(a.name).localeCompare(fold(b.name)) || a.id.localeCompare(b.id));
        reply(200, page(matches, url.searchParams));
        return;
      }
      const publicPlace = method === 'GET' && path.match(/^\/api\/places\/([^/]+)(?:\/(posts|rating|attributes))?$/);
      if (publicPlace) {
        valid(!token || validTokens.includes(token), 'Invalid access token', 401);
        const placeId = publicPlace[1];
        const viewerId = token ? token.replace('access-', '') : null;
        const viewer = viewerId || 'guest';
        entry.viewer = viewer;
        const placeRead = publicPlace[2];
        const projectPlacePost = (p, placeStatus = 'ACTIVE') => {
          const isOwner = Boolean(viewerId && viewerId === p.authorId);
          if (!isOwner && viewerId && isBlocked(viewerId, p.authorId)) return [];
          const fullVisible = isOwner || p.privacy === 'PUBLIC' || (p.privacy === 'FRIENDS' && Boolean(viewerId && friends(p.authorId).includes(viewerId)));
          const interactive = Boolean(viewerId) && ['ACTIVE', 'TEMPORARILY_CLOSED'].includes(placeStatus || 'ACTIVE');
          if (fullVisible) {
            const authorProfile = state.profiles.find(u => u.id === p.authorId);
            return [{
              id: p.id, postId: p.id, postType: p.postType, visibility: p.privacy, privacy: p.privacy, placeId: p.placeId,
              publishStatus: 'PUBLISHED', accessMode: 'FULL',
              authorId: p.authorId,
              author: { id: p.authorId, displayName: authorProfile?.fullName || p.authorId },
              content: p.content, mediaUrls: p.mediaUrls || [],
              permissions: { canViewAuthor: true, canReact: interactive, canComment: interactive, canRate: false },
            }];
          }
          if (p.postType === 'REVIEW' && p.privacy === 'FRIENDS') {
            return [{
              postId: p.id, postType: 'REVIEW', visibility: 'FRIENDS', placeId: p.placeId,
              accessMode: 'ANONYMOUS_READ_ONLY', author: null, authorDisplay: 'Người dùng ẩn danh',
              content: p.content, publishStatus: 'PUBLISHED',
              permissions: { canViewAuthor: false, canReact: false, canComment: false, canRate: false },
            }];
          }
          return [];
        };
        if (placeId === 'place-test') {
          entry.status = 200;
          if (placeRead === 'attributes') {
            reply(200, computePlaceAttributes('place-test', url.searchParams.get('expanded') === 'true'));
            return;
          }
          const detail = state.places.find(p => p.id === 'place-test');
          const review = { postId: 'review-test', postType: 'REVIEW', content: 'Đánh giá từ dữ liệu ứng dụng' };
          const livePlacePosts = state.posts
            .filter(p => p.placeId === 'place-test' && p.publishStatus === 'PUBLISHED')
            .flatMap(p => projectPlacePost(p, detail?.businessStatus));
          const liveReviews = livePlacePosts.filter(p => p.postType === 'REVIEW');
          const liveShares = livePlacePosts.filter(p => p.postType === 'SHARE');
          const shares = [...liveShares, ...Array.from({ length: 20 }, (_, i) => ({ postId: String(i), postType: 'SHARE' }))];
          const reviews = [...liveReviews, review, ...Array.from({ length: 20 }, (_, i) => ({
            postId: 'older-review-' + i, postType: 'REVIEW', content: 'Đánh giá cũ ' + (i + 1),
          }))];
          const postTypeFilter = url.searchParams.get('postType');
          const items = postTypeFilter === 'REVIEW' ? reviews : postTypeFilter === 'SHARE' ? shares : [...shares, ...reviews];
          reply(200, placeRead === 'posts' ? page(items, url.searchParams)
            : placeRead === 'rating' ? { placeId: 'place-test', rating: 4.25, nReview: 1, summaryVersion: 1 } : detail);
          return;
        }
        const detail = state.places.find(p => p.id === placeId && p.recordStatus === 'ACTIVE');
        valid(Boolean(detail), 'Place not found', 404);
        entry.status = 200;
        if (placeRead === 'attributes') {
          reply(200, computePlaceAttributes(placeId, url.searchParams.get('expanded') === 'true'));
          return;
        }
        const placePosts = state.posts
          .filter(p => p.placeId === placeId && p.publishStatus === 'PUBLISHED')
          .flatMap(p => projectPlacePost(p, detail.businessStatus));
        if (placeRead === 'posts') {
          const wantedType = url.searchParams.get('postType');
          const filtered = wantedType ? placePosts.filter(p => p.postType === wantedType) : placePosts;
          reply(200, page(filtered, url.searchParams));
          return;
        }
        if (placeRead === 'rating') {
          const latestByAuthor = new Map();
          for (const p of state.posts.filter(item => item.placeId === placeId && item.publishStatus === 'PUBLISHED' && item.postType === 'REVIEW')) {
            if (!latestByAuthor.has(p.authorId)) latestByAuthor.set(p.authorId, p.authorScore);
          }
          const scores = [...latestByAuthor.values()];
          const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
          reply(200, { placeId, rating: avg, nReview: scores.length, summaryVersion: 1 });
          return;
        }
        reply(200, detail); return;
      }
      valid(validTokens.includes(token), 'Missing or invalid access token', 401);
      const actor = token.replace('access-', '');
      if (dropAfterCommit) { dispatch(method, path, url.searchParams, body, actor); entry.status = 0; entry.dropped = true; req.socket.destroy(); return; }
      if (method === 'POST' && path === '/api/place-proposals') {
        const key = entry.idempotencyKey;
        valid(typeof key === 'string' && key.length > 0, 'Idempotency-Key is required');
        const previous = state.proposals.find(item => item.actor === actor && item.key === key);
        if (previous) {
          valid(JSON.stringify(previous.body) === JSON.stringify(body), 'Idempotency key reused', 409);
          entry.status = 201; reply(201, previous.proposal); return;
        }
        valid(body.name && ['cafe', 'restaurant-food', 'fashion-store'].includes(body.primaryCategoryId) && body.imageIds?.length > 0, 'Missing Place information', 422);
        valid(body.imageIds.every(id => state.uploads.some(upload => upload.id === id && upload.ownerId === actor
          && upload.contentType.startsWith('image/'))), 'Invalid photo', 422);
        const hasPin = Object.hasOwn(body, 'latitude') || Object.hasOwn(body, 'longitude');
        valid(hasPin
          ? Number.isFinite(body.latitude) && Math.abs(body.latitude) <= 90 && Number.isFinite(body.longitude) && Math.abs(body.longitude) <= 180
          : typeof body.address === 'string' && body.address.trim(), 'Invalid location', 422);
        const proposal = { ...body, id: id('proposal'), status: 'PENDING', createdAt: stamp() };
        state.proposals.push({ actor, key, body, proposal });
        entry.status = 201; reply(201, proposal); return;
      }
      const proposalDecisionMatch = method === 'POST' && path.match(/^\/api\/place-proposals\/([^/]+)\/decision$/);
      if (proposalDecisionMatch) {
        if (actor !== 'admin-1') throw Object.assign(new Error('Chỉ Admin được quyết định đề xuất'), { status: 403, code: 'FORBIDDEN' });
        const key = entry.idempotencyKey;
        valid(typeof key === 'string' && key.length > 0 && key.length <= 128, 'Idempotency-Key is required');
        const proposalId = proposalDecisionMatch[1];
        const previous = state.decisionKeys.find(item => item.actor === actor && item.proposalId === proposalId && item.key === key);
        if (previous) {
          if (JSON.stringify(previous.body) !== JSON.stringify(body)) {
            throw Object.assign(new Error('Khóa đã dùng cho dữ liệu khác'), { status: 409, code: 'IDEMPOTENCY_CONFLICT' });
          }
          entry.status = 200; reply(200, previous.response); return;
        }
        const record = state.proposals.find(item => item.proposal.id === proposalId);
        if (!record) throw Object.assign(new Error('Không tìm thấy đề xuất'), { status: 404, code: 'PROPOSAL_NOT_FOUND' });
        if (record.proposal.status !== 'PENDING') {
          throw Object.assign(new Error('Đề xuất đã được xử lý'), { status: 409, code: 'PROPOSAL_ALREADY_DECIDED' });
        }
        const nowIso = stamp();
        const nowMs = Date.parse(nowIso);
        const pendingPosts = [...state.posts].reverse().filter(p => p.placeProposalId === proposalId && p.publishStatus === 'PENDING_PLACE');
        if (body.decision === 'APPROVE') {
          let targetPlace;
          if (body.targetPlaceId) {
            targetPlace = state.places.find(p => p.id === body.targetPlaceId && p.recordStatus === 'ACTIVE');
            if (!targetPlace) throw Object.assign(new Error('Không tìm thấy địa điểm đích'), { status: 404, code: 'PLACE_NOT_FOUND' });
          } else {
            const loc = body.location || { address: record.proposal.address, latitude: record.proposal.latitude, longitude: record.proposal.longitude };
            if (!loc.address || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) {
              throw Object.assign(new Error('Cần địa chỉ và tọa độ đã xác nhận'), { status: 422, code: 'INVALID_LOCATION' });
            }
            targetPlace = {
              id: id('place'),
              name: record.proposal.name,
              primaryCategoryId: record.proposal.primaryCategoryId,
              secondaryCategoryIds: record.proposal.secondaryCategoryIds || [],
              businessStatus: 'ACTIVE',
              recordStatus: 'ACTIVE',
              sourceProposalId: proposalId,
              location: { address: loc.address, latitude: loc.latitude, longitude: loc.longitude },
            };
            state.places.push(targetPlace);
          }
          record.proposal.status = 'APPROVED';
          record.proposal.placeId = targetPlace.id;
          for (const post of pendingPosts) {
            if (post.postType === 'REVIEW') {
              const last = state.reviewLedger.filter(l => l.authorId === post.authorId && l.placeId === targetPlace.id)
                .map(l => Date.parse(l.createdAt)).sort((a, b) => b - a)[0];
              if (last !== undefined && nowMs < last + 30 * 86400 * 1000) {
                const retryAt = new Date(last + 30 * 86400 * 1000).toISOString();
                post.publishStatus = 'DISCARDED';
                post.discardReason = 'REVIEW_COOLDOWN';
                post.discardRetryAt = retryAt;
                post.version = (post.version || 1) + 1;
                state.notifications.unshift({ id: id('notification'), recipientId: post.authorId, actorId: actor, type: 'PENDING_POST_DISCARDED', targetType: 'POST', targetId: post.id, reasonCode: 'REVIEW_COOLDOWN', retryAt, message: 'Bài REVIEW bị hủy do cooldown 30 ngày', read: false, createdAt: nowIso });
                continue;
              }
              state.reviewLedger.push({ authorId: post.authorId, placeId: targetPlace.id, postId: post.id, createdAt: nowIso });
            }
            post.placeId = targetPlace.id;
            post.placeProposalId = null;
            post.publishStatus = 'PUBLISHED';
            post.publishedAt = nowIso;
            post.version = (post.version || 1) + 1;
            state.notifications.unshift({ id: id('notification'), recipientId: post.authorId, actorId: actor, type: 'PENDING_POST_PUBLISHED', targetType: 'POST', targetId: post.id, message: 'Bài chờ đã được xuất bản', read: false, createdAt: nowIso });
          }
          state.notifications.unshift({ id: id('notification'), recipientId: record.actor, actorId: actor, type: 'PLACE_PROPOSAL_APPROVED', targetType: 'PLACE', targetId: targetPlace.id, message: 'Đề xuất địa điểm đã được phê duyệt', read: false, createdAt: nowIso });
        } else if (body.decision === 'REJECT') {
          if (!body.reason || !String(body.reason).trim()) throw Object.assign(new Error('Cần lý do từ chối'), { status: 422, code: 'VALIDATION_ERROR' });
          record.proposal.status = 'REJECTED';
          record.proposal.rejectionReason = String(body.reason).trim();
          for (const post of pendingPosts) {
            post.publishStatus = 'DISCARDED';
            post.discardReason = 'PROPOSAL_REJECTED';
            post.version = (post.version || 1) + 1;
            state.notifications.unshift({ id: id('notification'), recipientId: post.authorId, actorId: actor, type: 'PENDING_POST_DISCARDED', targetType: 'POST', targetId: post.id, reasonCode: 'PROPOSAL_REJECTED', message: `Bài chờ bị hủy: ${record.proposal.rejectionReason}`, read: false, createdAt: nowIso });
          }
          state.notifications.unshift({ id: id('notification'), recipientId: record.actor, actorId: actor, type: 'PLACE_PROPOSAL_REJECTED', targetType: 'PLACE_PROPOSAL', targetId: proposalId, reasonCode: 'PROPOSAL_REJECTED', message: `Đề xuất bị từ chối: ${record.proposal.rejectionReason}`, read: false, createdAt: nowIso });
        } else {
          throw Object.assign(new Error('Quyết định chỉ chấp nhận APPROVE hoặc REJECT'), { status: 422, code: 'VALIDATION_ERROR' });
        }
        const snapshot = { ...record.proposal };
        state.decisionKeys.push({ actor, proposalId, key, body, response: snapshot });
        entry.status = 200; reply(200, snapshot); return;
      }
      if (method === 'POST' && path === '/api/posts' && ['postType', 'placeId', 'placeProposalId', 'visibility', 'review', 'mediaIds'].some(field => Object.hasOwn(body, field))) {
        const reject = (code, status = 422) => { throw Object.assign(new Error(`Invalid place-linked Post payload: ${code}`), { status, code }); };
        const key = entry.idempotencyKey;
        valid(typeof key === 'string' && key.length > 0 && key.length <= 128, 'Idempotency-Key is required for place-linked Posts');
        const previous = state.postKeys.find(item => item.actor === actor && item.key === key);
        if (previous) {
          if (JSON.stringify(previous.body) !== JSON.stringify(body)) reject('IDEMPOTENCY_KEY_REUSED', 409);
          entry.status = 201; reply(201, previous.response); return;
        }
        if (!['SHARE', 'REVIEW'].includes(body.postType)) reject('INVALID_POST_PAYLOAD');
        const linked = ['placeId', 'placeProposalId'].filter(field => Object.hasOwn(body, field));
        if (linked.length !== 1 || typeof body[linked[0]] !== 'string' || !body[linked[0]].trim()) reject('INVALID_PLACE_REFERENCE');
        if (!['PUBLIC', 'FRIENDS'].includes(body.visibility)) reject('INVALID_VISIBILITY');
        if (body.postType === 'SHARE' && Object.hasOwn(body, 'review')) reject('INVALID_POST_PAYLOAD');
        const score = body.review?.authorScore;
        if (body.postType === 'REVIEW' && !(Number.isInteger(score) && score >= 1 && score <= 5)) reject('INVALID_REVIEW_SCORE');
        if (!body.content?.trim() && !body.mediaIds?.length) reject('INVALID_POST_PAYLOAD');
        const mediaUrls = (body.mediaIds || []).map(mediaId => {
          const upload = state.uploads.find(item => item.id === mediaId);
          if (!upload || upload.ownerId !== actor) reject('INVALID_POST_PAYLOAD');
          return upload.url;
        });
        let targetCategories = ['cafe'];
        if (body.placeId) {
          const targetPlace = state.places.find(p => p.id === body.placeId && p.recordStatus === 'ACTIVE');
          if (!targetPlace) reject('PLACE_NOT_FOUND', 404);
          targetCategories = [targetPlace.primaryCategoryId || 'cafe', ...(targetPlace.secondaryCategoryIds || [])];
          if (body.postType === 'REVIEW') {
            const last = state.reviewLedger.filter(l => l.authorId === actor && l.placeId === body.placeId)
              .map(l => Date.parse(l.createdAt)).sort((a, b) => b - a)[0];
            if (last !== undefined && Date.now() < last + 30 * 86400 * 1000) {
              throw Object.assign(new Error('REVIEW cooldown active'), { status: 409, code: 'REVIEW_COOLDOWN', details: { retryAt: new Date(last + 30 * 86400 * 1000).toISOString() } });
            }
          }
        }
        if (body.placeProposalId) {
          const proposal = state.proposals.find(item => item.proposal.id === body.placeProposalId);
          if (!proposal) reject('RESOURCE_NOT_FOUND', 404);
          if (proposal.actor !== actor) reject('PERMISSION_DENIED', 403);
          if (proposal.proposal.status !== 'PENDING') reject('PROPOSAL_ALREADY_DECIDED', 409);
          targetCategories = [proposal.proposal.primaryCategoryId || 'cafe', ...(proposal.proposal.secondaryCategoryIds || [])];
        }
        const reviewAttributes = [];
        if (body.postType === 'REVIEW' && body.review?.attributes !== undefined) {
          if (!Array.isArray(body.review.attributes) || body.review.attributes.length > 12) reject('INVALID_ATTRIBUTE');
          const allowedAttrIds = new Set(targetCategories.flatMap(cat => (fixtureCategoryAttributes[cat] || []).map(a => a.id)));
          const seen = new Set();
          for (const answer of body.review.attributes) {
            if (!answer || typeof answer !== 'object' || Object.keys(answer).some(k => !['attributeId', 'score'].includes(k))
              || typeof answer.attributeId !== 'string' || !allowedAttrIds.has(answer.attributeId)
              || seen.has(answer.attributeId) || !Number.isInteger(answer.score) || answer.score < 1 || answer.score > 5) {
              reject('INVALID_ATTRIBUTE');
            }
            seen.add(answer.attributeId);
            reviewAttributes.push({ attributeId: answer.attributeId, score: answer.score });
          }
        }
        const pending = Boolean(body.placeProposalId), now = stamp();
        const post = { id: id('post'), authorId: actor, content: body.content || '', mediaUrls, privacy: body.visibility, customAudienceUserIds: [], taggedUserIds: [], groupId: null, pageId: null, sharedPostId: null, sharedReelId: null, pinned: false, commentCount: 0, reactionCount: 0, shareCount: 0, createdAt: now, updatedAt: now,
          postType: body.postType, placeId: body.placeId || null, placeProposalId: body.placeProposalId || null, publishStatus: pending ? 'PENDING_PLACE' : 'PUBLISHED', version: 1, authorScore: score ?? null, reviewAttributes };
        state.posts.unshift(post);
        if (!pending && body.postType === 'REVIEW') {
          state.reviewLedger.push({ authorId: actor, placeId: body.placeId, postId: post.id, createdAt: now });
        }
        const response = { postId: post.id, postType: post.postType, ...(pending ? { placeProposalId: post.placeProposalId } : { placeId: post.placeId }), visibility: post.privacy, publishStatus: post.publishStatus, editCount: 0, version: 1 };
        state.postKeys.push({ actor, key, body, response });
        entry.status = 201; reply(201, response); return;
      }
      const visibilityMatch = method === 'PATCH' && path.match(/^\/api\/posts\/([^/]+)\/visibility$/);
      if (visibilityMatch) {
        const reject = (code, status = 422, message = `Invalid visibility patch: ${code}`, details) => {
          throw Object.assign(new Error(message), { status, code, details });
        };
        const key = entry.idempotencyKey;
        valid(typeof key === 'string' && key.length > 0 && key.length <= 128, 'Idempotency-Key is required for visibility updates');
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['visibility', 'expectedVersion'].includes(k))) {
          reject('INVALID_POST_PAYLOAD');
        }
        if (!['PUBLIC', 'FRIENDS'].includes(body.visibility)) reject('INVALID_VISIBILITY');
        if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) reject('INVALID_POST_PAYLOAD');
        const postId = visibilityMatch[1];
        const previous = state.visibilityKeys.find(item => item.actor === actor && item.key === key);
        if (previous) {
          if (previous.postId !== postId || JSON.stringify(previous.body) !== JSON.stringify(body)) reject('IDEMPOTENCY_KEY_REUSED', 409);
          entry.status = 200; reply(200, previous.response); return;
        }
        const post = state.posts.find(item => item.id === postId && item.postType);
        if (!post) reject('RESOURCE_NOT_FOUND', 404, 'Post not found');
        if (post.publishStatus !== 'PUBLISHED') {
          if (post.authorId !== actor) reject('RESOURCE_NOT_FOUND', 404, 'Post not found');
          reject('INVALID_POST_PAYLOAD', 409, 'Only published posts can change visibility');
        }
        if (post.authorId !== actor) reject('PERMISSION_DENIED', 403, 'Only the author can change post visibility');
        const currentVersion = post.version || 1;
        if (body.expectedVersion !== currentVersion) {
          reject('CONCURRENT_MODIFICATION', 409, 'Post version has changed', { currentVersion });
        }
        if (post.privacy === 'PUBLIC' && body.visibility === 'FRIENDS') {
          reject('VISIBILITY_DOWNGRADE_NOT_ALLOWED', 409, 'Cannot change visibility from PUBLIC to FRIENDS after publication');
        }
        if (post.privacy === 'FRIENDS' && body.visibility === 'PUBLIC') {
          post.privacy = 'PUBLIC';
          post.version = currentVersion + 1;
          post.updatedAt = stamp();
        }
        const response = {
          postId: post.id, postType: post.postType, author: { id: post.authorId }, visibility: post.privacy,
          placeId: post.placeId || undefined, publishStatus: post.publishStatus, publishedAt: post.createdAt,
          version: post.version || 1, content: post.content || undefined, mediaUrls: post.mediaUrls,
          ...(post.postType === 'REVIEW' ? { review: { authorScore: post.authorScore, attributes: post.reviewAttributes || [] } } : {}),
        };
        state.visibilityKeys.push({ actor, key, postId, body, response });
        entry.status = 200; reply(200, response); return;
      }
      if (/^\/api\/media\/[^/]+\/content\/[^/]+$/.test(path) && method === 'GET') {
        const upload = state.uploads.find(item => item.url === path); valid(upload, 'Media not found', 404);
        const linked = state.posts.filter(post => post.mediaUrls.includes(path));
        valid(upload.ownerId === actor && !linked.length || linked.some(post => post.authorId === actor || post.privacy === 'PUBLIC' || post.privacy === 'FRIENDS' && friends(actor).includes(post.authorId) || post.privacy === 'CUSTOM' && post.customAudienceUserIds.includes(actor)), 'Media is not visible to this account', 403);
        entry.status = 200; entry.actor = actor;
        res.writeHead(200, { 'Content-Type': upload.contentType, 'Cache-Control': 'private, no-store' }); res.end(png); return;
      }
      const data = dispatch(method, path, url.searchParams, body, actor);
      entry.status = method === 'POST' && ['/api/posts', '/api/comments', '/api/chat/conversations', '/api/moderation/reports'].includes(path) ? 201 : 200;
      if (/^\/api\/users\/[^/]+\/friend-ids$/.test(path)) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); } else reply(entry.status, data);
    } catch (error) { if (entry) entry.status = error.status || 500; reply(error.status || 500, error.message, false, error.code, error.details, error.errors); }
  });
  const ws = new WebSocketServer({ noServer: true, handleProtocols: protocols => protocols.has('v12.stomp') ? 'v12.stomp' : false });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, origin);
    const token = req.headers['sec-websocket-protocol']?.split(',').map(value => value.trim()).find(value => value.startsWith('auth.'))?.slice(5);
    state.wsEvents.push({ event: 'upgrade', endpoint: url.pathname, tokenValid: validTokens.includes(token), at: stamp() });
    if (url.search || !['/ws/websocket', '/ws-notifications/websocket'].includes(url.pathname) || !validTokens.includes(token)) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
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
          else if (command === 'SUBSCRIBE') { valid(socket.endpoint.startsWith('/ws-notifications') ? headers.destination === '/user/queue/notifications' : ['/user/queue/messages', '/user/queue/chat-requests', '/user/queue/read-receipts', '/user/queue/errors'].includes(headers.destination), 'Unsupported subscription'); socket.subscriptions.set(headers.id, headers.destination); }
          else if (command === 'UNSUBSCRIBE') socket.subscriptions.delete(headers.id);
          else if (command === 'DISCONNECT') { if (headers.receipt) frame(socket, 'RECEIPT', { 'receipt-id': headers.receipt }); socket.close(); continue; }
          else if (command === 'SEND') {
            valid(socket.endpoint === '/ws/websocket' && headers.destination === '/app/chat.send', 'Unsupported SEND');
            const body = JSON.parse(bodyParts.join('\n\n')), entry = { method: 'STOMP', path: headers.destination, query: {}, body, status: 200 }; state.requests.push(entry);
            const failIndex = failures.findIndex(f => ['STOMP', 'SEND'].includes(f.method) && f.path === headers.destination);
            if (failIndex !== -1) { const failure = failures.splice(failIndex, 1)[0]; entry.status = failure.status || 500; throw new Error(failure.message || 'Lỗi gửi tin kiểm thử'); }
            const conversation = find('conversations', body.conversationId); valid(conversation.participantIds.includes(socket.actor), 'Not a participant'); valid(body.content?.trim() || body.mediaUrl, 'Text or attachment required');
            // Like ChatStompController: a refused message is neither stored nor broadcast; the sender
            // learns why on /user/queue/errors and the connection stays open.
            if (conversation.type === 'PRIVATE' && conversation.participantIds.length === 2) {
              try { requireDirect(socket.actor, conversation.participantIds.find(p => p !== socket.actor)); }
              catch (refused) {
                entry.status = refused.status;
                state.wsEvents.push({ event: 'refused', actor: socket.actor, code: refused.code, at: stamp() });
                pushTo(socket.actor, '/user/queue/errors', { conversationId: conversation.id, clientMessageId: body.clientMessageId || null, status: refused.status, code: refused.code, message: refused.message });
                continue;
              }
            }
            const message = { id: id('message'), conversationId: conversation.id, senderId: socket.actor, content: body.content || null, mediaUrl: body.mediaUrl || null, storyReplyId: null, storyReplyPreviewUrl: null, sentAt: stamp(), readBy: [], deleted: false };
            state.messages.push(message); conversation.lastMessagePreview = message.content?.slice(0, 100) || 'Đã gửi tệp đính kèm'; conversation.lastMessageAt = message.sentAt;
            for (const client of sockets) if (conversation.participantIds.includes(client.actor)) for (const [subscription, destination] of client.subscriptions) if (destination === '/user/queue/messages') frame(client, 'MESSAGE', { subscription, destination, 'message-id': message.id, 'content-type': 'application/json' }, JSON.stringify(message));
          } else throw new Error(`Unsupported STOMP ${command}`);
          if (headers.receipt) frame(socket, 'RECEIPT', { 'receipt-id': headers.receipt });
        } catch (error) { state.wsEvents.push({ event: 'rejected', actor: socket.actor, endpoint: socket.endpoint, message: error.message, at: stamp() }); frame(socket, 'ERROR', { message: error.message, ...(headers.receipt ? { 'receipt-id': headers.receipt } : {}) }, error.message); }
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
