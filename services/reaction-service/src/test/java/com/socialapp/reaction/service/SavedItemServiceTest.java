package com.socialapp.reaction.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.BadRequestException;
import com.socialapp.common.exception.ForbiddenException;
import com.socialapp.common.exception.ResourceNotFoundException;
import com.socialapp.common.exception.UnauthorizedException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.reaction.dto.SaveItemRequest;
import com.socialapp.reaction.entity.SavedItem;
import com.socialapp.reaction.repository.SavedItemRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Unit tests for SavedItemService covering PB-66 AC1–AC4.
 * CurrentUserContext is set/cleared per test via the test-support seam in common-lib.
 */
@ExtendWith(MockitoExtension.class)
class SavedItemServiceTest {

    @Mock
    private SavedItemRepository savedItemRepository;
    @Mock
    private ReactionTargetAccessService targetAccessService;

    private SavedItemService savedItemService;

    @BeforeEach
    void setUp() {
        savedItemService = new SavedItemService(savedItemRepository, targetAccessService);
        lenient().when(targetAccessService.requireReadable(any(), anyString(), any()))
                .thenReturn(new ContentAccessResponse(true, true, "post-owner-1"));
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    private SavedItem existingSavedItem(String id, String userId) {
        return existingSavedItem(id, "post-1", "post-owner-1", userId);
    }

    private SavedItem existingSavedItem(String id, String targetId, String ownerId, String userId) {
        return SavedItem.builder()
                .id(id)
                .targetType(TargetType.POST)
                .targetId(targetId)
                .targetOwnerId(ownerId)
                .userId(userId)
                .build();
    }

    @Test
    void save_notAlreadySaved_createsNewRow() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SaveItemRequest request = new SaveItemRequest(TargetType.POST, "post-1", "forged-owner");
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1"))
                .thenReturn(Optional.empty());
        when(savedItemRepository.save(any(SavedItem.class))).thenAnswer(inv -> inv.getArgument(0));

        SavedItem saved = savedItemService.save(request);

        assertThat(saved.getUserId()).isEqualTo("user-1");
        assertThat(saved.getTargetId()).isEqualTo("post-1");
        assertThat(saved.getTargetOwnerId()).isEqualTo("post-owner-1");
    }

    @Test
    void save_alreadySaved_returnsExistingRowWithoutInsertingAgain() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SavedItem existing = existingSavedItem("saved-1", "user-1");
        SaveItemRequest request = new SaveItemRequest(TargetType.POST, "post-1", "post-owner-1");
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1"))
                .thenReturn(Optional.of(existing));

        SavedItem saved = savedItemService.save(request);

        assertThat(saved.getId()).isEqualTo("saved-1");
        verify(savedItemRepository, never()).save(any());
    }

    @Test
    void save_concurrentDuplicateRace_returnsExistingRowIdempotently() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SavedItem existing = existingSavedItem("saved-race", "user-1");
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1"))
                .thenReturn(Optional.empty(), Optional.of(existing));
        when(savedItemRepository.save(any(SavedItem.class)))
                .thenThrow(new DataIntegrityViolationException("uk_saved_item_target_user"));

        SavedItem saved = savedItemService.save(new SaveItemRequest(TargetType.POST, "post-1", null));

        assertThat(saved.getId()).isEqualTo("saved-race");
    }

    @Test
    void save_readablePostAtClosedPlace_isAllowedAsReadOnlyBookmark() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-closed", "user-1"))
                .thenReturn(new ContentAccessResponse(true, true, "post-owner-1", true, false));
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-closed", "user-1"))
                .thenReturn(Optional.empty());
        when(savedItemRepository.save(any(SavedItem.class))).thenAnswer(inv -> inv.getArgument(0));

        SavedItem saved = savedItemService.save(new SaveItemRequest(TargetType.POST, "post-closed", null));

        assertThat(saved.getTargetId()).isEqualTo("post-closed");
        assertThat(saved.getTargetOwnerId()).isEqualTo("post-owner-1");
    }

    @Test
    void save_missingTargetType_throwsBadRequestAndNeverSaves() {
        SaveItemRequest request = new SaveItemRequest(null, "post-1", "post-owner-1");

        assertThatThrownBy(() -> savedItemService.save(request))
                .isInstanceOf(BadRequestException.class);

        verify(savedItemRepository, never()).save(any());
    }

    @Test
    void save_missingOrBlankTargetId_throwsBadRequest() {
        assertThatThrownBy(() -> savedItemService.save(new SaveItemRequest(TargetType.POST, null, "post-owner-1")))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> savedItemService.save(new SaveItemRequest(TargetType.POST, "   ", "post-owner-1")))
                .isInstanceOf(BadRequestException.class);

        verify(savedItemRepository, never()).save(any());
    }

    @Test
    void save_unauthenticated_throwsUnauthorized() {
        assertThatThrownBy(() -> savedItemService.save(new SaveItemRequest(TargetType.POST, "post-1", null)))
                .isInstanceOf(UnauthorizedException.class);

        verify(savedItemRepository, never()).save(any());
    }

    @Test
    void save_inaccessibleOrDeletedPost_rejectedWithoutPersisting() {
        CurrentUserContext.setForTests("stranger-1", List.of("USER"));
        when(targetAccessService.requireReadable(TargetType.POST, "friends-share", "stranger-1"))
                .thenThrow(new ForbiddenException("Denied", "PERMISSION_DENIED"));
        when(targetAccessService.requireReadable(TargetType.POST, "deleted-review", "stranger-1"))
                .thenThrow(new ResourceNotFoundException("Not found"));

        assertThatThrownBy(() -> savedItemService.save(new SaveItemRequest(TargetType.POST, "friends-share", null)))
                .isInstanceOf(ForbiddenException.class);
        assertThatThrownBy(() -> savedItemService.save(new SaveItemRequest(TargetType.POST, "deleted-review", null)))
                .isInstanceOf(ResourceNotFoundException.class);

        verify(savedItemRepository, never()).save(any());
    }

    @Test
    void unsave_delegatesToRepositoryDeleteForCurrentUser_andRepeatsIdempotently() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));

        savedItemService.unsave(TargetType.POST, "post-1");
        savedItemService.unsave(TargetType.POST, "post-1");

        verify(savedItemRepository, times(2))
                .deleteByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1");
    }

    @Test
    void unsave_opensTransactionBeforeDeletingCurrentUsersSavedItem() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        doAnswer(invocation -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive())
                    .as("derived JPA delete requires an active transaction")
                    .isTrue();
            return null;
        }).when(savedItemRepository).deleteByTargetTypeAndTargetIdAndUserId(
                TargetType.POST, "post-1", "user-1");
        var transactionManager = new AbstractPlatformTransactionManager() {
            @Override
            protected Object doGetTransaction() { return new Object(); }

            @Override
            protected void doBegin(Object transaction, TransactionDefinition definition) { }

            @Override
            protected void doCommit(DefaultTransactionStatus status) { }

            @Override
            protected void doRollback(DefaultTransactionStatus status) { }
        };
        var advice = new TransactionInterceptor();
        advice.setTransactionManager(transactionManager);
        advice.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        var proxyFactory = new ProxyFactory(savedItemService);
        proxyFactory.addAdvice(advice);
        SavedItemService transactionalService = (SavedItemService) proxyFactory.getProxy();

        transactionalService.unsave(TargetType.POST, "post-1");

        verify(savedItemRepository).deleteByTargetTypeAndTargetIdAndUserId(
                TargetType.POST, "post-1", "user-1");
        assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
    }

    @Test
    void getMine_present_returnsIt() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SavedItem existing = existingSavedItem("saved-1", "user-1");
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1"))
                .thenReturn(Optional.of(existing));

        Optional<SavedItem> result = savedItemService.getMine(TargetType.POST, "post-1");

        assertThat(result).isPresent();
        assertThat(result.get().getId()).isEqualTo("saved-1");
    }

    @Test
    void getMine_absent_returnsEmpty() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        when(savedItemRepository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-1"))
                .thenReturn(Optional.empty());

        Optional<SavedItem> result = savedItemService.getMine(TargetType.POST, "post-1");

        assertThat(result).isEmpty();
    }

    @Test
    void getMine_afterAccessRevoked_throwsForbiddenWithoutReadingSavedRow() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        when(targetAccessService.requireReadable(TargetType.POST, "friends-post", "user-1"))
                .thenThrow(new ForbiddenException("Denied", "PERMISSION_DENIED"));

        assertThatThrownBy(() -> savedItemService.getMine(TargetType.POST, "friends-post"))
                .isInstanceOf(ForbiddenException.class);

        verify(savedItemRepository, never()).findByTargetTypeAndTargetIdAndUserId(any(), any(), any());
    }

    @Test
    void listMine_returnsOnlyCurrentlyReadableSavedItemsForCurrentUser() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SavedItem readablePublic = existingSavedItem("saved-1", "post-pub", "owner-1", "user-1");
        SavedItem unfriendedShare = existingSavedItem("saved-2", "post-unfriended", "owner-2", "user-1");
        SavedItem blockedAuthor = existingSavedItem("saved-3", "post-blocked", "owner-3", "user-1");
        SavedItem deletedReview = existingSavedItem("saved-4", "post-deleted", "owner-4", "user-1");
        SavedItem upstreamError = existingSavedItem("saved-5", "post-upstream-fail", "owner-5", "user-1");
        SavedItem readableClosedPlace = existingSavedItem("saved-6", "post-closed-readable", "owner-6", "user-1");

        when(savedItemRepository.findByUserIdOrderByCreatedAtDesc("user-1"))
                .thenReturn(List.of(readablePublic, unfriendedShare, blockedAuthor, deletedReview, upstreamError, readableClosedPlace));
        when(targetAccessService.requireReadable(TargetType.POST, "post-pub", "user-1"))
                .thenReturn(new ContentAccessResponse(true, true, "owner-1"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-unfriended", "user-1"))
                .thenThrow(new ForbiddenException("Unfriended", "PERMISSION_DENIED"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-blocked", "user-1"))
                .thenThrow(new ForbiddenException("Blocked", "PERMISSION_DENIED"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-deleted", "user-1"))
                .thenThrow(new ResourceNotFoundException("Deleted"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-upstream-fail", "user-1"))
                .thenThrow(new RuntimeException("post-service timeout"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-closed-readable", "user-1"))
                .thenReturn(new ContentAccessResponse(true, true, "owner-6", true, false));

        Page<SavedItem> result = savedItemService.listMine(PageRequest.of(0, 20));

        assertThat(result.getContent()).containsExactly(readablePublic, readableClosedPlace);
        assertThat(result.getTotalElements()).isEqualTo(2);
        assertThat(result.isLast()).isTrue();
    }

    @Test
    void listMine_paginatesConsistentSlicesAfterFilteringRevokedItems() {
        CurrentUserContext.setForTests("user-1", List.of("USER"));
        SavedItem revokedNewest = existingSavedItem("saved-4", "post-4", "owner-2", "user-1");
        SavedItem okNewer = existingSavedItem("saved-3", "post-3", "owner-1", "user-1");
        SavedItem revokedMiddle = existingSavedItem("saved-2", "post-2", "owner-2", "user-1");
        SavedItem okOlder = existingSavedItem("saved-1", "post-1", "owner-1", "user-1");

        when(savedItemRepository.findByUserIdOrderByCreatedAtDesc("user-1"))
                .thenReturn(List.of(revokedNewest, okNewer, revokedMiddle, okOlder));
        when(targetAccessService.requireReadable(TargetType.POST, "post-4", "user-1"))
                .thenThrow(new ForbiddenException("Revoked", "PERMISSION_DENIED"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-3", "user-1"))
                .thenReturn(new ContentAccessResponse(true, true, "owner-1"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-2", "user-1"))
                .thenThrow(new ResourceNotFoundException("Deleted"));
        when(targetAccessService.requireReadable(TargetType.POST, "post-1", "user-1"))
                .thenReturn(new ContentAccessResponse(true, true, "owner-1"));

        Page<SavedItem> page0 = savedItemService.listMine(PageRequest.of(0, 1));
        assertThat(page0.getContent()).containsExactly(okNewer);
        assertThat(page0.getTotalElements()).isEqualTo(2);
        assertThat(page0.getTotalPages()).isEqualTo(2);
        assertThat(page0.isLast()).isFalse();

        Page<SavedItem> page1 = savedItemService.listMine(PageRequest.of(1, 1));
        assertThat(page1.getContent()).containsExactly(okOlder);
        assertThat(page1.getTotalElements()).isEqualTo(2);
        assertThat(page1.getTotalPages()).isEqualTo(2);
        assertThat(page1.isLast()).isTrue();

        Page<SavedItem> page2 = savedItemService.listMine(PageRequest.of(2, 1));
        assertThat(page2.getContent()).isEmpty();
        assertThat(page2.getTotalElements()).isEqualTo(2);
        assertThat(page2.isLast()).isTrue();
    }

    @Test
    void listMine_unauthenticated_throwsUnauthorized() {
        Pageable pageable = PageRequest.of(0, 20);

        assertThatThrownBy(() -> savedItemService.listMine(pageable))
                .isInstanceOf(UnauthorizedException.class);
    }
}
