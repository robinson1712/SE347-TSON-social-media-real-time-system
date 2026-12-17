package com.socialapp.post.service;

import com.socialapp.common.enums.Privacy;
import com.socialapp.common.exception.ServiceUnavailableException;
import com.socialapp.common.security.CurrentUserContext;
import com.socialapp.post.client.FanpageAuthorizationClient;
import com.socialapp.post.client.PostAccountClient;
import com.socialapp.post.client.UserServiceClient;
import com.socialapp.post.dto.CreatePostRequest;
import com.socialapp.post.repository.PostRepository;
import feign.FeignException;
import feign.Request;
import io.github.resilience4j.common.CompositeCustomizer;
import io.github.resilience4j.common.timelimiter.configuration.TimeLimiterConfigCustomizer;
import io.github.resilience4j.springboot3.timelimiter.autoconfigure.TimeLimiterProperties;
import io.github.resilience4j.timelimiter.TimeLimiterConfig;
import io.github.resilience4j.timelimiter.TimeLimiterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.cloud.client.circuitbreaker.NoFallbackAvailableException;
import org.springframework.cloud.openfeign.FeignClientProperties;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.io.ClassPathResource;
import org.springframework.kafka.core.KafkaTemplate;

import java.time.Duration;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PostDownstreamResilienceTest {

    @AfterEach
    void clearContext() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void openFeignTimeoutsAndDefaultTimeLimiterBindCleanly() throws Exception {
        var loaded = new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml"));
        var propertySources = new MutablePropertySources();
        loaded.forEach(propertySources::addLast);
        var binder = new Binder(ConfigurationPropertySources.from(propertySources));

        FeignClientProperties feignProps = binder.bind("spring.cloud.openfeign.client", FeignClientProperties.class)
                .get();
        var defaultFeign = feignProps.getConfig().get("default");
        assertThat(defaultFeign).isNotNull();
        assertThat(defaultFeign.getConnectTimeout()).isEqualTo(3000);
        assertThat(defaultFeign.getReadTimeout()).isEqualTo(6000);

        TimeLimiterProperties tlProps = binder.bind("resilience4j.timelimiter", TimeLimiterProperties.class)
                .orElseGet(TimeLimiterProperties::new);
        var tlCustomizer = new CompositeCustomizer<TimeLimiterConfigCustomizer>(List.of());
        Map<String, TimeLimiterConfig> tlConfigs = new LinkedHashMap<>();
        tlProps.getConfigs().forEach((name, props) ->
                tlConfigs.put(name, tlProps.createTimeLimiterConfig(name, props, tlCustomizer)));
        TimeLimiterRegistry tlRegistry = TimeLimiterRegistry.of(tlConfigs);

        assertThat(tlRegistry.getDefaultConfig().getTimeoutDuration())
                .isEqualTo(Duration.ofSeconds(7))
                .isGreaterThan(Duration.ofMillis(defaultFeign.getReadTimeout()));
    }

    @Test
    @SuppressWarnings("unchecked")
    void postServiceMapsFanpageAuthorizationOutageToServiceUnavailable() {
        var posts = mock(PostRepository.class);
        var kafka = (KafkaTemplate<String, Object>) mock(KafkaTemplate.class);
        var users = mock(UserServiceClient.class);
        var fanpages = mock(FanpageAuthorizationClient.class);
        var service = new PostService(posts, kafka, users, fanpages);

        CurrentUserContext.setForTests("user-1", List.of("USER"));
        when(fanpages.canManagePosts("page-1", "user-1"))
                .thenThrow(new NoFallbackAvailableException("No fallback available.", new RuntimeException("timeout")));

        assertThatThrownBy(() -> service.createPost(new CreatePostRequest(
                "hello", List.of(), Privacy.PUBLIC, null, "page-1", List.of(), List.of())))
                .isInstanceOf(ServiceUnavailableException.class);
    }

    @Test
    void accountVerificationMapsDownstreamOutageTo503AndAuthRejectionToNull() {
        var accounts = mock(PostAccountClient.class);
        var dummyReq = Request.create(Request.HttpMethod.GET, "/api/auth/me", Collections.emptyMap(), null, null, null);

        when(accounts.get("outage-user"))
                .thenThrow(new NoFallbackAvailableException("No fallback available.", new RuntimeException("timeout")));
        assertThatThrownBy(() -> AccountVerification.fetch(accounts, "outage-user"))
                .isInstanceOfSatisfying(PostPayloadFailure.class, ex -> {
                    assertThat(ex.status()).isEqualTo(503);
                    assertThat(ex.code()).isEqualTo("SERVICE_UNAVAILABLE");
                });

        when(accounts.get("banned-user"))
                .thenThrow(new FeignException.Forbidden("403", dummyReq, null, null));
        assertThat(AccountVerification.fetch(accounts, "banned-user")).isNull();
    }
}
