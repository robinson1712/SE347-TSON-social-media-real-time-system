package com.socialapp.common.security;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class HeaderAuthFilterTest {

    private final HeaderAuthFilter filter = new HeaderAuthFilter();

    @AfterEach
    void tearDown() {
        CurrentUserContext.clearForTests();
    }

    @Test
    void ignoresBlankOrWhitespaceUserIdHeader() throws Exception {
        for (String header : new String[]{"", "   ", "\t\n"}) {
            MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/posts");
            request.addHeader(HeaderAuthFilter.USER_ID_HEADER, header);
            request.addHeader(HeaderAuthFilter.USER_ROLES_HEADER, "ADMIN");
            AtomicReference<String> observedUser = new AtomicReference<>("unset");
            AtomicReference<Boolean> observedAuth = new AtomicReference<>(true);

            FilterChain chain = (req, res) -> {
                observedUser.set(CurrentUserContext.getUserId());
                observedAuth.set(CurrentUserContext.isAuthenticated());
            };

            filter.doFilter(request, new MockHttpServletResponse(), chain);

            assertThat(observedUser.get()).isNull();
            assertThat(observedAuth.get()).isFalse();
            assertThat(CurrentUserContext.getUserId()).isNull();
        }
    }

    @Test
    void populatesTrimmedUserIdAndClearsContextAfterRequest() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/posts");
        request.addHeader(HeaderAuthFilter.USER_ID_HEADER, "  user-42  ");
        request.addHeader(HeaderAuthFilter.USER_ROLES_HEADER, "USER,ADMIN");
        AtomicReference<String> observedUser = new AtomicReference<>();
        AtomicReference<Boolean> observedAdmin = new AtomicReference<>(false);

        FilterChain chain = (req, res) -> {
            observedUser.set(CurrentUserContext.getUserId());
            observedAdmin.set(CurrentUserContext.getRoles() != null && CurrentUserContext.getRoles().contains("ADMIN"));
        };

        filter.doFilter(request, new MockHttpServletResponse(), chain);

        assertThat(observedUser.get()).isEqualTo("user-42");
        assertThat(observedAdmin.get()).isTrue();
        assertThat(CurrentUserContext.getUserId()).isNull();
    }
}
