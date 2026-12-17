/**
 * Minimal in-memory IndexedDB mock for Node unit tests.
 * Models IndexedDB request/transaction lifecycle, unique index checks,
 * explicit aborts, and error propagation.
 */

function getKeyValue(record, keyPath) {
  if (Array.isArray(keyPath)) {
    return JSON.stringify(keyPath.map((k) => record?.[k]));
  }
  return record?.[keyPath];
}

export function createFakeIndexedDB() {
  const databases = new Map();

  return {
    open(name, version = 1) {
      const req = {
        result: null,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
        transaction: null,
      };

      queueMicrotask(() => {
        let state = databases.get(name);
        const oldVersion = state ? state.version : 0;

        if (!state) {
          state = { version: 0, stores: new Map() };
          databases.set(name, state);
        }

        const db = {
          name,
          version,
          onversionchange: null,
          close() {},
          objectStoreNames: {
            contains: (storeName) => state.stores.has(storeName),
          },
          createObjectStore(storeName, opts = {}) {
            const storeMeta = {
              name: storeName,
              keyPath: opts.keyPath ?? 'id',
              records: new Map(),
              indexes: new Map(),
            };
            state.stores.set(storeName, storeMeta);
            return {
              indexNames: {
                contains: (indexName) => storeMeta.indexes.has(indexName),
              },
              createIndex(indexName, keyPath, indexOpts = {}) {
                storeMeta.indexes.set(indexName, {
                  name: indexName,
                  keyPath,
                  unique: Boolean(indexOpts.unique),
                });
              },
            };
          },
          transaction(storeNames) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            if (names.length === 0) {
              throw new Error('Transaction must specify at least one object store.');
            }

            let pendingRequests = 0;
            let finished = false;
            let aborted = false;
            let commitCheckScheduled = false;

            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                if (finished || aborted) return;
                aborted = true;
                finished = true;
                tx.error = tx.error ?? new Error('Transaction aborted');
                queueMicrotask(() => {
                  tx.onabort?.({ target: tx });
                });
              },
              objectStore(storeName) {
                if (!names.includes(storeName)) {
                  throw new Error(`Store "${storeName}" not in transaction scope.`);
                }
                const storeMeta = state.stores.get(storeName);
                if (!storeMeta) {
                  throw new Error(`Store "${storeName}" does not exist.`);
                }

                const scheduleCommitCheck = () => {
                  if (finished || aborted || commitCheckScheduled) return;
                  commitCheckScheduled = true;
                  queueMicrotask(() => {
                    commitCheckScheduled = false;
                    if (finished || aborted || pendingRequests > 0) return;
                    finished = true;
                    tx.oncomplete?.({ target: tx });
                  });
                };

                const runRequest = (work) => {
                  if (finished || aborted) {
                    throw new Error('Transaction is no longer active.');
                  }

                  pendingRequests += 1;
                  const request = {
                    result: undefined,
                    error: null,
                    onsuccess: null,
                    onerror: null,
                  };

                  queueMicrotask(() => {
                    pendingRequests -= 1;

                    if (aborted) {
                      request.error = tx.error ?? new Error('Transaction aborted');
                      request.onerror?.({ target: request });
                      return;
                    }

                    try {
                      request.result = work();
                      request.onsuccess?.({ target: request });
                      scheduleCommitCheck();
                    } catch (err) {
                      const failure = err instanceof Error ? err : new Error(String(err));
                      request.error = failure;
                      tx.error = failure;
                      aborted = true;
                      finished = true;
                      request.onerror?.({ target: request });
                      if (typeof tx.onerror === 'function') {
                        tx.onerror({ target: tx });
                      } else if (typeof tx.onabort === 'function') {
                        tx.onabort({ target: tx });
                      }
                    }
                  });

                  return request;
                };

                return {
                  put(record) {
                    return runRequest(() => {
                      const key = getKeyValue(record, storeMeta.keyPath);
                      if (key === undefined || key === null) {
                        throw new Error(`Record is missing keyPath "${String(storeMeta.keyPath)}".`);
                      }

                      for (const idxMeta of storeMeta.indexes.values()) {
                        if (!idxMeta.unique) continue;
                        const nextVal = getKeyValue(record, idxMeta.keyPath);
                        for (const [existingKey, existingRec] of storeMeta.records.entries()) {
                          if (existingKey === key) continue;
                          if (getKeyValue(existingRec, idxMeta.keyPath) === nextVal) {
                            throw new Error(`Unique index "${idxMeta.name}" constraint violated.`);
                          }
                        }
                      }

                      storeMeta.records.set(key, structuredClone(record));
                      return key;
                    });
                  },
                  get(key) {
                    return runRequest(() => {
                      const val = storeMeta.records.get(key);
                      return val === undefined ? undefined : structuredClone(val);
                    });
                  },
                  getAll() {
                    return runRequest(() =>
                      Array.from(storeMeta.records.values()).map((v) => structuredClone(v))
                    );
                  },
                  delete(key) {
                    return runRequest(() => {
                      storeMeta.records.delete(key);
                      return undefined;
                    });
                  },
                  clear() {
                    return runRequest(() => {
                      storeMeta.records.clear();
                      return undefined;
                    });
                  },
                  count() {
                    return runRequest(() => storeMeta.records.size);
                  },
                  index(indexName) {
                    const idxMeta = storeMeta.indexes.get(indexName);
                    if (!idxMeta) {
                      throw new Error(`Index "${indexName}" not found on "${storeName}".`);
                    }
                    return {
                      getAll(query) {
                        return runRequest(() => {
                          const targetKey = Array.isArray(idxMeta.keyPath)
                            ? JSON.stringify(query)
                            : query;
                          const matches = [];
                          for (const rec of storeMeta.records.values()) {
                            const val = Array.isArray(idxMeta.keyPath)
                              ? JSON.stringify(idxMeta.keyPath.map((k) => rec[k]))
                              : rec[idxMeta.keyPath];
                            if (val === targetKey) {
                              matches.push(structuredClone(rec));
                            }
                          }
                          return matches;
                        });
                      },
                    };
                  },
                };
              },
            };

            // Schedule initial commit check for transactions that issue zero requests
            queueMicrotask(() => {
              if (!finished && !aborted && pendingRequests === 0) {
                finished = true;
                tx.oncomplete?.({ target: tx });
              }
            });

            return tx;
          },
        };

        req.result = db;
        if (oldVersion < version) {
          state.version = version;
          req.transaction = {
            objectStore(storeName) {
              const storeMeta = state.stores.get(storeName);
              if (!storeMeta) {
                throw new Error(`Store "${storeName}" does not exist during upgrade.`);
              }
              return {
                indexNames: {
                  contains: (indexName) => storeMeta.indexes.has(indexName),
                },
                createIndex(indexName, keyPath, indexOpts = {}) {
                  storeMeta.indexes.set(indexName, {
                    name: indexName,
                    keyPath,
                    unique: Boolean(indexOpts.unique),
                  });
                },
              };
            },
          };
          req.onupgradeneeded?.({ oldVersion, newVersion: version, target: req });
        }
        req.onsuccess?.({ target: req });
      });

      return req;
    },
  };
}
