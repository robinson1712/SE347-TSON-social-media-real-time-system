package com.socialapp.comment.repository;

import com.socialapp.comment.client.CommentRelationshipClient;
import com.socialapp.comment.client.PostAccessClient;
import com.socialapp.comment.dto.CommentView;
import com.socialapp.comment.dto.CreateCommentRequest;
import com.socialapp.comment.dto.UpdateCommentRequest;
import com.socialapp.comment.entity.Comment;
import com.socialapp.comment.service.CommentBlockGuard;
import com.socialapp.comment.service.CommentService;
import com.socialapp.comment.service.CommentTargetAccessService;
import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.exception.CodedApiException;
import com.socialapp.common.security.CurrentUserContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PB-64 against PostgreSQL: the real repository queries decide order and visibility, while
 * post-service (access) and user-service (Block) are stubbed at their Feign seams.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.jpa.properties.hibernate.default_schema=comment_pb64_test",
        "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({CommentService.class, CommentTargetAccessService.class, CommentBlockGuard.class})
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class CommentPermissionsPostgresTest {

    private static final String POST = "post-1";
    private static final String OWNER = "owner-a";

    @Autowired private CommentService service;
    @Autowired private CommentRepository comments;
    @MockBean private PostAccessClient posts;
    @MockBean private CommentRelationshipClient relationships;
    @MockBean private KafkaTemplate<String, Object> kafka;

    @BeforeEach
    void setUp() {
        comments.deleteAll();
        reset(posts, relationships, kafka);
        when(relationships.get(anyString(), anyString())).thenReturn(new CommentRelationshipClient.Relationship(false, true));
        allow("friend-b", fullAccess(false));
        allow(OWNER, fullAccess(false));
    }

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac1_commentsAttachToThePostOnceTopLevelNewestFirstRepliesOldestFirst() {
        CommentView older = createAs("friend-b", "first", null);
        CommentView newer = createAs(OWNER, "second", null);
        CommentView reply = createAs(OWNER, "reply", older.id());
        backdate(older.id(), "2026-11-20T10:00:00Z");
        backdate(newer.id(), "2026-11-21T10:00:00Z");
        backdate(reply.id(), "2026-11-22T10:00:00Z");

        CurrentUserContext.setForTests("friend-b", List.of("USER"));
        List<CommentView> top = service.getTopLevelComments(TargetType.POST, POST, PageRequest.of(0, 20)).getContent();
        List<CommentView> replies = service.getReplies(older.id(), PageRequest.of(0, 20)).getContent();

        assertThat(top).extracting(CommentView::id).containsExactly(newer.id(), older.id());
        assertThat(top).allSatisfy(item -> {
            assertThat(item.targetId()).isEqualTo(POST);
            assertThat(item.targetOwnerId()).isEqualTo(OWNER);
        });
        assertThat(top.get(1).authorId()).isEqualTo("friend-b");
        assertThat(replies).extracting(CommentView::id).containsExactly(reply.id());
        assertThat(comments.count()).isEqualTo(3);
        verify(kafka, times(3)).send(anyString(), anyString(), any());
    }

    @Test
    void ac2_ac3_anonymousReaderOfFriendsReviewCannotCommentAndSeesNoIdentities() {
        CommentView byFriend = createAs("friend-b", "hello", null);
        createAs(OWNER, "author reply", byFriend.id());
        allow("stranger", new ContentAccessResponse(true, false, null, false, true));
        long before = comments.count();

        CurrentUserContext.setForTests("stranger", List.of("USER"));
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "x", null)))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> {
                    assertThat(ex.getStatus().value()).isEqualTo(403);
                    assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED");
                });
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "x", byFriend.id())))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));

        List<CommentView> top = service.getTopLevelComments(TargetType.POST, POST, PageRequest.of(0, 20)).getContent();
        List<CommentView> replies = service.getReplies(byFriend.id(), PageRequest.of(0, 20)).getContent();
        assertThat(top).hasSize(1);
        assertThat(replies).hasSize(1);
        assertThat(List.of(top.get(0), replies.get(0))).allSatisfy(item -> {
            assertThat(item.authorId()).isNull();
            assertThat(item.targetOwnerId()).isNull();
            assertThat(item.updatedAt()).isNull();
            assertThat(item.authorDisplay()).isEqualTo(CommentView.ANONYMOUS_DISPLAY);
        });
        assertThat(comments.count()).isEqualTo(before);
    }

    @Test
    void ac2_outsiderOfFriendsShareCannotReadOrCommentAndLearnsNothing() {
        createAs("friend-b", "private talk", null);
        allow("stranger", new ContentAccessResponse(true, false, null, false, false));
        long before = comments.count();

        CurrentUserContext.setForTests("stranger", List.of("USER"));
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "x", null)))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        assertThatThrownBy(() -> service.getTopLevelComments(TargetType.POST, POST, PageRequest.of(0, 20)))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        assertThat(comments.count()).isEqualTo(before);
    }

    @Test
    void ac4_onlyTheCommentAuthorMayEditOrDelete() {
        CommentView mine = createAs(OWNER, "original", null);

        CurrentUserContext.setForTests("friend-b", List.of("USER"));
        assertThatThrownBy(() -> service.updateComment(mine.id(), new UpdateCommentRequest("hijack")))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        assertThatThrownBy(() -> service.deleteComment(mine.id()))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));
        Comment untouched = comments.findById(mine.id()).orElseThrow();
        assertThat(untouched.getContent()).isEqualTo("original");
        assertThat(untouched.isDeleted()).isFalse();

        CurrentUserContext.setForTests(OWNER, List.of("USER"));
        assertThat(service.updateComment(mine.id(), new UpdateCommentRequest("edited")).content()).isEqualTo("edited");
        service.deleteComment(mine.id());
        assertThat(comments.findById(mine.id()).orElseThrow().isDeleted()).isTrue();
    }

    @Test
    void ac5_closedPlaceAndBlockRefuseNewCommentsWhileHistoryStays() {
        CommentView history = createAs("friend-b", "history", null);
        allow("friend-b", fullAccess(true));
        long before = comments.count();

        CurrentUserContext.setForTests("friend-b", List.of("USER"));
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "new", null)))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> {
                    assertThat(ex.getStatus().value()).isEqualTo(409);
                    assertThat(ex.getCode()).isEqualTo("PLACE_CLOSED");
                });
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "new", history.id())))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PLACE_CLOSED"));
        assertThat(service.getTopLevelComments(TargetType.POST, POST, PageRequest.of(0, 20)).getContent())
                .extracting(CommentView::id).containsExactly(history.id());

        // The post author blocked "blocked-c": post-service then reports the post as not accessible.
        allow("blocked-c", new ContentAccessResponse(true, false, null, false, false));
        CurrentUserContext.setForTests("blocked-c", List.of("USER"));
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "new", null)))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> {
                    assertThat(ex.getStatus().value()).isEqualTo(403);
                    assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED");
                });

        // A reply to a commenter who blocked the replier is refused even when the post is open.
        allow("friend-b", fullAccess(false));
        allow("blocked-c", fullAccess(false));
        when(relationships.get("friend-b", "blocked-c")).thenReturn(new CommentRelationshipClient.Relationship(true, false));
        assertThatThrownBy(() -> service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, "new", history.id())))
                .isInstanceOfSatisfying(CodedApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("PERMISSION_DENIED"));

        assertThat(comments.count()).isEqualTo(before);
        assertThat(comments.findById(history.id()).orElseThrow().isDeleted()).isFalse();
        verify(kafka, times(1)).send(anyString(), anyString(), any());
    }

    private CommentView createAs(String user, String content, String parentId) {
        CurrentUserContext.setForTests(user, List.of("USER"));
        return service.createComment(new CreateCommentRequest(TargetType.POST, POST, OWNER, content, parentId));
    }

    private void backdate(String id, String at) {
        Comment comment = comments.findById(id).orElseThrow();
        comment.setCreatedAt(Instant.parse(at));
        comments.save(comment);
    }

    private void allow(String viewer, ContentAccessResponse access) {
        when(posts.check(POST, viewer)).thenReturn(access);
    }

    private static ContentAccessResponse fullAccess(boolean closed) {
        return new ContentAccessResponse(true, true, OWNER, closed);
    }
}
