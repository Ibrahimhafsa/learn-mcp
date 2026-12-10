import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Creates the sign-in tables in the test database before each test file.
await applyD1Migrations(env.AUTH_DB, (env as unknown as { TEST_MIGRATIONS: never[] }).TEST_MIGRATIONS);
