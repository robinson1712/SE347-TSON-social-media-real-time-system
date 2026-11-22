package com.socialapp.auth.reset;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import java.time.Clock;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
@Configuration
public class PasswordResetConfig {
    @Bean public Clock passwordResetClock() { return Clock.systemUTC(); }
    @Bean public ThreadPoolTaskExecutor passwordResetExecutor() {
        var executor = new ThreadPoolTaskExecutor();
        executor.setThreadNamePrefix("password-reset-");
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(2);
        executor.setQueueCapacity(128);
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(20);
        return executor;
    }
    @Bean public TransactionTemplate passwordResetTransactions(PlatformTransactionManager manager) {
        return new TransactionTemplate(manager);
    }
}
