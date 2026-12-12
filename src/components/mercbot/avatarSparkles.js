// Where a twinkling sparkle grows from (MercbotAvatar.vue, in the attention mood): the middle of its own box (SVG's
// fill-box, without its stroke), as the face's units. A path's box is measured along its curves and arcs, each taken
// as STEPS points.
const STEPS = 24;

function arcPoints([x0, y0], [rxIn, ryIn, rotation, large, sweep, x, y]) {
  const phi = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (x0 - x) / 2;
  const dy = (y0 - y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const grow = Math.sqrt(Math.max(1, (x1 * x1) / (rxIn * rxIn) + (y1 * y1) / (ryIn * ryIn)));
  const [rx, ry] = [Math.abs(rxIn) * grow, Math.abs(ryIn) * grow];
  const spare = (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1);
  const coef = (large !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, spare));
  const [cxp, cyp] = [(coef * rx * y1) / ry, (-coef * ry * x1) / rx];
  const [cx, cy] = [cos * cxp - sin * cyp + (x0 + x) / 2, sin * cxp + cos * cyp + (y0 + y) / 2];
  const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const start = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
  let turn = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  return Array.from({ length: STEPS }, (_, step) => {
    const theta = start + (turn * (step + 1)) / STEPS;
    return [cx + rx * Math.cos(theta) * cos - ry * Math.sin(theta) * sin, cy + rx * Math.cos(theta) * sin + ry * Math.sin(theta) * cos];
  });
}

function pathPoints(d) {
  const tokens = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/giu) || [];
  const points = [];
  let [at, command, x, y, startX, startY] = [0, "M", 0, 0, 0, 0];
  const bezier = (controls) => {
    for (let step = 1; step <= STEPS; step += 1) {
      const t = step / STEPS;
      const weights = controls.length === 3 ? [(1 - t) ** 2, 2 * (1 - t) * t, t * t] : [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
      points.push([0, 1].map((axis) => weights.reduce((sum, weight, index) => sum + weight * controls[index][axis], 0)));
    }
  };
  while (at < tokens.length) {
    if (/[a-z]/iu.test(tokens[at])) command = tokens[at++];
    const upper = command.toUpperCase();
    if (upper === "Z") {
      [x, y] = [startX, startY];
      if (at < tokens.length && !/[a-z]/iu.test(tokens[at])) break;
      continue;
    }
    const [ox, oy] = command === upper ? [0, 0] : [x, y];
    const take = (count) => tokens.slice(at, (at += count)).map(Number);
    const point = ([px, py]) => [px + ox, py + oy];
    if (upper === "M" || upper === "L") {
      [x, y] = point(take(2));
      points.push([x, y]);
      if (upper === "M") {
        [startX, startY] = [x, y];
        command = command === "M" ? "L" : "l";
      }
    } else if (upper === "H") {
      x = take(1)[0] + ox;
      points.push([x, y]);
    } else if (upper === "V") {
      y = take(1)[0] + oy;
      points.push([x, y]);
    } else if (upper === "Q" || upper === "C") {
      const values = take(upper === "Q" ? 4 : 6);
      const controls = [[x, y]];
      for (let index = 0; index < values.length; index += 2) controls.push(point(values.slice(index, index + 2)));
      bezier(controls);
      [x, y] = controls.at(-1);
    } else if (upper === "A") {
      const values = take(7);
      [values[5], values[6]] = point(values.slice(5, 7));
      points.push(...arcPoints([x, y], values));
      [x, y] = [values[5], values[6]];
    } else {
      break;
    }
  }
  return points;
}

/**
 * The middle of a face part's box: a circle's or an ellipse's centre, a rect's middle, or the middle of the box a path's
 * points span (M, L, H, V, Q, C, A and Z, absolute and relative).
 * @param {{ tag: string, attrs: Record<string, string | number> }} part
 * @returns {number[]} [x, y]
 */
export function partCentre({ tag, attrs }) {
  if (tag === "circle" || tag === "ellipse") return [Number(attrs.cx), Number(attrs.cy)];
  if (tag === "rect") return [Number(attrs.x) + Number(attrs.width) / 2, Number(attrs.y) + Number(attrs.height) / 2];
  const points = pathPoints(String(attrs.d || ""));
  const span = (axis) => [Math.min(...points.map((entry) => entry[axis])), Math.max(...points.map((entry) => entry[axis]))];
  return [0, 1].map((axis) => (span(axis)[0] + span(axis)[1]) / 2);
}
