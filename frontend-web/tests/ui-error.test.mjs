import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NETWORK_OFFLINE_CODE, sanitizeUiError, transportErrorMessage, userSafeError } from '../src/lib/ui-error.ts';

test('sanitizeUiError strips HTTP 5xx and technical backend leaks while keeping 4xx Vietnamese copy', () => {
  assert.equal(
    sanitizeUiError({ status: 500, message: 'Internal error: No fallback available.' }, 'Không tải được dữ liệu.'),
    'Không tải được dữ liệu.',
  );
  assert.equal(
    sanitizeUiError(new Error('org.springframework.web.client.ResourceAccessException'), 'Lỗi tạm thời.'),
    'Lỗi tạm thời.',
  );
  assert.equal(
    sanitizeUiError(new Error('com.socialapp.post.service.PostService failure'), 'Lỗi tạm thời.'),
    'Lỗi tạm thời.',
  );
  assert.equal(
    sanitizeUiError({ status: 400, message: 'Nội dung bài viết không được để trống.' }, 'Lỗi mặc định.'),
    'Nội dung bài viết không được để trống.',
  );
});

test('userSafeError and transportErrorMessage localize 409 duplicates, offline, 5xx, and known server errors', () => {
  assert.match(transportErrorMessage({ code: NETWORK_OFFLINE_CODE, message: 'Failed to fetch' }) || '', /kết nối mạng/i);
  assert.match(transportErrorMessage(new TypeError('Failed to fetch')) || '', /kết nối mạng/i);
  assert.match(transportErrorMessage({ status: 503, message: 'Service Unavailable' }) || '', /đang bận|tạm gián đoạn/i);
  assert.equal(transportErrorMessage({ status: 400, message: 'Bad' }), null);

  assert.match(userSafeError({ status: 409, code: 'EMAIL_ALREADY_IN_USE', message: 'Email already in use' }), /Email này đã được sử dụng/);
  assert.match(userSafeError({ status: 409, code: 'PHONE_ALREADY_IN_USE', message: 'Phone already exists' }), /Số điện thoại này đã được sử dụng/);
  assert.match(userSafeError({ status: 409, message: 'Email already registered' }), /Email này đã được sử dụng/);
  assert.match(userSafeError({ status: 409, message: 'Phone number already in use' }), /Số điện thoại này đã được sử dụng/);
  assert.match(userSafeError({ status: 409, message: 'Friend request is not pending' }), /đã được xử lý trước đó/);
  assert.match(userSafeError({ status: 400, message: 'Content exceeds the 500 character limit' }), /500 ký tự/);
  assert.match(userSafeError({ status: 400, message: 'Cannot follow yourself' }), /chính mình/);

  // Raw English 4xx falls back instead of leaking technical/English backend text
  assert.equal(userSafeError({ status: 400, message: 'Unexpected field fooBar' }, 'Thao tác thất bại.'), 'Thao tác thất bại.');
  // Vietnamese 4xx guidance stays intact
  assert.equal(
    userSafeError({ status: 400, message: 'Bạn chỉ được đánh giá lại sau 30 ngày.' }, 'Thao tác thất bại.'),
    'Bạn chỉ được đánh giá lại sau 30 ngày.',
  );
});
