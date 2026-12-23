import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import { createReviewAssistApi } from '../src/lib/review-assist-api.ts';

const content = 'Quán ồn nhưng cà phê ngon. Mình là nhân viên ca tối ở đây.';
const score = { attributeId: 'quiet-space', attributeName: 'Không gian yên tĩnh', suggestedScore: 1, evidence: 'Quán ồn' };
const hint = { kind: 'WORKPLACE', evidence: 'Mình là nhân viên ca tối ở đây' };

test('review assist posts the exact scores and privacy contracts', async () => {
  const calls = [];
  const api = createReviewAssistApi({ async request(path, options) {
    calls.push({ path, ...options });
    return path.endsWith('/scores') ? [score] : [hint];
  } });
  const signal = new AbortController().signal;
  assert.deepEqual(await api.suggestScores('place-1', content, signal), [score]);
  assert.deepEqual(await api.checkReviewPrivacy(content, 'FRIENDS', signal), [hint]);
  assert.deepEqual(calls, [
    { path: '/api/recommendations/review-assist/scores', method: 'POST', body: { placeId: 'place-1', content }, signal },
    { path: '/api/recommendations/review-assist/privacy', method: 'POST', body: { content, visibility: 'FRIENDS' }, signal },
  ]);
});

test('review assist rejects malformed score and privacy results as 502', async () => {
  let payload;
  const api = createReviewAssistApi({ request: async () => payload });
  const invalidResponse = error => error instanceof ApiError && error.status === 502;

  for (const invalid of [null, { data: [score] }, [null], [{ ...score, attributeId: '' }],
    [{ ...score, attributeName: null }], [{ ...score, suggestedScore: 6 }], [{ ...score, suggestedScore: 2.5 }],
    [{ ...score, suggestedScore: '1' }], [{ ...score, evidence: '' }]]) {
    payload = invalid;
    await assert.rejects(api.suggestScores('place-1', content), invalidResponse);
  }

  for (const invalid of [undefined, [false], [{ ...hint, kind: 'UNKNOWN' }], [{ ...hint, evidence: 1 }]]) {
    payload = invalid;
    await assert.rejects(api.checkReviewPrivacy(content, 'FRIENDS'), invalidResponse);
  }

  payload = [];
  assert.deepEqual(await api.suggestScores('place-1', content), []);
  assert.deepEqual(await api.checkReviewPrivacy(content, 'PUBLIC'), []);
});
