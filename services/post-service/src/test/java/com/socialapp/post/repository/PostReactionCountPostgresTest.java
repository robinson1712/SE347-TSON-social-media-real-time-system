package com.socialapp.post.repository;

import com.socialapp.common.enums.Privacy;
import com.socialapp.post.entity.Post;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PB-55: the absolute reaction counter written from reaction events must run
 * on PostgreSQL and leave exactly the stored value, however often it is applied.
 */
@DataJpaTest(properties = {
        "spring.cloud.config.enabled=false",
        "eureka.client.enabled=false",
        "spring.flyway.enabled=true",
        "spring.flyway.schemas=post_reaction_count_test",
        "spring.flyway.default-schema=post_reaction_count_test",
        "spring.datasource.url=${POST_TEST_POSTGRES_URL}",
        "spring.datasource.username=${POST_TEST_POSTGRES_USER:postgres}",
        "spring.datasource.password=${POST_TEST_POSTGRES_PASSWORD:}",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.jpa.properties.hibernate.default_schema=post_reaction_count_test"
})
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@EnabledIfEnvironmentVariable(named = "POST_TEST_POSTGRES_URL", matches = "jdbc:postgresql:.*")
class PostReactionCountPostgresTest {

    @Autowired private PostRepository posts;

    @Test
    void setReactionCountStoresTheAbsoluteValueAndIsIdempotent() {
        String id = posts.saveAndFlush(Post.builder().authorId("reaction-counter-author")
                .content("PB-55 reaction counter").privacy(Privacy.PUBLIC).build()).getId();

        assertThat(posts.setReactionCount(id, 1)).isEqualTo(1);
        assertThat(posts.findById(id).orElseThrow().getReactionCount()).isEqualTo(1);

        // LIKE -> LOVE and a redelivered event both carry the same stored count.
        posts.setReactionCount(id, 1);
        posts.setReactionCount(id, 1);
        assertThat(posts.findById(id).orElseThrow().getReactionCount()).isEqualTo(1);

        // Remove, then a retried remove: the counter lands on 0 once and stays there.
        posts.setReactionCount(id, 0);
        posts.setReactionCount(id, 0);
        assertThat(posts.findById(id).orElseThrow().getReactionCount()).isZero();

        assertThat(posts.setReactionCount("missing-post", 3)).isZero();
    }
}
