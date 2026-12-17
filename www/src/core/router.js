/**
 * LifeOS Hash Router
 *
 * Manages route navigation, active navigation state, and a hardware back-button
 * stack so open bottom sheets or dialogs intercept back navigation cleanly.
 */

/**
 * Normalizes a hash or route string to `/segment` form.
 * @param {string} raw
 * @param {string} fallback
 * @returns {string}
 */
export function normalizeRoute(raw, fallback = '/dashboard') {
  if (!raw) return fallback;
  const stripped = raw.replace(/^#/, '').trim();
  if (!stripped || stripped === '/') return fallback;
  return stripped.startsWith('/') ? stripped : `/${stripped}`;
}

/**
 * Creates the application router.
 *
 * @param {Object} options
 * @param {string} [options.defaultRoute='/dashboard']
 * @param {(route: string) => Promise<void> | void} options.onRouteChange
 */
export function createRouter({ defaultRoute = '/dashboard', onRouteChange }) {
  /** @type {Array<() => boolean>} */
  const backInterceptors = [];
  let currentRoute = defaultRoute;

  /**
   * Registers an interceptor (e.g. an open bottom sheet).
   * Returning `true` from the handler consumes the back action.
   * @param {() => boolean} handler
   * @returns {() => void}
   */
  function pushBackInterceptor(handler) {
    backInterceptors.push(handler);
    return () => {
      const idx = backInterceptors.lastIndexOf(handler);
      if (idx !== -1) backInterceptors.splice(idx, 1);
    };
  }

  /**
   * Navigates to a route by updating `location.hash`.
   * @param {string} route
   */
  function navigate(route) {
    const normalized = normalizeRoute(route, defaultRoute);
    const targetHash = `#${normalized}`;
    if (globalThis.location.hash === targetHash) {
      return;
    }
    globalThis.location.hash = targetHash;
  }

  /**
   * Handles Android hardware back button or explicit back requests.
   * @returns {boolean} True if handled internally, false if app may exit/minimize.
   */
  function handleBack() {
    if (backInterceptors.length > 0) {
      const top = backInterceptors[backInterceptors.length - 1];
      if (top()) return true;
    }

    if (currentRoute !== defaultRoute) {
      navigate(defaultRoute);
      return true;
    }

    return false;
  }

  async function syncFromHash() {
    const nextRoute = normalizeRoute(globalThis.location.hash, defaultRoute);
    currentRoute = nextRoute;
    await onRouteChange(nextRoute);
  }

  function start() {
    globalThis.addEventListener('hashchange', syncFromHash);
    if (!globalThis.location.hash) {
      globalThis.location.replace(`#${defaultRoute}`);
    }
    return syncFromHash();
  }

  function getCurrentRoute() {
    return currentRoute;
  }

  return {
    start,
    navigate,
    handleBack,
    pushBackInterceptor,
    getCurrentRoute,
  };
}
