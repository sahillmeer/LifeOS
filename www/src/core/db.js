/**
 * LifeOS IndexedDB Persistence Layer
 *
 * Lightweight promise-based wrapper over browser IndexedDB with
 * versioned migrations and clean transaction helpers.
 */

import { DB_NAME, DB_VERSION, STORE_NAMES, applyMigrations } from './migrations.js';

/**
 * Wraps an IDBRequest in a Promise.
 * @template T
 * @param {IDBRequest<T>} request
 * @returns {Promise<T>}
 */
function promisifyRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/**
 * Waits for an IDBTransaction to complete or abort.
 * @param {IDBTransaction} tx
 * @returns {Promise<void>}
 */
function awaitTransaction(tx) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      tx.oncomplete = null;
      tx.onerror = null;
      tx.onabort = null;
    };

    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    tx.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
    };

    tx.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    };
  });
}

/**
 * Creates a LifeOS database client bound to an `IDBFactory`.
 *
 * @param {Object} [options]
 * @param {IDBFactory} [options.idb] - Optional IndexedDB factory (useful for tests)
 * @param {string} [options.name]
 * @param {number} [options.version]
 */
export function createDatabaseClient(options = {}) {
  const idb = options.idb ?? globalThis.indexedDB;
  const name = options.name ?? DB_NAME;
  const version = options.version ?? DB_VERSION;

  /** @type {Promise<IDBDatabase> | null} */
  let dbPromise = null;

  /**
   * Opens (or returns cached) IndexedDB connection.
   * @returns {Promise<IDBDatabase>}
   */
  function open() {
    if (dbPromise) return dbPromise;

    if (!idb) {
      return Promise.reject(new Error('IndexedDB is not available in this environment.'));
    }

    dbPromise = new Promise((resolve, reject) => {
      const request = idb.open(name, version);

      request.onupgradeneeded = (event) => {
        const db = request.result;
        const tx = request.transaction;
        const oldVersion = event.oldVersion || 0;
        const newVersion = event.newVersion || version;
        applyMigrations(db, tx, oldVersion, newVersion);
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error(`Failed to open IndexedDB "${name}".`));
      };
    });

    return dbPromise;
  }

  /**
   * Executes a transaction on one or more object stores.
   * @template T
   * @param {string | string[]} storeNames
   * @param {'readonly' | 'readwrite'} mode
   * @param {(tx: IDBTransaction) => Promise<T> | T} work
   * @returns {Promise<T>}
   */
  async function withTransaction(storeNames, mode, work) {
    const db = await open();
    const tx = db.transaction(storeNames, mode);
    // Attach transaction listeners synchronously before invoking `work` so
    // microtask yields inside `await work(tx)` can never miss `oncomplete`/`onabort`.
    const txDone = awaitTransaction(tx);

    try {
      const result = await work(tx);
      await txDone;
      return result;
    } catch (error) {
      try {
        if (typeof tx.abort === 'function') {
          tx.abort();
        }
      } catch {
        // Ignore if transaction has already finished
      }
      await txDone.catch(() => {});
      throw error;
    }
  }

  /**
   * Retrieves all records from a store.
   * @template T
   * @param {string} storeName
   * @returns {Promise<T[]>}
   */
  async function getAll(storeName) {
    const db = await open();
    const tx = db.transaction(storeName, 'readonly');
    return promisifyRequest(tx.objectStore(storeName).getAll());
  }

  /**
   * Retrieves a single record by primary key.
   * @template T
   * @param {string} storeName
   * @param {IDBValidKey} key
   * @returns {Promise<T | undefined>}
   */
  async function getById(storeName, key) {
    const db = await open();
    const tx = db.transaction(storeName, 'readonly');
    return promisifyRequest(tx.objectStore(storeName).get(key));
  }

  /**
   * Inserts or updates a single record.
   * @template T
   * @param {string} storeName
   * @param {T} record
   * @returns {Promise<T>}
   */
  async function put(storeName, record) {
    await withTransaction(storeName, 'readwrite', (tx) => {
      tx.objectStore(storeName).put(record);
    });
    return record;
  }

  /**
   * Inserts or updates multiple records within one transaction.
   * @template T
   * @param {string} storeName
   * @param {T[]} records
   * @returns {Promise<number>}
   */
  async function putMany(storeName, records) {
    if (!Array.isArray(records) || records.length === 0) return 0;
    await withTransaction(storeName, 'readwrite', (tx) => {
      const store = tx.objectStore(storeName);
      for (const record of records) {
        store.put(record);
      }
    });
    return records.length;
  }

  /**
   * Deletes a record by primary key.
   * @param {string} storeName
   * @param {IDBValidKey} key
   * @returns {Promise<void>}
   */
  async function deleteById(storeName, key) {
    await withTransaction(storeName, 'readwrite', (tx) => {
      tx.objectStore(storeName).delete(key);
    });
  }

  /**
   * Clears all records in a single object store.
   * @param {string} storeName
   * @returns {Promise<void>}
   */
  async function clearStore(storeName) {
    await withTransaction(storeName, 'readwrite', (tx) => {
      tx.objectStore(storeName).clear();
    });
  }

  /**
   * Queries records matching an index key or range.
   * @template T
   * @param {string} storeName
   * @param {string} indexName
   * @param {IDBValidKey | IDBKeyRange} query
   * @returns {Promise<T[]>}
   */
  async function queryByIndex(storeName, indexName, query) {
    const db = await open();
    const tx = db.transaction(storeName, 'readonly');
    const index = tx.objectStore(storeName).index(indexName);
    return promisifyRequest(index.getAll(query));
  }

  /**
   * Returns record counts for all canonical stores.
   * @returns {Promise<Record<string, number>>}
   */
  async function getStats() {
    const db = await open();
    const activeStores = STORE_NAMES.filter((s) => db.objectStoreNames.contains(s));
    if (activeStores.length === 0) return {};

    const tx = db.transaction(activeStores, 'readonly');
    /** @type {Record<string, number>} */
    const counts = {};

    await Promise.all(
      activeStores.map(async (storeName) => {
        counts[storeName] = await promisifyRequest(tx.objectStore(storeName).count());
      })
    );

    return counts;
  }

  return {
    name,
    version,
    open,
    withTransaction,
    getAll,
    getById,
    put,
    putMany,
    deleteById,
    clearStore,
    queryByIndex,
    getStats,
  };
}

export const db = createDatabaseClient();
