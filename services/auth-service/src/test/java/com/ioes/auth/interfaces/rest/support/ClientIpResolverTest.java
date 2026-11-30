package com.ioes.auth.interfaces.rest.support;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClientIpResolverTest {

    private static MockHttpServletRequest request(String xff) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("10.0.0.5");
        if (xff != null) {
            request.addHeader("X-Forwarded-For", xff);
        }
        return request;
    }

    @Test
    void ignoresClientSuppliedPrefixAndTakesAddressAddedByGateway() {
        ClientIpResolver resolver = new ClientIpResolver(1);

        // Client tự gửi "1.2.3.4", gateway nối địa chỉ thật 203.0.113.9 vào cuối.
        assertThat(resolver.resolve(request("1.2.3.4, 203.0.113.9"))).isEqualTo("203.0.113.9");
    }

    @Test
    void spoofedHeadersDoNotChangeTheResolvedKey() {
        ClientIpResolver resolver = new ClientIpResolver(1);

        String a = resolver.resolve(request("9.9.9.1, 203.0.113.9"));
        String b = resolver.resolve(request("9.9.9.2, 8.8.8.8, 203.0.113.9"));

        assertThat(a).isEqualTo(b).isEqualTo("203.0.113.9");
    }

    @Test
    void ignoresXRealIpBecauseNoTrustedProxySetsIt() {
        ClientIpResolver resolver = new ClientIpResolver(1);
        MockHttpServletRequest req = request(null);
        req.addHeader("X-Real-IP", "1.2.3.4");

        assertThat(resolver.resolve(req)).isEqualTo("10.0.0.5");
    }

    @Test
    void supportsAdditionalTrustedProxyInFrontOfGateway() {
        ClientIpResolver resolver = new ClientIpResolver(2);

        // client giả → LB thêm IP thật → gateway thêm IP của LB.
        assertThat(resolver.resolve(request("6.6.6.6, 203.0.113.9, 10.1.1.1")))
                .isEqualTo("203.0.113.9");
    }

    @Test
    void shorterChainThanTrustedHopsUsesFirstEntry() {
        ClientIpResolver resolver = new ClientIpResolver(2);

        assertThat(resolver.resolve(request("203.0.113.9"))).isEqualTo("203.0.113.9");
    }

    @Test
    void fallsBackToRemoteAddrWithoutHeaderOrWhenHopsIsZero() {
        assertThat(new ClientIpResolver(1).resolve(request(null))).isEqualTo("10.0.0.5");
        assertThat(new ClientIpResolver(0).resolve(request("1.2.3.4"))).isEqualTo("10.0.0.5");
    }

    @Test
    void rejectsNegativeHops() {
        assertThatThrownBy(() -> new ClientIpResolver(-1))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
