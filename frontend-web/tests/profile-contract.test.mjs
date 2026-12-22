import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PROFILE_GENDERS,
  PROFILE_IMAGE_MAX_BYTES,
  PROFILE_IMAGE_TYPES,
  buildProfileUpdatePayload,
  formatProfileDob,
  genderLabel,
  localTodayIso,
  mapProfileError,
  parseProfileGender,
  validateProfileImageFile,
} from '../src/lib/profile-contract.ts';

const base = { name: 'Thiên Sơn', bio: 'Hồ sơ', location: 'TP. Hồ Chí Minh' };

// Review Focus #1: UpdateProfileRequest binds `LocalDate dob` and `Gender gender`.
// Spring/Jackson answers HTTP 400 for "", so a blank value must be omitted, never sent.
test('buildProfileUpdatePayload never emits an empty string for dob or gender', () => {
  const blank = buildProfileUpdatePayload({ ...base, dob: '', gender: '' });
  assert.equal(blank.ok, true);
  assert.equal('dob' in blank.payload, false);
  assert.equal('gender' in blank.payload, false);

  const whitespace = buildProfileUpdatePayload({ ...base, dob: '   ', gender: '  ' });
  assert.equal(whitespace.ok, true);
  assert.equal('dob' in whitespace.payload, false);
  assert.equal('gender' in whitespace.payload, false);

  assert.deepEqual(buildProfileUpdatePayload(base), { ok: true, payload: { fullName: 'Thiên Sơn', bio: 'Hồ sơ', location: 'TP. Hồ Chí Minh' } });
});

test('buildProfileUpdatePayload trims text and accepts a calendar-valid dob plus a known gender', () => {
  const result = buildProfileUpdatePayload({
    name: '  Thiên Sơn  ', bio: '  Hồ sơ  ', location: '  Hà Nội  ', workplace: '  UIT  ',
    dob: '2002-05-14', gender: 'FEMALE', readReceiptsEnabled: false,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.payload, {
    fullName: 'Thiên Sơn', bio: 'Hồ sơ', location: 'Hà Nội', workplace: 'UIT',
    dob: '2002-05-14', gender: 'FEMALE', readReceiptsEnabled: false,
  });
  assert.deepEqual(buildProfileUpdatePayload({ ...base, gender: 'male' }), {
    ok: false, error: 'Giới tính không hợp lệ.',
  });
});

test('buildProfileUpdatePayload rejects a blank name, a malformed date and a future date', () => {
  assert.deepEqual(buildProfileUpdatePayload({ ...base, name: '   ' }), { ok: false, error: 'Tên hiển thị không được để trống.' });
  for (const dob of ['2026-99-99', '2002-02-30', '14/05/2002', '2002-5-4', '2002-05-14T00:00:00Z']) {
    assert.deepEqual(buildProfileUpdatePayload({ ...base, dob }), { ok: false, error: 'Ngày sinh phải theo định dạng YYYY-MM-DD và là ngày có thật.' }, dob);
  }
  assert.deepEqual(buildProfileUpdatePayload({ ...base, dob: '2999-01-01' }), { ok: false, error: 'Ngày sinh không được ở tương lai.' });
  const today = localTodayIso();
  assert.equal(buildProfileUpdatePayload({ ...base, dob: today }).ok, true);
});

test('buildProfileUpdatePayload enforces the user-service string bounds', () => {
  assert.equal(buildProfileUpdatePayload({ ...base, name: 'a'.repeat(61) }).ok, false);
  assert.equal(buildProfileUpdatePayload({ ...base, bio: 'a'.repeat(241) }).ok, false);
  assert.equal(buildProfileUpdatePayload({ ...base, location: 'a'.repeat(81) }).ok, false);
  assert.equal(buildProfileUpdatePayload({ ...base, workplace: 'a'.repeat(121) }).ok, false);
  assert.equal(buildProfileUpdatePayload({ ...base, name: 'a'.repeat(60) }).ok, true);
  assert.equal(buildProfileUpdatePayload({ ...base, workplace: '' }).payload.workplace, '');
});

// Review Focus #2: MediaService.java:56-61 allows AVATAR/COVER as JPEG/PNG/GIF/WebP up to 10 MB.
test('validateProfileImageFile matches the AVATAR/COVER whitelist and 10 MB ceiling', () => {
  assert.equal(PROFILE_IMAGE_MAX_BYTES, 10 * 1024 * 1024);
  assert.deepEqual([...PROFILE_IMAGE_TYPES], ['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
  for (const type of PROFILE_IMAGE_TYPES) {
    assert.equal(validateProfileImageFile({ type, size: 1024, name: 'a.png' }, 'AVATAR'), null, type);
    assert.equal(validateProfileImageFile({ type, size: PROFILE_IMAGE_MAX_BYTES, name: 'a.png' }, 'COVER'), null, type);
  }
  assert.match(validateProfileImageFile({ type: 'video/mp4', size: 1024, name: 'a.mp4' }, 'AVATAR'), /JPG, PNG, GIF/);
  assert.match(validateProfileImageFile({ type: 'image/svg+xml', size: 1024, name: 'a.svg' }, 'COVER'), /JPG, PNG, GIF/);
  assert.match(validateProfileImageFile({ type: 'image/png', size: 0, name: 'empty.png' }, 'AVATAR'), /rỗng|dung lượng/);
  assert.match(validateProfileImageFile({ type: 'image/png', size: PROFILE_IMAGE_MAX_BYTES + 1, name: 'big.png' }, 'COVER'), /10 MB/);
  assert.match(validateProfileImageFile({ type: 'image/png', size: PROFILE_IMAGE_MAX_BYTES + 1 }, 'AVATAR'), /Ảnh đại diện/);
  assert.match(validateProfileImageFile({ type: 'image/png', size: PROFILE_IMAGE_MAX_BYTES + 1 }, 'COVER'), /Ảnh bìa/);
});

test('parseProfileGender only accepts the user-service Gender enum', () => {
  assert.deepEqual([...PROFILE_GENDERS], ['MALE', 'FEMALE', 'OTHER']);
  assert.equal(parseProfileGender('MALE'), 'MALE');
  assert.equal(parseProfileGender('OTHER'), 'OTHER');
  for (const value of ['male', 'UNKNOWN', '', null, undefined, 3, {}]) assert.equal(parseProfileGender(value), undefined);
});

test('genderLabel and formatProfileDob render clean Vietnamese values and stay empty when absent', () => {
  assert.equal(genderLabel('MALE'), 'Nam');
  assert.equal(genderLabel('FEMALE'), 'Nữ');
  assert.equal(genderLabel('OTHER'), 'Khác');
  assert.equal(genderLabel(undefined), '');
  assert.equal(formatProfileDob('2002-05-14'), '14/05/2002');
  for (const value of ['', undefined, 'not-a-date', '2002-5-4', '2026-02-30']) assert.equal(formatProfileDob(value), '');
});

// Review Focus #4: a permanent denial must never surface raw English internals.
test('mapProfileError separates permanent post denial from a transient failure', () => {
  const denied = 'Bài viết không tồn tại hoặc bạn không có quyền xem.';
  assert.equal(mapProfileError(Object.assign(new Error('Post not found'), { status: 404 }), 'post-access'), denied);
  assert.equal(mapProfileError(Object.assign(new Error('Forbidden'), { status: 403 }), 'post-access'), denied);
  const transient = mapProfileError(Object.assign(new Error('gateway exploded'), { status: 500 }), 'post-access');
  assert.doesNotMatch(transient, /gateway exploded|Post not found|Forbidden|undefined/);
  assert.match(mapProfileError(new TypeError('Failed to fetch'), 'post-access'), /kết nối mạng/);
});

test('mapProfileError names the media limit and the unsupported format', () => {
  assert.match(mapProfileError(Object.assign(new Error('Maximum upload size exceeded'), { status: 413 }), 'avatar'), /10 MB/);
  assert.match(mapProfileError(Object.assign(new Error('Unsupported file type: image/svg+xml'), { status: 415 }), 'cover'), /JPG, PNG, GIF/);
  assert.match(mapProfileError(Object.assign(new Error('Unauthorized'), { status: 401 }), 'save'), /Phiên đăng nhập/);
  const generic = mapProfileError(Object.assign(new Error('Internal Server Error'), { status: 500 }), 'save');
  assert.doesNotMatch(generic, /Internal Server Error|undefined/);
  assert.equal(typeof generic, 'string');
  assert.ok(generic.length > 0);
});

test('localTodayIso formats local YYYY-MM-DD with zero-padded month and day', () => {
  assert.equal(localTodayIso(new Date(2026, 0, 5, 2, 30)), '2026-01-05');
  assert.equal(localTodayIso(new Date(2026, 10, 24, 0, 15)), '2026-11-24');
});
