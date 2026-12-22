import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_LOCALE,
  DICTIONARY,
  LOCALE_STORAGE_KEY,
  loadStoredLocale,
  normalizeLocale,
  resolveLocaleTools,
  saveStoredLocale,
  translate,
} from '../src/lib/i18n.ts';

test('DICTIONARY has 100% identical keys in vi and en with non-empty values', () => {
  const viKeys = Object.keys(DICTIONARY.vi).sort();
  const enKeys = Object.keys(DICTIONARY.en).sort();
  assert.deepEqual(viKeys, enKeys);
  assert.ok(viKeys.length >= 80, 'dictionary covers full app surface');
  for (const key of viKeys) {
    assert.ok(DICTIONARY.vi[key].trim().length > 0, `vi.${key} non-empty`);
    assert.ok(DICTIONARY.en[key].trim().length > 0, `en.${key} non-empty`);
  }
});

test('normalizeLocale and storage helpers tolerate invalid values and throwing storage', () => {
  assert.equal(DEFAULT_LOCALE, 'vi');
  assert.equal(normalizeLocale('en'), 'en');
  assert.equal(normalizeLocale('EN'), 'en');
  assert.equal(normalizeLocale('fr'), 'vi');
  assert.equal(normalizeLocale(null), 'vi');

  const brokenStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  assert.equal(loadStoredLocale(brokenStorage), 'vi');
  assert.doesNotThrow(() => saveStoredLocale('en', brokenStorage));

  const mem = new Map();
  const okStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  saveStoredLocale('en', okStorage);
  assert.equal(mem.get(LOCALE_STORAGE_KEY), 'en');
  assert.equal(loadStoredLocale(okStorage), 'en');
});

test('translate interpolates {count}/{name} and resolveLocaleTools works when social mock omits locale', () => {
  assert.match(translate('vi', 'comments.count', { count: 6 }), /6/);
  assert.match(translate('en', 'comments.count', { count: 6 }), /6/);
  const tools = resolveLocaleTools({});
  assert.equal(tools.locale, 'vi');
  assert.equal(tools.t('nav.feed'), DICTIONARY.vi['nav.feed']);
  assert.doesNotThrow(() => tools.setLocale('en'));
});

test('Sprint 2 UI wiring keys exist in both vi and en dictionaries', () => {
  const required = [
    'rating.effectiveLabel',
    'rating.authorLabel',
    'rating.communityLabel',
    'rating.communityEmpty',
    'rating.weightLabel',
    'rating.ratePrompt',
    'rating.yourRating',
    'rating.ownDisabled',
    'rating.guestPrompt',
    'rating.closedDisabled',
    'rating.anonymousDisabled',
    'rating.savedToast',
    'post.editRemaining',
    'post.editLimitReached',
    'post.editReviewMediaLocked',
    'post.editNoChanges',
    'post.editClosedDisabled',
    'post.editScoreLabel',
    'post.editMediaLabel',
    'post.editAddMedia',
    'post.editLoading',
    'post.editUpdatedToast',
    'place.closureTempBanner',
    'place.closurePermBanner',
    'place.closureRelocatedBanner',
    'place.writeShareOnly',
    'post.closurePermBanner',
    'post.closureRelocatedBanner',
    'composer.closureTempNotice',
    'composer.closurePermNotice',
    'composer.closureRelocatedNotice',
    'fanpage.verifyCardMeta',
    'fanpage.verifyHistoryPlace',
    'fanpage.adminQueueItemMeta',
    'fanpage.adminRequestMeta',
    'fanpage.adminPlaceHeading',
    'fanpage.adminEvidenceAlt',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
});

test('SE214-36 Place discovery & filter keys exist in both vi and en dictionaries and interpolate parameters', () => {
  const required = [
    'places.discoverTitle',
    'places.discoverSubtitle',
    'places.discoverCta',
    'places.searchLabel',
    'places.searchPlaceholder',
    'places.searchSubmit',
    'places.searchClearInput',
    'places.filterCategoryLabel',
    'places.filterCategoryAll',
    'places.filterRatingLabel',
    'places.filterRatingAny',
    'places.filterRatingAtLeast',
    'places.filterClearAll',
    'places.resultsSummary',
    'places.discoveryLoading',
    'places.discoveryEmpty',
    'places.discoveryEmptyHint',
    'places.unratedBadge',
    'places.viewDetail',
    'places.pagePrev',
    'places.pageNext',
    'places.pageIndicator',
    'places.seamAttributesTitle',
    'places.seamAttributesHint',
    'places.seamAmenitiesTitle',
    'places.seamAmenitiesHint',
    'places.filterAttributesLabel',
    'places.filterAmenitiesLabel',
    'places.amenitiesLoading',
    'places.amenitiesFallbackNotice',
    'places.activeFiltersLabel',
    'places.removeFilter',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
  assert.match(translate('vi', 'places.filterRatingAtLeast', { score: '4.5' }), /4\.5/);
  assert.match(translate('en', 'places.filterRatingAtLeast', { score: '4.5' }), /4\.5/);
  assert.match(translate('vi', 'places.resultsSummary', { total: 12 }), /12/);
  assert.match(translate('en', 'places.resultsSummary', { total: 12 }), /12/);
  assert.match(translate('vi', 'places.pageIndicator', { page: 2, total: 5 }), /2.*5/);
  assert.match(translate('en', 'places.pageIndicator', { page: 2, total: 5 }), /2.*5/);
  assert.match(translate('vi', 'places.removeFilter', { label: 'Wi-Fi' }), /Wi-Fi/);
  assert.match(translate('en', 'places.removeFilter', { label: 'Wi-Fi' }), /Wi-Fi/);
});

test('SE214-34 place pros/cons keys exist in both vi and en dictionaries and interpolate {count}/{pct}', () => {
  const required = [
    'place.attributesHeading',
    'place.attributesSubtitle',
    'place.attributesLoading',
    'place.attributesEmpty',
    'place.attributesProsHeading',
    'place.attributesConsHeading',
    'place.attributesProsEmpty',
    'place.attributesConsEmpty',
    'place.attributesRespondents',
    'place.attributesPositivePct',
    'place.attributesNegativePct',
    'place.attributesExpand',
    'place.attributesCollapse',
    'place.attributesInvalidError',
    'place.attributesLoadError',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
  assert.equal(translate('vi', 'place.attributesRespondents', { count: 12 }), '12 người phản hồi');
  assert.equal(translate('en', 'place.attributesRespondents', { count: 12 }), '12 respondents');
  assert.equal(translate('en', 'place.attributesPositivePct', { pct: 75 }), '75% positive');
  assert.equal(translate('vi', 'place.attributesNegativePct', { pct: 67 }), '67% tiêu cực');
});

test('SE214-76 Saved UI keys exist in both vi and en dictionaries', () => {
  const required = [
    'saved.buttonSave',
    'saved.buttonSaved',
    'saved.toastAdded',
    'saved.toastRemoved',
    'saved.closedPlaceDisabled',
    'saved.loading',
    'saved.loadError',
    'saved.retry',
    'saved.emptyTitle',
    'saved.emptyBody',
    'saved.statLabel',
    'saved.errorUnauthorized',
    'saved.errorForbidden',
    'saved.errorNotFound',
    'saved.errorPlaceClosed',
    'saved.errorGeneric',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
});

test('SE214-59 Admin Dashboard keys exist in both vi and en dictionaries and interpolate params', () => {
  const required = [
    'nav.adminDashboard',
    'admin.pageTitle',
    'admin.pageSubtitle',
    'admin.p1ScopeBadge',
    'admin.loadingAccess',
    'admin.accessDenied',
    'admin.retry',
    'admin.refresh',
    'admin.loadingOverview',
    'admin.kpiPendingReports',
    'admin.kpiTotalReports',
    'admin.kpiAuditLogs',
    'admin.kpiPendingQueues',
    'admin.sourceLabel',
    'admin.formulaLabel',
    'admin.privacyNotice',
    'admin.quickLinksTitle',
    'admin.quickLinkProposals',
    'admin.quickLinkVerifications',
    'admin.queueCountValue',
    'admin.queueUnavailable',
    'admin.chartsTitle',
    'admin.chartByStatus',
    'admin.chartByTargetType',
    'admin.chartByReason',
    'admin.chartAuditOutcomes',
    'admin.tabReports',
    'admin.tabAuditLogs',
    'admin.tabAccounts',
    'admin.filterStatus',
    'admin.filterTargetType',
    'admin.filterAll',
    'admin.reportsEmpty',
    'admin.reportSelectPrompt',
    'admin.reportDetailTitle',
    'admin.reportReporter',
    'admin.reportTarget',
    'admin.reportReason',
    'admin.reportDescription',
    'admin.reportReviewedBy',
    'admin.reportResolutionNote',
    'admin.reportNotePlaceholder',
    'admin.reportDismiss',
    'admin.reportRemoveContent',
    'admin.reportRetiredHint',
    'admin.reportResolvedSuccess',
    'admin.auditActorFilter',
    'admin.auditTargetTypeFilter',
    'admin.auditTargetIdFilter',
    'admin.auditActionFilter',
    'admin.auditApplyFilter',
    'admin.auditClearFilter',
    'admin.auditEmpty',
    'admin.accountTitle',
    'admin.accountHint',
    'admin.accountIdLabel',
    'admin.accountIdPlaceholder',
    'admin.accountReasonLabel',
    'admin.accountReasonPlaceholder',
    'admin.accountBanBtn',
    'admin.accountUnbanBtn',
    'admin.accountIdRequired',
    'admin.accountBanSuccess',
    'admin.accountUnbanSuccess',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
  assert.match(translate('vi', 'admin.queueCountValue', { count: 4 }), /4/);
  assert.match(translate('en', 'admin.accountBanSuccess', { accountId: 'user-2', status: 'BANNED' }), /user-2.*BANNED/);
});

test('SE214-43 Phase 2 fanpage & place reply keys exist in both vi and en dictionaries and interpolate params', () => {
  const required = [
    'fanpage.adminsRosterLoading',
    'fanpage.adminsRosterError',
    'fanpage.adminsRosterRetry',
    'fanpage.adminsRosterHeading',
    'fanpage.adminsSelfLeaveButton',
    'fanpage.adminsSelfLeaveConfirmPrompt',
    'fanpage.adminsSelfLeaveConfirm',
    'fanpage.adminsSelfLeaveSuccess',
    'fanpage.ownerTransferHeading',
    'fanpage.ownerTransferPlatformBadge',
    'fanpage.ownerTransferNewOwnerLabel',
    'fanpage.ownerTransferDemoteLabel',
    'fanpage.ownerTransferReasonLabel',
    'fanpage.ownerTransferReasonPlaceholder',
    'fanpage.ownerTransferSubmit',
    'fanpage.ownerTransferConfirmPrompt',
    'fanpage.ownerTransferConfirm',
    'fanpage.ownerTransferSuccess',
    'fanpage.infoLoading',
    'fanpage.infoLoadError',
    'fanpage.infoRetry',
    'fanpage.infoEditButton',
    'fanpage.infoSaveButton',
    'fanpage.infoSaving',
    'fanpage.infoSavedOk',
    'fanpage.infoUnverifiedNotice',
    'fanpage.infoUpdatedAt',
    'fanpage.infoDayMon',
    'fanpage.infoDayTue',
    'fanpage.infoDayWed',
    'fanpage.infoDayThu',
    'fanpage.infoDayFri',
    'fanpage.infoDaySat',
    'fanpage.infoDaySun',
    'fanpage.infoDayNote',
    'fanpage.infoOpeningHoursPlaceholder',
    'fanpage.infoGalleryHeading',
    'fanpage.infoMenuImagesHeading',
    'fanpage.infoCatalogImagesHeading',
    'fanpage.infoAddPhoto',
    'fanpage.infoRemovePhoto',
    'fanpage.infoMenuItemsHeading',
    'fanpage.infoCatalogItemsHeading',
    'fanpage.infoAddItem',
    'fanpage.infoRemoveItem',
    'fanpage.infoItemNameLabel',
    'fanpage.infoItemPriceLabel',
    'fanpage.infoItemCurrencyLabel',
    'fanpage.infoItemDescLabel',
    'fanpage.infoItemPhotoLabel',
    'fanpage.infoExpandItems',
    'fanpage.infoCollapseItems',
    'fanpage.gotoBranchReviews',
    'fanpage.officialFallbackName',
    'place.officialFanpageHeading',
    'place.officialFanpageBadge',
    'place.officialFanpageViewPage',
    'place.identitySwitchToFanpage',
    'place.identitySwitchToPersonal',
    'place.fanpageModeBannerTitle',
    'place.fanpageModeBannerScope',
    'place.fanpageModeGuestHint',
    'place.fanpageModeUnauthorized',
    'fanpage.replyOfficialBadge',
    'fanpage.replySectionHeading',
    'fanpage.replyComposerLabel',
    'fanpage.replyComposerPlaceholder',
    'fanpage.replySubmit',
    'fanpage.replySubmitting',
    'fanpage.replySubmittedOk',
    'fanpage.replyClosedNotice',
    'rating.fanpageModeDisabled',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
  assert.match(
    translate('vi', 'fanpage.ownerTransferSuccess', { previousOwnerId: 'u-1', newOwnerId: 'u-2', role: 'ADMIN' }),
    /u-1.*u-2.*ADMIN/,
  );
  assert.match(
    translate('en', 'fanpage.ownerTransferSuccess', { previousOwnerId: 'u-1', newOwnerId: 'u-2', role: 'ADMIN' }),
    /u-1.*u-2.*ADMIN/,
  );
  assert.match(translate('vi', 'place.identitySwitchToFanpage', { name: 'Roastery' }), /Roastery/);
  assert.match(translate('en', 'place.identitySwitchToFanpage', { name: 'Roastery' }), /Roastery/);
  assert.match(translate('vi', 'place.fanpageModeBannerTitle', { name: 'Roastery' }), /Roastery/);
  assert.match(translate('en', 'place.fanpageModeBannerTitle', { name: 'Roastery' }), /Roastery/);
});

test('SE214-45 chat request & Fanpage inbox keys exist in both vi and en dictionaries', () => {
  const required = [
    'messages.tabChats',
    'messages.tabRequests',
    'messages.incomingTab',
    'messages.outgoingTab',
    'messages.statusPending',
    'messages.statusAccepted',
    'messages.statusRejected',
    'messages.acceptRequest',
    'messages.rejectRequest',
    'messages.openConversation',
    'messages.retryRequest',
    'messages.sendRequest',
    'messages.sendingRequest',
    'messages.noteLabel',
    'messages.notePlaceholder',
    'messages.noteLimit',
    'messages.gateTitle',
    'messages.gateSubtitle',
    'messages.gatePendingOutgoing',
    'messages.gatePendingIncoming',
    'messages.gateRevokedFanpage',
    'messages.emptyIncoming',
    'messages.emptyOutgoing',
    'messages.inboxPersonal',
    'messages.inboxSwitcherLabel',
    'messages.sendFromFanpage',
    'messages.reconnectAction',
    'messages.disconnected',
    'messages.fanpageThreadSubtitle',
    'fanpage.openInbox',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
  assert.match(translate('vi', 'messages.noteLimit', { count: 12 }), /12.*500/);
  assert.match(translate('en', 'messages.noteLimit', { count: 12 }), /12.*500/);
});

test('SE214-58 fanpage promotions and admin target keys exist in both vi and en dictionaries', () => {
  const required = [
    'fanpage.tabPromotions',
    'fanpage.promoUnverifiedNotice',
    'fanpage.promoCreateCta',
    'fanpage.promoEditHeading',
    'fanpage.promoTypePromotion',
    'fanpage.promoTypeOffer',
    'fanpage.promoTypeEvent',
    'fanpage.promoAudiencePublic',
    'fanpage.promoAudienceFollowers',
    'fanpage.promoStatusAll',
    'fanpage.promoStatusDraft',
    'fanpage.promoStatusScheduled',
    'fanpage.promoStatusActive',
    'fanpage.promoStatusPaused',
    'fanpage.promoStatusEnded',
    'fanpage.promoStatusExpired',
    'fanpage.promoStatusRemoved',
    'fanpage.promoSaveDraft',
    'fanpage.promoPublishNow',
    'fanpage.promoActionPublish',
    'fanpage.promoActionPause',
    'fanpage.promoActionResume',
    'fanpage.promoActionEnd',
    'fanpage.promoActionEdit',
    'fanpage.promoActionDelete',
    'fanpage.promoCopyVoucher',
    'fanpage.promoVoucherCopied',
    'fanpage.promoReportCta',
    'fanpage.promoReportSent',
    'fanpage.promoReportError',
    'fanpage.promoEmpty',
    'fanpage.promoRemovedNotice',
    'place.officialPromotionsHeading',
    'place.officialPromotionsDisclaimer',
    'admin.targetFanpagePromotion',
    'report.reasonSpam',
    'report.reasonHarassment',
    'report.reasonHateSpeech',
    'report.reasonNudity',
    'report.reasonViolence',
    'report.reasonMisinformation',
    'report.reasonOther',
  ];
  for (const key of required) {
    assert.ok(DICTIONARY.vi[key]?.trim(), `vi missing ${key}`);
    assert.ok(DICTIONARY.en[key]?.trim(), `en missing ${key}`);
  }
});

test('feed default tab is labelled as ranked recommendations, not time order (#272)', () => {
  assert.equal(translate('vi', 'feed.filterRecents'), 'Đề xuất');
  assert.equal(translate('en', 'feed.filterRecents'), 'Recommended');
  assert.notEqual(translate('vi', 'feed.filterRecents'), 'Mới nhất');
  assert.notEqual(translate('en', 'feed.filterRecents'), translate('en', 'feed.forYou'));
});
