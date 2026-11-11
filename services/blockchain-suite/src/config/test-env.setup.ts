/**
 * Jest setup: cap secret gia cho test.
 *
 * app.config.ts theo ADR-008 fail-fast khi thieu secret, ke ca o dev. Jest
 * chay khong co .env nen moi suite import app.config deu chet ngay luc load.
 *
 * Cac gia tri duoi day la placeholder chi dung trong test, KHONG phai secret
 * that, va khong duoc dung lai o bat ky moi truong nao khac. Chi dat khi bien
 * chua ton tai, de CI co the ghi de bang gia tri rieng.
 */
const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  POSTGRES_PASSWORD: 'test-postgres-password',
  JWT_SECRET:
    'test-only-jwt-secret-at-least-256-bits-long-for-hs256-signing-not-a-real-key',
  BLOCKCHAIN_PRIVATE_KEY:
    '0000000000000000000000000000000000000000000000000000000000000001',
  BLOCKCHAIN_CONTRACT_ADDRESS: '0x0000000000000000000000000000000000000000',
};

for (const [key, value] of Object.entries(TEST_ENV)) {
  if (process.env[key] === undefined || process.env[key] === '') {
    process.env[key] = value;
  }
}
