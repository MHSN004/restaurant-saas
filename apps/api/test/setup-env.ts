process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-test-secret-test-secret-123456';
process.env.TABLE_SESSION_SECRET ??= 'table-secret-table-secret-table-secret-1234';
process.env.CORS_ORIGIN ??= 'http://localhost:3000';
process.env.SUPER_ADMIN_EMAIL = 'admin@platform.test';
process.env.SUPER_ADMIN_PASSWORD = 'SuperSecret123!';
process.env.LOGIN_RATE_LIMIT ??= '1000';
process.env.API_RATE_LIMIT ??= '100000';
