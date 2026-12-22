/** Each test worker has its own copy of the database. */
process.env.DATABASE_URL = `${process.env.TEST_DATABASE_BASE}_${process.env.VITEST_POOL_ID}`;
