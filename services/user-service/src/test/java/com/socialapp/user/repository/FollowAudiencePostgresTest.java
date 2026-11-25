package com.socialapp.user.repository;

import com.socialapp.user.controller.InternalRelationshipController;
import com.socialapp.user.dto.FeedSourcesResponse;
import com.socialapp.user.entity.Block;
import com.socialapp.user.entity.Follow;
import com.socialapp.user.entity.Friendship;
import com.socialapp.user.entity.FriendshipStatus;
import com.socialapp.user.service.FollowService;
import com.socialapp.user.service.FriendshipService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.core.KafkaTemplate;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PB-55: follower/following lists used by feed fanout and read-time filtering,
 * run against PostgreSQL in an isolated schema.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=create-drop",
        "spring.jpa.properties.hibernate.default_schema=user_follow_audience_test",
        "spring.jpa.properties.hibernate.hbm2ddl.create_namespaces=true"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import({FollowService.class, FriendshipService.class, InternalRelationshipController.class})
@EnabledIfEnvironmentVariable(named = "RUN_NATIVE_POSTGRES_TESTS", matches = "true")
class FollowAudiencePostgresTest {

    @Autowired private FollowRepository follows;
    @Autowired private BlockRepository blocks;
    @Autowired private FriendshipRepository friendships;
    @Autowired private InternalRelationshipController internal;
    @MockBean private KafkaTemplate<String, Object> kafka;

    @BeforeEach
    void seed() {
        follows.deleteAll();
        blocks.deleteAll();
        friendships.deleteAll();
        Instant t = Instant.parse("2026-11-01T00:00:00Z");
        follow("a", "b", t);
        follow("c", "b", t.plusSeconds(1));
        follow("blocked-by-b", "b", t.plusSeconds(2));
        follow("blocker-of-b", "b", t.plusSeconds(3));
        follow("a", "d", t.plusSeconds(4));
        follow("a", "blocks-a", t.plusSeconds(5));
        blocks.save(Block.builder().id("k1").blockerId("b").blockedId("blocked-by-b").createdAt(t).build());
        blocks.save(Block.builder().id("k2").blockerId("blocker-of-b").blockedId("b").createdAt(t).build());
        blocks.save(Block.builder().id("k3").blockerId("blocks-a").blockedId("a").createdAt(t).build());
        friendships.save(Friendship.builder().id("f1").requesterId("a").addresseeId("e")
                .status(FriendshipStatus.ACCEPTED).createdAt(t).build());
    }

    @Test
    void followerIdsIsTheCurrentFollowAudienceWithoutBlockedPairs() {
        assertThat(internal.followerIds("b")).containsExactly("a", "c");
        assertThat(internal.followerIds("nobody")).isEmpty();
    }

    @Test
    void feedSourcesSeparateFriendsFromFollowsAndDropBlockedPairs() {
        FeedSourcesResponse sources = internal.feedSources("a");

        assertThat(sources.friendIds()).containsExactly("e");
        assertThat(sources.followingIds()).containsExactly("b", "d");
    }

    @Test
    void unfollowIsReflectedImmediately() {
        follows.findByFollowerIdAndFolloweeId("a", "b").ifPresent(follows::delete);

        assertThat(internal.followerIds("b")).containsExactly("c");
        assertThat(internal.feedSources("a").followingIds()).containsExactly("d");
    }

    private void follow(String follower, String followee, Instant at) {
        follows.save(Follow.builder().followerId(follower).followeeId(followee).createdAt(at).build());
    }
}
