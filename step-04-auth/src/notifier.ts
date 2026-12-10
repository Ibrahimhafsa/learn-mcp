import type { ServerNotifier } from "@modelcontextprotocol/server";

// The handler (src/index.ts) owns the change-event bus, so only it can hand
// out the notifier. This module holds that one reference so tools can call it
// without importing index.ts (which would be a circular import).
//
// It holds a function, never request data, so it is safe at module level.
let notifier: ServerNotifier | undefined;

export function setNotifier(n: ServerNotifier): void {
  notifier = n;
}

// Tells clients with an open subscriptions/listen stream that the list of
// resources changed. A no-op when nobody is listening, or before setNotifier.
export function resourcesChanged(): void {
  notifier?.resourcesChanged();
}
