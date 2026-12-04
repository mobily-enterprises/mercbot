// A feature started by a test (startTestFeatures) keeping the handles the resource runtime gives it, so the test can
// check what its paths reach (expectScoped, expectFlatQueries) through the same handles the feature uses.

/**
 * `feature` as defined, keeping the handles the resource runtime gives it for the tables it owns in `kept.handles`.
 * @param {object} feature
 * @param {{ handles?: Record<string, import("@jskit-ai/resource-runtime/server/types").ResourceHandle> }} kept
 */
export function keepingHandles(feature, kept) {
  return Object.freeze({
    ...feature,
    setup(dependencies, context) {
      const runtime = dependencies.resourceRuntime;
      const resourceRuntime = new Proxy({}, {
        get: (_target, name) => (name === "own" ? async (featureId, owns, options) => (kept.handles = await runtime.own(featureId, owns, options)) : runtime[name])
      });
      // Copied by property descriptors, so a late requirement stays the runtime's getter, read at call time.
      const copied = Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(dependencies), resourceRuntime: { value: resourceRuntime, enumerable: true } });
      return feature.setup(copied, context);
    }
  });
}
