import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notificationHref } from '../src/lib/notification-link.ts';

test('old outing notifications stay on the list instead of linking to a removed page', () => {
  const item = { type: 'OUTING', targetType: 'OUTING', targetId: 'group 1' };
  assert.equal(notificationHref(item), '/notifications');
  assert.equal(notificationHref({ ...item, restricted: true }), '/notifications');
});

test('restricted notifications never link to the withheld content', () => {
  assert.equal(notificationHref({ type: 'TAG', targetType: null, targetId: null, restricted: true }), '/notifications');
  // Even if a stale client still had the ids, the restricted flag wins.
  assert.equal(notificationHref({ type: 'TAG', targetType: 'POST', targetId: 'p1', actorId: 'alice', restricted: true }), '/notifications');
  assert.equal(notificationHref({ type: 'PLACE_PROPOSAL', targetType: 'PROPOSAL', targetId: 'proposal-1', restricted: true }), '/notifications');
});

function withProposalsPreview(flag, run) {
  const previous = process.env.NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW;
  if (flag === undefined) delete process.env.NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW;
  else process.env.NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW = flag;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW;
    else process.env.NEXT_PUBLIC_PROPOSALS_FIXTURE_PREVIEW = previous;
  }
}

test('post, place, proposal, profile, request and message links', () => {
  assert.equal(notificationHref({ type: 'COMMENT', targetType: 'POST', targetId: 'p 1' }), '/post/p%201');
  assert.equal(notificationHref({ type: 'PENDING_POST', targetType: 'POST', targetId: 'p2' }), '/post/p2');
  assert.equal(notificationHref({ type: 'PLACE_PROPOSAL', targetType: 'PLACE', targetId: 'place-1' }), '/places/place-1');
  assert.equal(notificationHref({ type: 'PLACE_RECOMMENDATION', targetType: 'PLACE', targetId: 'quiet cafe' }), '/places/quiet%20cafe');
  for (const flag of [undefined, '', '0', 'true', '1']) {
    withProposalsPreview(flag, () => {
      assert.equal(notificationHref({ type: 'PLACE_PROPOSAL', targetType: 'PROPOSAL', targetId: 'proposal-1' }), '/proposals');
    });
  }
  assert.equal(notificationHref({ type: 'FOLLOW', targetType: 'USER', targetId: 'alice', actorId: 'alice' }), '/profile/alice');
  assert.equal(notificationHref({ type: 'FRIEND_REQUEST', actorId: 'alice' }), '/friends/requests');
  assert.equal(notificationHref({ type: 'MESSAGE', targetType: 'CONVERSATION', targetId: 'c1' }, 'bob'), '/messages/bob');
  assert.equal(notificationHref({ type: 'MESSAGE', targetType: 'CONVERSATION', targetId: 'c1' }), '/messages');
});

test('a POST notification without a target id stays on the list instead of /post/', () => {
  assert.equal(notificationHref({ type: 'TAG', targetType: 'POST', targetId: null }), '/notifications');
  assert.equal(notificationHref({ type: 'FOLLOW', targetType: 'USER' }), '/notifications');
});

test('SE214-45 chat request and Fanpage DM notification links', () => {
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST', targetType: 'CHAT_REQUEST', targetId: 'req-1', actorId: 'u2' }),
    '/messages?tab=requests',
  );
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST', targetType: 'CHAT_REQUEST', targetId: 'req-1', restricted: true }),
    '/notifications',
  );
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm:u1:u2', actorId: 'u2', restricted: true }, 'u2', 'u1'),
    '/notifications',
  );

  // Personal CHAT_REQUEST_ACCEPTED
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm:u1:u2', actorId: 'u2' }, 'u2'),
    '/messages/u2',
  );
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm:u1:u2', actorId: 'u2' }),
    '/messages/u2',
  );
  assert.equal(
    notificationHref({ type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm:u1:u2', actorId: null }),
    '/messages',
  );

  // Fanpage CHAT_REQUEST_ACCEPTED: customer vs manager
  assert.equal(
    notificationHref(
      { type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:u-4', actorId: 'u-4' },
      undefined,
      'u-4',
    ),
    '/messages/dm-page%3Afp-1%3Au-4',
  );
  assert.equal(
    notificationHref(
      { type: 'CHAT_REQUEST_ACCEPTED', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:u-4', actorId: 'u-4' },
      undefined,
      'u-1',
    ),
    '/messages/dm-page%3Afp-1%3Au-4?fanpage=fp-1',
  );

  // Fanpage MESSAGE: customer vs manager
  assert.equal(
    notificationHref(
      { type: 'MESSAGE', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:u-4', actorId: 'fp-1' },
      undefined,
      'u-4',
    ),
    '/messages/dm-page%3Afp-1%3Au-4',
  );
  assert.equal(
    notificationHref(
      { type: 'MESSAGE', targetType: 'CONVERSATION', targetId: 'dm-page:fp-1:u-4', actorId: 'u-4' },
      undefined,
      'u-1',
    ),
    '/messages/dm-page%3Afp-1%3Au-4?fanpage=fp-1',
  );
});

test('C-06: accepted friend request, discarded post, comment with postId, and message actorId deep-links', () => {
  // Accepted friend request carries targetType=USER -> profile instead of /friends/requests
  assert.equal(
    notificationHref({ type: 'FRIEND_REQUEST', targetType: 'USER', targetId: 'alice', actorId: 'alice' }),
    '/profile/alice',
  );
  // Pending friend request without targetType=USER still opens /friends/requests
  assert.equal(
    notificationHref({ type: 'FRIEND_REQUEST', targetType: 'FRIENDSHIP', targetId: 'req-1', actorId: 'alice' }),
    '/friends/requests',
  );
  // Discarded post navigates to /proposals
  assert.equal(
    notificationHref({ type: 'POST_DISCARDED', targetType: 'PROPOSAL', targetId: 'prop-9' }),
    '/proposals',
  );
  // Comment notification carrying postId opens /post/{postId}
  assert.equal(
    notificationHref({ type: 'COMMENT', targetType: 'COMMENT', targetId: 'c-1', postId: 'post-77' }),
    '/post/post-77',
  );
  // Personal MESSAGE without explicit peer falls back to actorId
  assert.equal(
    notificationHref({ type: 'MESSAGE', targetType: 'CONVERSATION', targetId: 'c-9', actorId: 'bob' }),
    '/messages/bob',
  );
});
