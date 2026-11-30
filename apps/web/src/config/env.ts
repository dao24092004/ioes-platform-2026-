/**
 * Biến môi trường của web app.
 *
 * Vite chỉ phơi ra biến có tiều tố `VITE_`, và thay thế chúng lúc build chứ
 * không đọc lúc chạy — nên gom về một chỗ để không rải `import.meta.env` khắp
 * code và để mọi giá trị mặc định nằm cùng một nơi.
 */

/**
 * Gốc của API Gateway.
 *
 * - Rỗng ⇒ dùng đường dẫn tương đối (`/api/...`), request đi qua proxy của
 *   vite dev server nên **cùng origin với trang**. Đây là chế độ mặc định vì
 *   nó là chế độ duy nhất chạy được khi mở trang từ điện thoại (qua ngrok hoặc
 *   IP LAN): lúc đó origin của trang khác `localhost`, và nếu gọi thẳng
 *   `http://localhost:8080` thì trình duyệt chặn do CORS ⇒ axios báo
 *   "Network Error".
 * - Có giá trị ⇒ gọi thẳng origin đó (dùng khi deploy với nginx/Ingress
 *   riêng, hoặc khi cần trỏ sang host khác).
 */
function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim();
  return configured ?? '';
}

interface Env {
  /** Gốc của API Gateway (Spring Cloud Gateway). Rỗng = dùng đường dẫn tương đối. */
  apiBaseUrl: string;
  /** Bật log chi tiết ở môi trường dev. */
  isDev: boolean;
}

export const env: Env = {
  apiBaseUrl: resolveApiBaseUrl(),
  isDev: import.meta.env.DEV,
};
