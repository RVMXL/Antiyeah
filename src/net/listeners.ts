/**
 * Several modules register listeners on one transport (the session owns the
 * game flow, main.ts adds ad republishing and hello sending). A single-slot
 * callback silently dropped the previous registration — for the joiner that
 * meant the hello was never sent on peer join and no seat was ever assigned.
 * Keep every registration and fire all of them in order.
 */
export class ListenerSet<T extends (...args: never[]) => unknown> {
  private handlers: T[] = [];

  add(handler: T): void {
    if (!this.handlers.includes(handler)) this.handlers.push(handler);
  }

  fire(...args: Parameters<T>): void {
    for (const h of [...this.handlers]) h(...args);
  }
}
