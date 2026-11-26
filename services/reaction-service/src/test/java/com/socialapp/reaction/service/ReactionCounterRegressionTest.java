package com.socialapp.reaction.service;

import com.socialapp.common.dto.ContentAccessResponse;
import com.socialapp.common.enums.ReactionType;
import com.socialapp.common.enums.TargetType;
import com.socialapp.common.event.KafkaTopics;
import com.socialapp.common.event.ReactionEvent;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.reaction.dto.UpsertReactionRequest;
import com.socialapp.reaction.entity.Reaction;
import com.socialapp.reaction.repository.ReactionRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.kafka.core.KafkaTemplate;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * PB-55 AC3/AC4: reaction counters must equal the reactions actually stored.
 * The repository is an in-memory store with the same unique (target, user)
 * rule as the table, and every published event is fed to a counter that
 * applies it the way post-service does, including redeliveries.
 */
class ReactionCounterRegressionTest {

    private final Map<String, Reaction> store = new LinkedHashMap<>();
    private final List<ReactionEvent> published = new ArrayList<>();
    private ReactionRepository repository;
    private ReactionService service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        repository = mock(ReactionRepository.class);
        when(repository.findByTargetTypeAndTargetIdAndUserId(any(), anyString(), anyString())).thenAnswer(inv ->
                Optional.ofNullable(store.get(key(inv.getArgument(0), inv.getArgument(1), inv.getArgument(2))))
                        .map(ReactionCounterRegressionTest::copy));
        when(repository.save(any(Reaction.class))).thenAnswer(inv -> {
            Reaction r = inv.getArgument(0);
            String key = key(r.getTargetType(), r.getTargetId(), r.getUserId());
            Reaction stored = store.get(key);
            if (stored != null && !stored.getId().equals(r.getId())) {
                throw new DataIntegrityViolationException("uk_reaction_target_user");
            }
            store.put(key, copy(r));
            return r;
        });
        doAnswer(inv -> {
            Reaction r = inv.getArgument(0);
            store.remove(key(r.getTargetType(), r.getTargetId(), r.getUserId()));
            return null;
        }).when(repository).delete(any(Reaction.class));
        when(repository.countByTargetTypeAndTargetId(any(), anyString())).thenAnswer(inv -> store.values().stream()
                .filter(r -> r.getTargetType() == inv.getArgument(0) && r.getTargetId().equals(inv.getArgument(1)))
                .count());
        when(repository.countByTarget(any(), anyString())).thenAnswer(inv -> store.values().stream()
                .filter(r -> r.getTargetType() == inv.getArgument(0) && r.getTargetId().equals(inv.getArgument(1)))
                .collect(java.util.stream.Collectors.groupingBy(Reaction::getType, java.util.stream.Collectors.counting()))
                .entrySet().stream()
                .map(e -> (ReactionRepository.TypeCount) new ReactionRepository.TypeCount() {
                    public ReactionType getType() { return e.getKey(); }
                    public Long getCount() { return e.getValue(); }
                })
                .toList());

        KafkaTemplate<String, Object> kafka = mock(KafkaTemplate.class);
        when(kafka.send(eq(KafkaTopics.REACTION), anyString(), any())).thenAnswer(inv -> {
            published.add(inv.getArgument(2));
            return null;
        });
        ReactionTargetAccessService access = mock(ReactionTargetAccessService.class);
        when(access.requireReadable(any(), anyString(), any())).thenReturn(new ContentAccessResponse(true, true, "owner"));
        when(access.requireWritable(any(), anyString(), any())).thenReturn(new ContentAccessResponse(true, true, "owner"));
        service = new ReactionService(repository, kafka, access);
    }

    @AfterEach
    void clearUser() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ac3SwitchingLikeToLoveKeepsTotalAtOneAndOnlyChangesTheUsersReaction() {
        Counter counter = new Counter();
        as("user-a");

        service.upsert(react(ReactionType.LIKE));
        counter.apply(last());
        assertThat(counter.value).isEqualTo(1);
        assertThat(last().change()).isEqualTo(ReactionEvent.ADDED);
        assertThat(last().addsReaction()).isTrue();

        service.upsert(react(ReactionType.LOVE));
        counter.apply(last());
        assertThat(counter.value).isEqualTo(1);
        assertThat(last().change()).isEqualTo(ReactionEvent.TYPE_CHANGED);
        assertThat(last().removed()).isFalse();
        assertThat(last().addsReaction()).as("a type switch is not a new reaction (no new notification)").isFalse();
        assertThat(last().targetReactionCount()).isEqualTo(1L);

        assertThat(store).hasSize(1);
        assertThat(store.values().iterator().next().getType()).isEqualTo(ReactionType.LOVE);
        assertThat(service.getSummary(TargetType.POST, "post-1").total()).isEqualTo(counter.value);
    }

    @Test
    void ac3SendingTheSameReactionAgainPublishesNothing() {
        as("user-a");
        service.upsert(react(ReactionType.LIKE));
        int events = published.size();

        service.upsert(react(ReactionType.LIKE));

        assertThat(published).hasSize(events);
        assertThat(store).hasSize(1);
    }

    @Test
    void ac4RemoveThenRetriedRemoveAndRedeliveredEventsNeverGoBelowStoredCount() {
        Counter counter = new Counter();
        as("user-b");
        service.upsert(react(ReactionType.HAHA));
        counter.apply(last());
        as("user-a");
        service.upsert(react(ReactionType.LIKE));
        counter.apply(last());
        assertThat(counter.value).isEqualTo(2);

        service.delete(TargetType.POST, "post-1");
        ReactionEvent removed = last();
        counter.apply(removed);
        assertThat(removed.change()).isEqualTo(ReactionEvent.REMOVED);
        assertThat(removed.targetReactionCount()).isEqualTo(1L);
        assertThat(counter.value).isEqualTo(1);

        int events = published.size();
        service.delete(TargetType.POST, "post-1");
        assertThat(published).as("retried remove is a no-op").hasSize(events);

        counter.apply(removed);
        counter.apply(removed);
        assertThat(counter.value).as("redelivered remove event does not decrement twice").isEqualTo(1);

        as("user-b");
        service.delete(TargetType.POST, "post-1");
        counter.apply(last());
        counter.apply(last());
        assertThat(counter.value).isZero();
        assertThat(service.getSummary(TargetType.POST, "post-1").total()).isZero();
        assertThat(store).isEmpty();
    }

    @Test
    void ac4ConcurrentFirstReactionOfSameUserReturnsTheStoredRowWithoutSecondEvent() {
        as("user-a");
        Reaction racer = Reaction.builder().id("racer").targetType(TargetType.POST).targetId("post-1")
                .targetOwnerId("owner").userId("user-a").type(ReactionType.LIKE).build();
        when(repository.findByTargetTypeAndTargetIdAndUserId(TargetType.POST, "post-1", "user-a"))
                .thenReturn(Optional.empty())
                .thenAnswer(inv -> Optional.ofNullable(store.get(key(TargetType.POST, "post-1", "user-a"))));
        store.put(key(TargetType.POST, "post-1", "user-a"), racer);

        Reaction result = service.upsert(react(ReactionType.LIKE));

        assertThat(result.getId()).isEqualTo("racer");
        assertThat(published).isEmpty();
        assertThat(store).hasSize(1);
    }

    private static final class Counter {
        int value;

        /** Mirrors PostService.applyReactionEvent: absolute count wins. */
        void apply(ReactionEvent event) {
            value = (int) Math.max(0, event.targetReactionCount());
        }
    }

    private ReactionEvent last() {
        return published.get(published.size() - 1);
    }

    private static UpsertReactionRequest react(ReactionType type) {
        return new UpsertReactionRequest(TargetType.POST, "post-1", null, type);
    }

    private static void as(String userId) {
        CurrentUserContext.setForTests(userId, List.of("USER"));
    }

    private static String key(TargetType type, String targetId, String userId) {
        return type + "|" + targetId + "|" + userId;
    }

    private static Reaction copy(Reaction r) {
        return Reaction.builder().id(r.getId()).targetType(r.getTargetType()).targetId(r.getTargetId())
                .targetOwnerId(r.getTargetOwnerId()).userId(r.getUserId()).type(r.getType()).build();
    }
}
