import api, {
  UNAUTHORIZED_EVENT,
  getLifelinesToken,
  setLifelinesToken,
  clearLifelinesToken,
  clearLifelinesStorage,
  requestLifelineBuild,
  getBuildRequestStatus,
  getAdminBuildRequests,
  markBuildReadyAndNotify,
  triggerClosingSnapshotAdmin
} from './lifelinesApiClient';

export function createLifelinesApi(apiBase, { onUnauthorized } = {}) {
  let unsubscribe = () => {};
  if (onUnauthorized && typeof window !== 'undefined') {
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    unsubscribe = () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }

  return {
    get: (path, opts = {}) => api.get(path, opts).then((r) => r.data),
    post: (path, body, opts = {}) => api.post(path, body, opts).then((r) => r.data),
    requestBuild: (payload, opts = {}) => requestLifelineBuild(payload, opts),
    getBuildStatus: (buyerId, opts = {}) => getBuildRequestStatus(buyerId, opts),
    getAdminBuildRequests: (status = '', opts = {}) => getAdminBuildRequests(status, opts),
    markBuildReady: (idOrBuyerId, payload = {}, opts = {}) =>
      markBuildReadyAndNotify(idOrBuyerId, payload, opts),
    triggerClosingSnapshot: (monthKey = '', opts = {}) =>
      triggerClosingSnapshotAdmin(monthKey, opts),
    clearStorage: () => clearLifelinesStorage?.(),
    unsubscribe
  };
}

export {
  UNAUTHORIZED_EVENT,
  getLifelinesToken,
  setLifelinesToken,
  clearLifelinesToken,
  clearLifelinesStorage,
  requestLifelineBuild,
  getBuildRequestStatus,
  getAdminBuildRequests,
  markBuildReadyAndNotify,
  triggerClosingSnapshotAdmin
};

export default createLifelinesApi;