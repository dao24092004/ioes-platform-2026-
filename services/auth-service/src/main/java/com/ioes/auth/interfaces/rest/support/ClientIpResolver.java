package com.ioes.auth.interfaces.rest.support;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Component;

/**
 * Lấy IP thật của client.
 *
 * <p>Tách ra khỏi {@code AuthController} để các controller khác dùng chung —
 * tránh copy-paste logic proxy-aware.
 */
@Component
public class ClientIpResolver {

    public String resolve(HttpServletRequest request) {
        String ip = request.getHeader("X-Forwarded-For");
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getHeader("X-Real-IP");
        }
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getRemoteAddr();
        }
        // X-Forwarded-For có thể là danh sách "client, proxy1, proxy2" — phần
        // đầu tiên mới là IP của client thật.
        int comma = ip.indexOf(',');
        if (comma > 0) {
            ip = ip.substring(0, comma).trim();
        }
        return ip;
    }
}
