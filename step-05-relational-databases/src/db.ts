import pg from "pg";

// One database connection for ONE request. A Worker may not share a connection
// between requests (each request has its own I/O), so every request opens its own
// and closes it when the response is done. Hyperdrive in step 6 makes opening
// cheap by reusing connections behind the scenes.
//
// The connection is opened only when the first query runs, so a request that never
// touches the database (an unauthorised call, tools/list) never connects.
export class RequestDb {
  readonly #url: string;
  #connecting?: Promise<pg.Client>;
  #closed = false;
  #ended = false;
  #ending = false;
  readonly #inFlight = new Set<Promise<unknown>>();

  constructor(url: string) {
    this.#url = url;
  }

  #connect(): Promise<pg.Client> {
    this.#connecting ??= (async () => {
      // statement_timeout: Postgres cancels any statement that runs over 8 seconds.
      const client = new pg.Client({ connectionString: this.#url, statement_timeout: 8000 });
      // A dropped connection must be logged, not thrown as an unhandled error that
      // would take the request down. After we call end() the socket closes on
      // purpose and may report "Stream was cancelled", which is not a problem.
      client.on("error", (error) => {
        if (!this.#ending) console.error("database connection error:", error.message);
      });
      await client.connect();
      return client;
    })();
    return this.#connecting;
  }

  // Runs one fixed statement. `params` are sent separately from the SQL text, so
  // a value can never be read as SQL.
  async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[]): Promise<T[]> {
    if (this.#closed) throw new Error("The database connection for this request is already closed.");
    const run = (async () => {
      const client = await this.#connect();
      return (await client.query(sql, [...params])).rows as T[];
    })();
    this.#inFlight.add(run);
    try {
      return await run;
    } finally {
      this.#inFlight.delete(run);
    }
  }

  // Waits for queries still running, then closes. Safe to call more than once.
  async close(): Promise<void> {
    this.#closed = true; // no new queries from here on
    await Promise.allSettled([...this.#inFlight]);
    if (!this.#connecting || this.#ended) return;
    this.#ended = true;
    this.#ending = true; // from now on errors from this socket are expected
    const client = await this.#connecting.catch(() => undefined);
    await client?.end().catch(() => undefined);
  }
}
