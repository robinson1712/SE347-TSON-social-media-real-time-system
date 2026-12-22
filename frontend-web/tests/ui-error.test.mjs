import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import { sanitizeUiError } from '../src/lib/ui-error.ts';

const VI_FALLBACK = 'Không thể tải dữ liệu địa điểm.';
const EN_FALLBACK = 'Could not load place details.';

test('never leaks HTTP >= 500 messages regardless of content', () => {
  const cases = [
    new ApiError('Internal error: No fallback available.', 500),
    new ApiError('Unable to find instance for post-service', 503),
    new ApiError('Server down', 503),
    new ApiError('Bad Gateway', 502),
    { status: 504, message: 'Gateway timeout from upstream' },
    { status: 500, message: 'Một thông điệp bất kỳ từ 500' },
  ];
  for (const cause of cases) {
    assert.equal(sanitizeUiError(cause, VI_FALLBACK, 'vi'), VI_FALLBACK);
    assert.equal(sanitizeUiError(cause, EN_FALLBACK, 'en'), EN_FALLBACK);
  }
});

test('strips Resilience4j, Feign, Java, SQL, Python, network, and raw JSON/HTML leaks even without 5xx status', () => {
  const leakyMessages = [
    'Internal error: No fallback available.',
    'Unable to find instance for media-service',
    'CallNotPermittedException: CircuitBreaker post-service is OPEN',
    'org.springframework.web.client.ResourceAccessException: I/O error',
    'java.lang.NullPointerException: Cannot invoke method',
    'feign.RetryableException: connect timed out executing GET http://post-service',
    'ERROR: relation "places" does not exist (SQLSTATE 42P01)',
    'SELECT id FROM posts WHERE place_id = $1 failed',
    'Traceback (most recent call last):\n  File "app/main.py", line 42',
    'sqlalchemy.exc.OperationalError: connection refused',
    'TypeError: Cannot read properties of undefined (reading "id")',
    'HTTP 500 Internal Server Error',
    '<html><body>502 Bad Gateway</body></html>',
    '{"timestamp":"2026-12-17","status":500,"error":"Internal Server Error"}',
    'Unauthorized',
    'Server failure',
    'com.socialapp.post.exception.PostNotFoundException: post-123',
    'HTTP 404 Not Found',
    'HTTP 502 Bad Gateway',
    'Error from gateway/proxy upstream',
  ];

  for (const msg of leakyMessages) {
    assert.equal(
      sanitizeUiError(new Error(msg), VI_FALLBACK, 'vi'),
      VI_FALLBACK,
      `expected "${msg}" to be sanitized`,
    );
    assert.equal(
      sanitizeUiError(new ApiError(msg, 400), VI_FALLBACK, 'vi'),
      VI_FALLBACK,
      `expected 400 with technical text "${msg}" to be sanitized`,
    );
  }
});

test('preserves legitimate 4xx Vietnamese and user-facing validation messages', () => {
  const validMessages = [
    new ApiError('Đề xuất này đã được xử lý. Chỉ chọn được đề xuất đang chờ duyệt.', 400),
    new ApiError('Tên địa điểm đã tồn tại trong khu vực này.', 409),
    new ApiError('Bạn không có quyền truy cập mục này.', 403),
    new ApiError('Nhập mã đề xuất cần kiểm tra.', 0),
    new ApiError('Review content must be at most 4000 characters.', 422),
  ];

  for (const cause of validMessages) {
    assert.equal(sanitizeUiError(cause, VI_FALLBACK, 'vi'), cause.message);
  }
});

test('falls back to clean localized default copy when fallback argument is blank', () => {
  assert.equal(
    sanitizeUiError(new ApiError('Internal error: No fallback available.', 500), '', 'vi'),
    'Hệ thống đang gặp sự cố tạm thời. Vui lòng thử lại sau.',
  );
  assert.equal(
    sanitizeUiError(new ApiError('Internal error: No fallback available.', 500), '   ', 'en'),
    'Something went wrong. Please try again shortly.',
  );
  assert.equal(sanitizeUiError(null, VI_FALLBACK, 'vi'), VI_FALLBACK);
  assert.equal(sanitizeUiError(undefined, EN_FALLBACK, 'en'), EN_FALLBACK);
});

test('userSafeError separates no connection, failing service and known business errors in both languages', async () => {
  const { userSafeError, transportErrorMessage } = await import('../src/lib/ui-error.ts');
  const offline = new ApiError('Không có kết nối mạng.', 0, 'NETWORK_OFFLINE');
  const cases = [
    [offline, /kết nối mạng/, /network/i],
    [new TypeError('Failed to fetch'), /kết nối mạng/, /connection/i],
    [new ApiError('Internal error: No fallback available.', 500), /tạm gián đoạn/, /temporarily unavailable/],
    [new ApiError('Unable to find instance for user-service', 503), /tạm gián đoạn/, /temporarily unavailable/],
  ];
  for (const [cause, vi, en] of cases) {
    const viText = userSafeError(cause, VI_FALLBACK, 'vi');
    const enText = userSafeError(cause, EN_FALLBACK, 'en');
    assert.match(viText, vi);
    assert.match(enText, en);
    assert.doesNotMatch(viText + enText, /backend|http|exception|sql|gateway|feign|user-service/i);
  }
  // A client validation message with status 0 is not an offline error.
  assert.equal(transportErrorMessage(new ApiError('Nhập mã đề xuất cần kiểm tra.', 0), 'vi'), null);
  assert.equal(userSafeError(new ApiError('Nhập mã đề xuất cần kiểm tra.', 0), VI_FALLBACK, 'vi'), 'Nhập mã đề xuất cần kiểm tra.');
});

test('userSafeError never shows English server text to a Vietnamese user or internal names to anyone', async () => {
  const { userSafeError } = await import('../src/lib/ui-error.ts');
  const raw = new ApiError('Friend request not found: 123', 404);
  assert.equal(userSafeError(raw, VI_FALLBACK, 'vi'), VI_FALLBACK);
  assert.equal(userSafeError(raw, EN_FALLBACK, 'en'), EN_FALLBACK);
  const pending = new ApiError('Friend request is not pending: ACCEPTED', 409);
  assert.equal(userSafeError(pending, VI_FALLBACK, 'vi'), 'Lời mời này đã được xử lý trước đó.');
  assert.equal(userSafeError(pending, EN_FALLBACK, 'en'), 'This request has already been handled.');
  const header = new ApiError('Idempotency-Key is required (1–128 characters)', 400);
  assert.equal(userSafeError(header, EN_FALLBACK, 'en'), EN_FALLBACK);
  // Guidance survives, rewritten in the chosen language.
  const long = new ApiError('Message text exceeds the 20000 character limit', 400);
  assert.equal(userSafeError(long, VI_FALLBACK, 'vi'), 'Nội dung quá dài. Tối đa 20000 ký tự.');
  assert.equal(userSafeError(long, EN_FALLBACK, 'en'), 'Too long. Maximum 20000 characters.');
  // A Vietnamese server message is kept for vi users only.
  const vi = new ApiError('Tên địa điểm đã tồn tại.', 409);
  assert.equal(userSafeError(vi, VI_FALLBACK, 'vi'), 'Tên địa điểm đã tồn tại.');
  assert.equal(userSafeError(vi, EN_FALLBACK, 'en'), EN_FALLBACK);
});

test('#271 userSafeError maps 409 duplicate email and phone from AuthService in both vi and en without falling back to connection error', async () => {
  const { userSafeError } = await import('../src/lib/ui-error.ts');
  const loginFallbackVi = 'Không thể kết nối. Hãy thử lại.';
  const loginFallbackEn = 'Could not connect. Please try again.';

  const dupEmail = new ApiError('Email already in use', 409);
  const emailVi = userSafeError(dupEmail, loginFallbackVi, 'vi');
  const emailEn = userSafeError(dupEmail, loginFallbackEn, 'en');
  assert.match(emailVi, /Email/i);
  assert.doesNotMatch(emailVi, /kết nối/i);
  assert.match(emailEn, /email/i);
  assert.doesNotMatch(emailEn, /connect/i);

  const dupPhone = new ApiError('Phone number already in use', 409);
  const phoneVi = userSafeError(dupPhone, loginFallbackVi, 'vi');
  const phoneEn = userSafeError(dupPhone, loginFallbackEn, 'en');
  assert.match(phoneVi, /Số điện thoại/i);
  assert.doesNotMatch(phoneVi, /kết nối/i);
  assert.match(phoneEn, /phone number/i);
  assert.doesNotMatch(phoneEn, /connect/i);

  const invalidPhone = new ApiError('Phone number is required and must be valid', 400);
  assert.match(userSafeError(invalidPhone, loginFallbackVi, 'vi'), /Số điện thoại/i);
  assert.match(userSafeError(invalidPhone, loginFallbackEn, 'en'), /phone number/i);
});
