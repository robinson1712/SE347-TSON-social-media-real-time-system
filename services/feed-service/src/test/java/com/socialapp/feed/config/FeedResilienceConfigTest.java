package com.socialapp.feed.config;

import io.github.resilience4j.common.CompositeCustomizer;
import io.github.resilience4j.common.timelimiter.configuration.TimeLimiterConfigCustomizer;
import io.github.resilience4j.springboot3.timelimiter.autoconfigure.TimeLimiterProperties;
import io.github.resilience4j.timelimiter.TimeLimiterConfig;
import io.github.resilience4j.timelimiter.TimeLimiterRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.cloud.openfeign.FeignClientProperties;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.io.ClassPathResource;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class FeedResilienceConfigTest {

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
        assertThat(defaultFeign.getReadTimeout()).isEqualTo(10000);

        TimeLimiterProperties tlProps = binder.bind("resilience4j.timelimiter", TimeLimiterProperties.class)
                .orElseGet(TimeLimiterProperties::new);
        var tlCustomizer = new CompositeCustomizer<TimeLimiterConfigCustomizer>(List.of());
        Map<String, TimeLimiterConfig> tlConfigs = new LinkedHashMap<>();
        tlProps.getConfigs().forEach((name, props) ->
                tlConfigs.put(name, tlProps.createTimeLimiterConfig(name, props, tlCustomizer)));
        TimeLimiterRegistry tlRegistry = TimeLimiterRegistry.of(tlConfigs);

        assertThat(tlRegistry.getDefaultConfig().getTimeoutDuration())
                .isEqualTo(Duration.ofSeconds(11))
                .isGreaterThan(Duration.ofMillis(defaultFeign.getReadTimeout()));
    }
}
