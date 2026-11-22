package com.socialapp.gateway.config;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import reactor.core.publisher.Mono;

import static org.assertj.core.api.Assertions.assertThat;

class GatewayProposalCorsTest {

    @Test
    void allowsBrowserToSendTheIdempotencyKeyWithTheProposal() {
        var exchange = MockServerWebExchange.from(MockServerHttpRequest.options("http://localhost:8080/api/place-proposals")
                .header(HttpHeaders.ORIGIN, "http://localhost:3000")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "authorization,content-type,idempotency-key")
                .build());
        new GatewayConfig().corsWebFilter("http://localhost:3000")
                .filter(exchange, ignored -> Mono.error(new AssertionError("Preflight must end at the Gateway")))
                .block();

        assertThat(exchange.getResponse().getHeaders().getAccessControlAllowOrigin()).isEqualTo("http://localhost:3000");
        assertThat(exchange.getResponse().getHeaders().getAccessControlAllowHeaders())
                .contains("authorization", "content-type", "idempotency-key");
    }
}
