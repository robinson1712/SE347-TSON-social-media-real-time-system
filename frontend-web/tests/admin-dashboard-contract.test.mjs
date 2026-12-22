import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACCOUNT_REASON_MAX_LENGTH,
  ADMIN_METRIC_SOURCES,
  buildChartWindowInfo,
  canGoToNextPage,
  canGoToPreviousPage,
  isRetiredReportTargetType,
  mapAdminError,
  parseAccountStatusResponse,
  parseAdminAuditLog,
  parseAdminAuditLogPage,
  parseModerationReport,
  parseModerationReportPage,
  resolveClampedPage,
  summarizeAuditLogs,
  summarizeReports,
  validateAccountReason,
} from '../src/lib/admin-dashboard-contract.ts';

function sampleReport(overrides = {}) {
  return {
    id: 'rep-1',
    reporterId: 'user-2',
    targetType: 'POST',
    targetId: 'post-99',
    reason: 'SPAM',
    description: 'Repeated promotion links',
    status: 'PENDING',
    reviewedBy: null,
    reviewedAt: null,
    resolutionNote: null,
    createdAt: '2026-11-28T08:00:00Z',
    ...overrides,
  };
}

function sampleAuditLog(overrides = {}) {
  return {
    id: 'evt-1',
    actorId: 'admin-1',
    action: 'REPORT_DISMISS',
    targetType: 'REPORT',
    targetId: 'rep-1',
    outcome: 'SUCCESS',
    reason: 'False positive',
    detail: 'POST:post-99',
    sourceService: 'moderation-service',
    occurredAt: '2026-11-28T08:05:00Z',
    ...overrides,
  };
}

test('parseModerationReport and parseModerationReportPage validate backend DTOs and strip unrequested PII fields', () => {
  const parsed = parseModerationReport({
    ...sampleReport(),
    reporterEmail: 'secret@example.test',
    friendsContent: 'private post body',
  });
  assert.ok(parsed);
  assert.equal(parsed.id, 'rep-1');
  assert.equal(parsed.targetType, 'POST');
  assert.equal(parsed.status, 'PENDING');
  assert.equal('reporterEmail' in parsed, false);
  assert.equal('friendsContent' in parsed, false);

  assert.equal(parseModerationReport(null), null);
  assert.equal(parseModerationReport({ ...sampleReport(), id: '   ' }), null);
  assert.equal(parseModerationReport({ ...sampleReport(), targetType: 'UNKNOWN' }), null);
  assert.equal(parseModerationReport({ ...sampleReport(), reason: 'INVALID' }), null);
  assert.equal(parseModerationReport({ ...sampleReport(), status: 'OPEN' }), null);

  const page = parseModerationReportPage({
    content: [sampleReport()],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1,
    last: true,
  });
  assert.equal(page?.content.length, 1);
  assert.equal(page?.totalElements, 1);
  assert.equal(
    parseModerationReportPage({
      content: [{ bad: true }],
      page: 0,
      size: 20,
      totalElements: 1,
      totalPages: 1,
      last: true,
    }),
    null,
  );
});

test('isRetiredReportTargetType identifies P0 retired types REEL, STORY, GROUP while keeping POST/COMMENT/USER/FANPAGE/FANPAGE_PROMOTION active', () => {
  for (const type of ['REEL', 'STORY', 'GROUP']) {
    assert.equal(isRetiredReportTargetType(type), true);
  }
  for (const type of ['POST', 'COMMENT', 'USER', 'FANPAGE', 'FANPAGE_PROMOTION']) {
    assert.equal(isRetiredReportTargetType(type), false);
  }
});

test('parseAdminAuditLog, parseAdminAuditLogPage, and parseAccountStatusResponse enforce strict contract shapes without PII', () => {
  const log = parseAdminAuditLog({
    ...sampleAuditLog(),
    actorEmail: 'admin@example.test',
  });
  assert.ok(log);
  assert.equal(log.action, 'REPORT_DISMISS');
  assert.equal(log.outcome, 'SUCCESS');
  assert.equal('actorEmail' in log, false);

  assert.equal(parseAdminAuditLog({ ...sampleAuditLog(), occurredAt: '' }), null);
  assert.equal(parseAdminAuditLog({ ...sampleAuditLog(), sourceService: '' }), null);

  const auditPage = parseAdminAuditLogPage({
    content: [sampleAuditLog()],
    page: 0,
    size: 20,
    totalElements: 1,
    totalPages: 1,
    last: true,
  });
  assert.equal(auditPage?.totalElements, 1);

  const status = parseAccountStatusResponse({
    accountId: 'user-2',
    status: 'BANNED',
    email: 'hidden@example.test',
    phone: '0900000000',
  });
  assert.deepEqual(status, { accountId: 'user-2', status: 'BANNED' });
  assert.equal('email' in status, false);
  assert.equal('phone' in status, false);
  assert.equal(parseAccountStatusResponse({ accountId: 'user-2', status: 'DELETED' }), null);
  assert.equal(parseAccountStatusResponse({ accountId: '', status: 'ACTIVE' }), null);
});

test('validateAccountReason enforces non-blank trimmed text <= 500 characters in VI and EN', () => {
  assert.equal(ACCOUNT_REASON_MAX_LENGTH, 500);
  assert.ok(validateAccountReason('', 'vi'));
  assert.ok(validateAccountReason('   \t\n  ', 'en'));
  assert.ok(validateAccountReason('x'.repeat(501), 'vi'));
  assert.match(validateAccountReason('x'.repeat(501), 'en') ?? '', /500/);
  assert.equal(validateAccountReason('  ' + 'a'.repeat(500) + '  ', 'en'), null);
  assert.equal(validateAccountReason('Repeated spam links', 'vi'), null);
});

test('summarizeReports, summarizeAuditLogs, and ADMIN_METRIC_SOURCES produce accurate reconcilable breakdowns', () => {
  const reports = [
    sampleReport({ id: 'r1', status: 'PENDING', targetType: 'POST', reason: 'SPAM' }),
    sampleReport({ id: 'r2', status: 'ACTION_TAKEN', targetType: 'COMMENT', reason: 'HARASSMENT' }),
    sampleReport({ id: 'r3', status: 'DISMISSED', targetType: 'FANPAGE', reason: 'SPAM' }),
    sampleReport({ id: 'r4', status: 'PENDING', targetType: 'FANPAGE_PROMOTION', reason: 'MISINFORMATION' }),
  ];
  const repSummary = summarizeReports(reports);
  assert.equal(repSummary.total, 4);
  assert.deepEqual(repSummary.byStatus, { PENDING: 2, DISMISSED: 1, ACTION_TAKEN: 1 });
  assert.equal(repSummary.byTargetType.POST, 1);
  assert.equal(repSummary.byTargetType.COMMENT, 1);
  assert.equal(repSummary.byTargetType.FANPAGE, 1);
  assert.equal(repSummary.byTargetType.FANPAGE_PROMOTION, 1);
  assert.equal(repSummary.byReason.SPAM, 2);
  assert.equal(repSummary.byReason.HARASSMENT, 1);
  assert.equal(repSummary.byReason.MISINFORMATION, 1);

  const logs = [
    sampleAuditLog({ id: 'a1', outcome: 'SUCCESS', action: 'REPORT_DISMISS' }),
    sampleAuditLog({ id: 'a2', outcome: 'DENIED', action: 'ACCOUNT_BAN' }),
    sampleAuditLog({ id: 'a3', outcome: 'FAILED', action: 'ACCOUNT_BAN' }),
    sampleAuditLog({ id: 'a4', outcome: 'SUCCESS', action: 'ACCOUNT_UNBAN' }),
  ];
  const auditSummary = summarizeAuditLogs(logs);
  assert.equal(auditSummary.total, 4);
  assert.deepEqual(auditSummary.byOutcome, { SUCCESS: 2, DENIED: 1, FAILED: 1, OTHER: 0 });
  assert.equal(auditSummary.byAction.ACCOUNT_BAN, 2);

  assert.equal(ADMIN_METRIC_SOURCES.length, 4);
  const endpoints = ADMIN_METRIC_SOURCES.map(item => item.endpoint).join(' ');
  assert.match(endpoints, /\/api\/moderation\/reports/);
  assert.match(endpoints, /\/api\/moderation\/audit-logs/);
  assert.match(endpoints, /\/api\/place-proposals/);
  assert.match(endpoints, /\/api\/fanpage-verifications/);
});

test('mapAdminError maps backend status codes and machine codes into clear VI/EN messages', () => {
  assert.match(mapAdminError({ status: 403, code: 'PERMISSION_DENIED' }, 'en'), /ADMIN/i);
  assert.match(mapAdminError({ status: 403, code: 'PERMISSION_DENIED' }, 'vi'), /ADMIN/i);
  assert.match(mapAdminError({ status: 400, code: 'CANNOT_BAN_SELF' }, 'en'), /own account|self/i);
  assert.match(mapAdminError({ status: 409, code: 'REPORT_ALREADY_RESOLVED' }, 'vi'), /đã được xử lý|resolved/i);
  assert.match(mapAdminError({ status: 409, code: 'ACCOUNT_ALREADY_BANNED' }, 'en'), /already banned/i);
  assert.match(mapAdminError({ status: 409, code: 'ACCOUNT_NOT_BANNED' }, 'vi'), /chưa bị khóa|not banned/i);
  assert.match(mapAdminError({ status: 409, code: 'PHONE_ALREADY_IN_USE' }, 'en'), /phone/i);
  assert.match(mapAdminError({ status: 404 }, 'en'), /not found/i);
});

test('buildChartWindowInfo and pagination guards compute partial-window flags and page bounds', () => {
  assert.deepEqual(buildChartWindowInfo(100, 125), { loaded: 100, total: 125, truncated: true });
  assert.deepEqual(buildChartWindowInfo(12, 12), { loaded: 12, total: 12, truncated: false });
  assert.equal(buildChartWindowInfo(0, null), undefined);

  assert.equal(canGoToPreviousPage(0), false);
  assert.equal(canGoToPreviousPage(1), true);
  assert.equal(canGoToNextPage(0, 2, false), true);
  assert.equal(canGoToNextPage(1, 2, true), false);
  assert.equal(canGoToNextPage(0, 0, true), false);

  assert.equal(resolveClampedPage(2, 0, 2), 1);
  assert.equal(resolveClampedPage(3, 0, 1), 0);
  assert.equal(resolveClampedPage(1, 0, 0), 0);
  assert.equal(resolveClampedPage(1, 5, 2), 1);
  assert.equal(resolveClampedPage(0, 0, 0), 0);
});
