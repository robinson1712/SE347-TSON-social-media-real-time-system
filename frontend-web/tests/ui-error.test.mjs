import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeUiError } from '../src/lib/ui-error.ts';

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
