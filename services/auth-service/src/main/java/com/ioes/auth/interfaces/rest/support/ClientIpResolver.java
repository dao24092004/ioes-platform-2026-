package com.ioes.auth.interfaces.rest.support;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Lấy IP thật của client.
 *
 * <p>Tách ra khỏi {@code AuthController} để các controller khác dùng chung —
 * tránh copy-paste logic proxy-aware.
 *
 * <p>{@code X-Forwarded-For} có dạng {@code "a, b, c"}: mỗi proxy NỐI THÊM địa chỉ
 * nó nhìn thấy vào CUỐI danh sách. Phần đầu do client tự gửi nên giả mạo được tuỳ
 * ý — dùng nó làm khoá rate limit thì mỗi request đổi header là né được giới hạn.
 * Vì vậy chỉ tin {@code trustedProxyHops} phần tử cuối (do proxy của mình thêm):
 * IP client là phần tử thứ {@code trustedProxyHops} tính từ cuối.
 *
 * <p>Mặc định 1 hop: API Gateway (Spring Cloud Gateway nối địa chỉ kết nối vào
 * cuối X-Forwarded-For). Nếu đặt thêm load balancer/nginx phía trước gateway thì
 * tăng {@code security.trusted-proxy-hops} tương ứng.
 *
 * <p>{@code X-Real-IP} không được dùng vì gateway không ghi đè header này — client
 * gửi gì thì service nhận nấy.
 */
@Component
public class ClientIpResolver {

    private final int trustedProxyHops;

    public ClientIpResolver(@Value("${security.trusted-proxy-hops:1}") int trustedProxyHops) {
        if (trustedProxyHops < 0) {
            throw new IllegalArgumentException("security.trusted-proxy-hops must be >= 0");
        }
        this.trustedProxyHops = trustedProxyHops;
    }

    public String resolve(HttpServletRequest request) {
        String forwardedFor = request.getHeader("X-Forwarded-For");
        if (trustedProxyHops == 0 || forwardedFor == null || forwardedFor.isBlank()) {
            return request.getRemoteAddr();
        }

        String[] hops = forwardedFor.split(",");
        // Chuỗi ngắn hơn số proxy tin cậy → toàn bộ đều do proxy của mình ghi,
        // phần tử đầu là client.
        int index = Math.max(0, hops.length - trustedProxyHops);
        String ip = hops[index].trim();
        if (ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            return request.getRemoteAddr();
        }
        return ip;
    }
}
