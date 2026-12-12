import { testUrls } from './integration-urls';

// Real services, isolated test databases. Runs before any app module is imported.
process.env.NODE_ENV = 'test';
// Run in a non-UTC, non-whole-hour zone so timezone bugs show up the same way locally and in CI.
process.env.TZ = 'Asia/Kolkata';
process.env.LOG_LEVEL = 'error';
process.env.MONGO_URI = testUrls.mongo;
process.env.PG_URI = testUrls.pg;
process.env.REDIS_URL = testUrls.redis;
process.env.RABBITMQ_URL = testUrls.rabbit;
process.env.JWT_SECRET = 'integration-access-secret-0123456789abcdef';
process.env.ARGON2_PEPPER = 'integration-pepper-0123456789abcdefghijk';
process.env.CORS_ORIGINS = 'http://localhost:3001';
process.env.FRONTEND_URL = 'http://localhost:3001';
// Tests reach the API over loopback and send X-Forwarded-For / CF-IPCountry as a proxy would (KI-54).
process.env.TRUST_PROXY = 'loopback';
// The suite signs up and in from one address far more than a person would (limits: unit tests).
process.env.AUTH_RATE_LIMIT_RPM = '100000';
// PhonePe's public sandbox test credentials, set explicitly (the server has no built-in defaults).
process.env.PHONEPE_ENV = 'sandbox';
process.env.PHONEPE_MERCHANT_ID = 'PGTESTPAYUAT';
process.env.PHONEPE_SALT_KEY = '099eb0cd-02cf-4e2a-8aca-3e6c6aff0399';
process.env.PHONEPE_SALT_INDEX = '1';
// AutoPay (PhonePe v2) is faked per test file; these only switch it on.
process.env.PHONEPE_CLIENT_ID = 'TEST_CLIENT';
process.env.PHONEPE_CLIENT_SECRET = 'test-client-secret';
process.env.PHONEPE_WEBHOOK_USERNAME = 'apex-webhook';
process.env.PHONEPE_WEBHOOK_PASSWORD = 'apex-webhook-password';
// A GST-registered seller in Karnataka (29), so invoices split the tax.
process.env.BILLING_SELLER_NAME = 'Apex Test Pvt Ltd';
process.env.BILLING_SELLER_GSTIN = '29ABCDE1234F1Z5';
process.env.BILLING_SELLER_STATE_CODE = '29';

if (!process.env.DEBUG_TESTS) {
  console.log = () => undefined;
  console.error = () => undefined;
  console.warn = () => undefined;
}
