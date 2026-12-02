// Cache versions only, never another copy of resident records or credentials.
const paths = ['/people', '/households', '/village-groups', '/special-categories', '/household-link-groups', '/system-settings'];
const versionOf = rows => rows.map(row => row?.revision);
const valid = vector => vector.every(value => value !== undefined && value !== null);
export function createResidentCollectionLoader(request, { checkRevisions } = {}) {
  let previous = null, generation = 0;
  return {
    clear() { previous = null; generation++; },
    async read({ identity, allowUnchanged = false } = {}) {
      const epoch = generation;
      const cached = previous;
      if (allowUnchanged && cached?.identity === identity) {
        let revisions;
        if (checkRevisions) {
          try {
            const current = await checkRevisions();
            revisions = paths.map(path => current?.revisions?.[path]);
          } catch (error) {
            if (!['NOT_FOUND', 'NOT_IMPLEMENTED'].includes(error.code)) throw error;
          }
        }
        revisions ??= versionOf(await Promise.all(paths.map(path => request(`${path}?limit=1`))));
        if (epoch === generation && valid(revisions) && revisions.every((value, index) => value === cached.revisions[index])) return { unchanged: true };
      }
      const collections = await Promise.all(paths.map(path => request(`${path}?limit=100000`)));
      const revisions = versionOf(collections);
      if (epoch === generation) previous = valid(revisions) ? { identity, revisions } : null;
      return { collections };
    },
  };
}
