// Used only by `npx auth generate`, which needs an `auth` export it can read the
// plugins from. It never talks to a database: the stub below stands in for D1.
import { createAuth } from "./src/auth";

// An empty database: every query returns no rows, so the CLI sees no tables yet.
const statement = {
  bind: () => statement,
  all: async () => ({ results: [], meta: { changes: 0 } }),
  run: async () => ({ results: [], meta: {} }),
  raw: async () => [],
  first: async () => null,
};
const stub = { prepare: () => statement, batch: async () => [], exec: async () => ({}) };
export const auth = createAuth({
  BETTER_AUTH_URL: "http://localhost:8787",
  BETTER_AUTH_SECRET: "cli-only-not-a-real-secret-0000000000",
  AUTH_DB: stub,
} as unknown as Env);
