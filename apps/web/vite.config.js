var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
var _a, _b, _c, _d;
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
/**
 * Đích backend mà dev server proxy tới.
 *
 * - `api`  → Spring Cloud Gateway (:8080). Gateway giữ nguyên hậu tố `/api/**`
 *   và tự StripPrefix theo từng route, nên proxy KHÔNG được rewrite path.
 * - `ws`   → exam-suite (:9005) — socket.io phục vụ `/socket.io` trên chính
 *   cổng HTTP của NestJS. Không đi qua gateway vì gateway chặn handshake
 *   không kèm header `Authorization`.
 *
 * Ghi đè được bằng biến môi trường để chạy stack ở máy khác.
 */
var API_TARGET = (_a = process.env.VITE_PROXY_API_TARGET) !== null && _a !== void 0 ? _a : 'http://localhost:8080';
var WS_TARGET = (_b = process.env.VITE_PROXY_WS_TARGET) !== null && _b !== void 0 ? _b : 'http://localhost:9005';
/**
 * Host nào được phép phục vụ trang.
 *
 * Vite (từ 5.4.8) chặn mọi `Host` header không nằm trong danh sách này và
 * trả 403 "Blocked request" — đúng để chống DNS rebinding. Nhưng khi mở
 * trang từ điện thoại qua ngrok, `Host` là domain ngrok (ngẫu nhiên mỗi lần
 * chạy) nên mặc định của Vite sẽ chặn ⇒ trang trắng, không phải "Network Error".
 *
 * Vì dev server chỉ chạy ở máy local, cho phép toàn bộ subdomain ngrok là
 * chấp nhận được. Biến `VITE_ALLOWED_HOSTS` để thêm host cụ thể khi cần.
 */
var allowedHosts = __spreadArray([
    '.localhost',
    '.ngrok-free.app',
    '.ngrok-free.dev',
    '.ngrok.io',
    '.ngrok.app',
    '.ngrok.dev'
], ((_d = (_c = process.env.VITE_ALLOWED_HOSTS) === null || _c === void 0 ? void 0 : _c.split(',').map(function (h) { return h.trim(); }).filter(Boolean)) !== null && _d !== void 0 ? _d : []), true);
/**
 * Proxy để web app và API cùng origin.
 *
 * Khi mở trang từ điện thoại (qua ngrok hoặc IP LAN), origin của trang khác
 * `localhost`. Nếu frontend gọi thẳng `http://localhost:8080` thì:
 *   - trên điện thoại, `localhost` là chính điện thoại ⇒ không kết nối được;
 *   - origin khác nhau ⇒ CORS chặn ⇒ axios báo "Network Error".
 *
 * Proxy cho phép frontend dùng đường dẫn tương đối (`/api/...`) nên mọi
 * request luôn cùng origin với trang, không cần CORS.
 */
var proxy = {
    '/api': {
        target: API_TARGET,
        changeOrigin: true,
    },
    '/socket.io': {
        target: WS_TARGET,
        changeOrigin: true,
        ws: true,
    },
};
// https://vitejs.dev/config/
export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
            '@/public': path.resolve(__dirname, './public'),
        },
    },
    server: {
        port: 3000,
        open: true,
        host: true,
        allowedHosts: allowedHosts,
        proxy: proxy,
    },
    preview: {
        port: 4173,
        allowedHosts: allowedHosts,
        proxy: proxy,
    },
    build: {
        outDir: 'dist',
        sourcemap: true,
        rollupOptions: {
            output: {
                manualChunks: {
                    vendor: ['react', 'react-dom', 'react-router-dom'],
                    utils: ['axios', 'date-fns', 'zod', 'zustand'],
                },
            },
        },
    },
});
