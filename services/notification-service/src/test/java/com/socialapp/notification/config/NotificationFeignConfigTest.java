package com.socialapp.notification.config;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.cloud.openfeign.FeignClientProperties;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.io.ClassPathResource;

import static org.assertj.core.api.Assertions.assertThat;

class NotificationFeignConfigTest {

    @Test
    void openFeignDefaultTimeoutsBindCleanly() throws Exception {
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
    }
}
