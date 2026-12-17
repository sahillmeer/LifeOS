/**
 * LifeOS Feature Module Registry
 *
 * Modules register their route, navigation placement, icon, and metadata here
 * so the shell remains decoupled from specific productivity features.
 */

/**
 * @typedef {Object} ModuleDescriptor
 * @property {string} id - Unique module identifier (e.g. 'dashboard')
 * @property {string} route - Route path without '#' (e.g. '/dashboard')
 * @property {string} title - Full page title shown in top bar
 * @property {string} navLabel - Short label for bottom navigation
 * @property {string} icon - Icon key defined in shared/ui/icon.js
 * @property {'primary' | 'more'} navPlacement - Primary bottom tab or More hub
 * @property {'shell' | 'planned' | 'ready'} status - Lifecycle readiness indicator
 * @property {string} description - Concise module summary
 * @property {() => Promise<{ mount: Function, unmount?: Function }>} loader - Lazy view loader
 */

export function createModuleRegistry() {
  /** @type {ModuleDescriptor[]} */
  const modules = [];

  /**
   * Registers a module descriptor.
   * @param {ModuleDescriptor} descriptor
   */
  function register(descriptor) {
    if (modules.some((m) => m.id === descriptor.id || m.route === descriptor.route)) {
      throw new Error(`Duplicate module registration for "${descriptor.id}".`);
    }
    modules.push(descriptor);
  }

  /** @returns {ModuleDescriptor[]} */
  function getAll() {
    return [...modules];
  }

  /** @returns {ModuleDescriptor[]} */
  function getPrimaryNav() {
    return modules.filter((m) => m.navPlacement === 'primary');
  }

  /** @returns {ModuleDescriptor[]} */
  function getMoreModules() {
    return modules.filter((m) => m.navPlacement === 'more');
  }

  /**
   * Finds a module matching a route path.
   * @param {string} route
   * @returns {ModuleDescriptor | undefined}
   */
  function getByRoute(route) {
    return modules.find((m) => m.route === route);
  }

  return {
    register,
    getAll,
    getPrimaryNav,
    getMoreModules,
    getByRoute,
  };
}

export const moduleRegistry = createModuleRegistry();
