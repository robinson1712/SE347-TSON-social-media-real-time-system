package com.socialapp.common.security;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.support.PropertySourcesPlaceholderConfigurer;
import org.springframework.core.env.MapPropertySource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PB-38 AC1/AC5: a service only accepts X-User-Id / X-User-Roles signed by api-gateway, so a
 * request sent straight to a service port cannot choose the identity or the ADMIN role.
 */
class PB38GatewayTrustHeaderAuthFilterTest {

    private static final String SECRET = "test-secret-that-is-at-least-256-bits-long-for-hmac-sha-256";
    private static final long NOW = 1_800_000_000L;

    private final GatewayTrustSignature signature = new GatewayTrustSignature(SECRET);

    @Test
    void gatewaySignedIdentityIsAccepted() throws Exception {
        MockHttpServletRequest request = identity("alice", "USER");
        sign(request, "alice", "USER", NOW);

        Result result = run(strict(), request);

        assertThat(result.status).isEqualTo(200);
        assertThat(result.userId).isEqualTo("alice");
    }

    @Test
    void unsignedIdentityIsRefusedInStrictMode() throws Exception {
        Result result = run(strict(), identity("admin", "ADMIN"));

        assertThat(result.status).isEqualTo(401);
        assertThat(result.chainCalled).isFalse();
        assertThat(result.body).contains("UNAUTHENTICATED");
    }

    @Test
    void escalatingTheRoleBreaksTheSignature() throws Exception {
        MockHttpServletRequest request = identity("alice", "USER,ADMIN");
        sign(request, "alice", "USER", NOW);

        assertThat(run(strict(), request).status).isEqualTo(401);
    }

    @Test
    void replayingAnotherUsersSignatureIsRefused() throws Exception {
        MockHttpServletRequest request = identity("bob", "USER");
        sign(request, "alice", "USER", NOW);

        assertThat(run(strict(), request).status).isEqualTo(401);
    }

    @Test
    void expiredSignatureIsRefused() throws Exception {
        long old = NOW - GatewayTrustSignature.MAX_SKEW_SECONDS - 1;
        MockHttpServletRequest request = identity("alice", "USER");
        sign(request, "alice", "USER", old);

        assertThat(run(strict(), request).status).isEqualTo(401);
    }

    @Test
    void signatureFromAnotherSecretIsRefusedEvenWhenLenient() throws Exception {
        MockHttpServletRequest request = identity("alice", "USER");
        GatewayTrustSignature other = new GatewayTrustSignature("another-secret-another-secret-another-secret-123");
        request.addHeader(GatewayTrustSignature.TIMESTAMP_HEADER, Long.toString(NOW));
        request.addHeader(GatewayTrustSignature.SIGNATURE_HEADER, other.sign("alice", "USER", NOW));

        HeaderAuthFilter lenient = new HeaderAuthFilter(signature, false, () -> NOW);
        assertThat(run(lenient, request).status).isEqualTo(401);
    }

    @Test
    void anonymousInternalCallStillPassesInStrictMode() throws Exception {
        Result result = run(strict(), new MockHttpServletRequest("GET", "/internal/users/u1/friend-ids"));

        assertThat(result.status).isEqualTo(200);
        assertThat(result.chainCalled).isTrue();
        assertThat(result.userId).isNull();
    }

    @Test
    void lenientModeKeepsUnsignedHeadersForLocalTests() throws Exception {
        HeaderAuthFilter lenient = new HeaderAuthFilter(signature, false, () -> NOW);

        Result result = run(lenient, identity("alice", "USER"));

        assertThat(result.status).isEqualTo(200);
        assertThat(result.userId).isEqualTo("alice");
    }

    @Test
    void springBeanWithoutConfigurationRefusesUnsignedIdentity() throws Exception {
        // A service that starts without Config Server has no app.security.* properties at all.
        try (var context = springContext(Map.of())) {
            Result result = run(context.getBean(HeaderAuthFilter.class), identity("admin", "ADMIN"));

            assertThat(result.status).isEqualTo(401);
            assertThat(result.chainCalled).isFalse();
        }
    }

    @Test
    void springBeanAcceptsUnsignedIdentityOnlyWhenATestOptsOut() throws Exception {
        try (var context = springContext(Map.of("app.security.require-gateway-auth", "false"))) {
            Result result = run(context.getBean(HeaderAuthFilter.class), identity("alice", "USER"));

            assertThat(result.status).isEqualTo(200);
            assertThat(result.userId).isEqualTo("alice");
        }
    }

    @Test
    void contextIsClearedAfterTheRequest() throws Exception {
        MockHttpServletRequest request = identity("alice", "USER");
        sign(request, "alice", "USER", NOW);

        run(strict(), request);

        assertThat(CurrentUserContext.getUserId()).isNull();
    }

    private static AnnotationConfigApplicationContext springContext(Map<String, Object> properties) {
        var context = new AnnotationConfigApplicationContext();
        context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("test", properties));
        context.register(PropertySourcesPlaceholderConfigurer.class, HeaderAuthFilter.class);
        context.refresh();
        return context;
    }

    private HeaderAuthFilter strict() {
        return new HeaderAuthFilter(signature, true, () -> NOW);
    }

    private static MockHttpServletRequest identity(String userId, String roles) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/posts/p1");
        request.addHeader(HeaderAuthFilter.USER_ID_HEADER, userId);
        request.addHeader(HeaderAuthFilter.USER_ROLES_HEADER, roles);
        return request;
    }

    private void sign(MockHttpServletRequest request, String userId, String roles, long at) {
        request.addHeader(GatewayTrustSignature.TIMESTAMP_HEADER, Long.toString(at));
        request.addHeader(GatewayTrustSignature.SIGNATURE_HEADER, signature.sign(userId, roles, at));
    }

    private static Result run(HeaderAuthFilter filter, MockHttpServletRequest request) throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<String> seen = new AtomicReference<>();
        boolean[] called = {false};
        FilterChain chain = (req, res) -> {
            called[0] = true;
            seen.set(CurrentUserContext.getUserId());
        };
        filter.doFilter(request, response, chain);
        return new Result(response.getStatus(), seen.get(), called[0], response.getContentAsString());
    }

    private record Result(int status, String userId, boolean chainCalled, String body) {}
}
