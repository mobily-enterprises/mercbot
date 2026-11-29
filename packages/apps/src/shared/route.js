// The order to walk a place in (D-164), for scripts as route.order(stops): a shop's aisles, a warehouse's bays. Each
// stop is { key, area, areaOrder, distance }: areaOrder is its area's place in the walk from the entrance, and distance
// how far it is from the exit (the tills). Areas go in their order; within one, the farthest from the exit first, so
// the walk ends near it; a stop without a distance ends its area. Stops without an areaOrder have no place, and come
// last, in the order given. Pure: the stops given are left as they are.

const MAX_STOPS = 1000;
const placed = (stop) => typeof stop.areaOrder === "number" && Number.isFinite(stop.areaOrder);
const distanceOf = (stop) => (typeof stop.distance === "number" && Number.isFinite(stop.distance) ? stop.distance : null);

/** Farther first, then a stop without a distance; 0 when neither comes first. */
function byDistance(first, second) {
  const [a, b] = [distanceOf(first), distanceOf(second)];
  if (a === null || b === null) return (a === null) - (b === null);
  return b - a;
}

/**
 * The stops in walking order (see above), a new list of the same stops.
 * @param {Array<{ key?: unknown, area?: unknown, areaOrder?: number | null, distance?: number | null }>} stops
 */
export function orderStops(stops) {
  if (!Array.isArray(stops)) throw new Error("route.order takes a list of stops: [{ key, area, areaOrder, distance }].");
  if (stops.length > MAX_STOPS) throw new Error(`route.order takes at most ${MAX_STOPS} stops.`);
  if (!stops.every((stop) => stop && typeof stop === "object" && !Array.isArray(stop))) {
    throw new Error("route.order: each stop is an object, like { key, area, areaOrder, distance }.");
  }
  return stops
    .map((stop, index) => ({ stop, index }))
    .sort((first, second) => {
      const [a, b] = [first.stop, second.stop];
      if (placed(a) !== placed(b)) return placed(a) ? -1 : 1;
      if (!placed(a)) return first.index - second.index;
      return a.areaOrder - b.areaOrder || byDistance(a, b) || first.index - second.index;
    })
    .map(({ stop }) => stop);
}
