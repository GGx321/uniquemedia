export interface Point {
  x: number;
  y: number;
}

/** The 3x3 projective map of a quad onto a rectangle, row-major, h22 = 1. */
export type Homography = readonly [number, number, number, number, number, number, number, number];

/**
 * The map that takes the four `from` points onto the four `to` points, found
 * by solving the eight linear equations of the standard four-point system
 * (Gaussian elimination with partial pivoting). Null when the points are
 * degenerate (three on a line), which a real tilt never produces.
 */
export function homographyOf(from: readonly Point[], to: readonly Point[]): Homography | null {
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: X, y: Y } = to[i];
    m.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
    m.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
  }
  for (let col = 0; col < 8; col++) {
    let best = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(m[r][col]) > Math.abs(m[best][col])) best = r;
    if (Math.abs(m[best][col]) < 1e-12) return null;
    [m[col], m[best]] = [m[best], m[col]];
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const k = m[r][col] / m[col][col];
      for (let c = col; c < 9; c++) m[r][c] -= k * m[col][c];
    }
  }
  const h = m.map((row, i) => row[8] / row[i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]];
}

/** Where a point lands under the map. */
export function apply(h: Homography, p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + 1;
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

/** CSS `matrix3d()` (column-major) of the same map, for an element whose
 *  transform-origin is its top-left corner and whose units are the points'. */
export function matrix3d(h: Homography): string {
  const n = (v: number) => String(Number(v.toFixed(9)));
  return `matrix3d(${[h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, 1].map(n).join(",")})`;
}

/**
 * Evaluates the corner expressions ffmpeg's `perspective` takes (`0`, `W`,
 * `H*0.04`, `W-W*0.04`) with W and H given. A tiny recursive-descent parser
 * over + - * / and parentheses: the preview reads the very string the render
 * is given, so the two cannot drift apart.
 */
export function evalCorner(expr: string, W: number, H: number): number {
  const tokens = expr.match(/\d+\.?\d*(?:e[+-]?\d+)?|[WH]|[-+*/()]/g) ?? [];
  if (tokens.join("") !== expr.replace(/\s+/g, "")) throw new Error(`Unreadable corner: ${expr}`);
  let pos = 0;
  const sum = (): number => {
    let v = product();
    while (tokens[pos] === "+" || tokens[pos] === "-") v = tokens[pos++] === "+" ? v + product() : v - product();
    return v;
  };
  const product = (): number => {
    let v = atom();
    while (tokens[pos] === "*" || tokens[pos] === "/") v = tokens[pos++] === "*" ? v * atom() : v / atom();
    return v;
  };
  const atom = (): number => {
    const tok = tokens[pos++];
    if (tok === "(") {
      const v = sum();
      pos++;
      return v;
    }
    if (tok === "-") return -atom();
    if (tok === "W") return W;
    if (tok === "H") return H;
    const v = Number(tok);
    if (!Number.isFinite(v)) throw new Error(`Unreadable corner: ${expr}`);
    return v;
  };
  return sum();
}
