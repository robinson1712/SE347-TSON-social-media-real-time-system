package com.socialapp.common.event;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The no-docker and Azure brokers run with {@code auto.create.topics.enable=false} and create
 * topics only from {@code infra/no-docker/config/kafka/topics.txt}. A topic missing there makes
 * producers block on metadata and listeners never receive anything, so every constant in
 * {@link KafkaTopics} must be listed in that file.
 */
class KafkaTopicsProvisioningTest {

    @Test
    void everyKafkaTopicIsProvisionedForNoDockerBroker() throws IOException, IllegalAccessException {
        Path topicsFile = findTopicsFile();
        Set<String> provisioned = Files.readAllLines(topicsFile).stream()
                .map(String::trim)
                .filter(line -> !line.isEmpty() && !line.startsWith("#"))
                .collect(Collectors.toSet());

        List<String> declared = new ArrayList<>();
        for (Field field : KafkaTopics.class.getDeclaredFields()) {
            int modifiers = field.getModifiers();
            if (Modifier.isStatic(modifiers) && Modifier.isFinal(modifiers) && field.getType() == String.class) {
                declared.add((String) field.get(null));
            }
        }

        assertThat(declared).isNotEmpty();
        assertThat(provisioned).as("topics in %s", topicsFile).containsAll(declared);
    }

    private static Path findTopicsFile() {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null) {
            Path candidate = dir.resolve("infra/no-docker/config/kafka/topics.txt");
            if (Files.isRegularFile(candidate)) {
                return candidate;
            }
            dir = dir.getParent();
        }
        throw new IllegalStateException("infra/no-docker/config/kafka/topics.txt not found above working directory");
    }
}
