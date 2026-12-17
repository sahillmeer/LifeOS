/**
 * LifeOS Lightweight Event Bus
 *
 * Enables decoupled communication between modules, core services, and UI shell.
 */

/**
 * Creates an isolated pub-sub event bus instance.
 */
export function createEventBus() {
  /** @type {Map<string, Set<(payload: unknown) => void>>} */
  const listeners = new Map();

  /**
   * Subscribes to an event and returns an unsubscribe callback.
   * @param {string} event
   * @param {(payload: any) => void} handler
   * @returns {() => void}
   */
  function on(event, handler) {
    if (!listeners.has(event)) {
      listeners.set(event, new Set());
    }
    const set = listeners.get(event);
    set.add(handler);

    return () => {
      set.delete(handler);
      if (set.size === 0) {
        listeners.delete(event);
      }
    };
  }

  /**
   * Subscribes to an event for a single emission.
   * @param {string} event
   * @param {(payload: any) => void} handler
   * @returns {() => void}
   */
  function once(event, handler) {
    const unsubscribe = on(event, (payload) => {
      unsubscribe();
      handler(payload);
    });
    return unsubscribe;
  }

  /**
   * Emits an event synchronously to all registered listeners.
   * @param {string} event
   * @param {unknown} [payload]
   */
  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      handler(payload);
    }
  }

  return { on, once, emit };
}

export const eventBus = createEventBus();
