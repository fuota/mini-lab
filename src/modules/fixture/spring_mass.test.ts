import { describe, expect, it } from "vitest";
import { createNodeSandbox } from "../../sandbox/node";
import { validateModule } from "../../validate";
import { springFixture as m } from ".";
import type { Params } from "../../types";

const base = { m: 0.5, k: 200, A: 0.1, b: 0 };
const rt = createNodeSandbox(m, { timeoutMs: 5000 });
const sim = async (over: Record<string, number>) => {
  const p = { ...base, ...over };
  const d = await rt.solve(p);
  return { p, d, t: await rt.simulate!(p, d) };
};
/** Times (linear interpolation) at which x changes sign. */
function zeroCrossings(x: number[], dt: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < x.length; i++) {
    if (x[i - 1]! !== 0 && Math.sign(x[i - 1]!) !== Math.sign(x[i]!)) {
      out.push((i - 1 + x[i - 1]! / (x[i - 1]! - x[i]!)) * dt);
    }
  }
  return out;
}
const energy = (p: Params, x: number, v: number) => 0.5 * p.m! * v * v + 0.5 * p.k! * x * x;

describe("spring-mass: undamped", () => {
  for (const [mm, kk] of [[0.5, 200], [2, 200], [0.1, 500], [5, 10], [1, 100]] as const) {
    it(`T = 2π√(m/k) from zero crossings (m=${mm}, k=${kk})`, async () => {
      const { t } = await sim({ m: mm, k: kk });
      const z = zeroCrossings(t.signals.x!, t.dt);
      expect(z.length).toBeGreaterThanOrEqual(8); // 5 periods → 10 crossings
      const period = 2 * (z[1]! - z[0]!);
      expect(period).toBeCloseTo(2 * Math.PI * Math.sqrt(mm / kk), 3);
      // every half period equal
      for (let i = 1; i < z.length; i++) expect(z[i]! - z[i - 1]!).toBeCloseTo(period / 2, 3);
    });
  }

  it("mechanical energy is constant at every sample (relative 1e-9)", async () => {
    for (const over of [{} as Record<string, number>, { m: 3, k: 40, A: 0.25 }, { m: 0.1, k: 500, A: 0.3 }]) {
      const { p, t } = await sim(over);
      const e0 = 0.5 * p.k! * p.A! ** 2;
      t.signals.x!.forEach((x, i) => expect(Math.abs(energy(p, x, t.signals.v![i]!) - e0) / e0).toBeLessThan(1e-9));
    }
  });

  it("matches the problem's answers: ω=20 rad/s, T=0.3142 s, v_max=2 m/s, and the trajectory reaches it", async () => {
    const { d, t } = await sim({});
    expect(d.omega0).toBeCloseTo(20, 9);
    expect(d.period).toBeCloseTo(0.3141593, 6);
    expect(d.maxSpeed).toBeCloseTo(2, 9);
    expect(Math.max(...t.signals.v!.map(Math.abs))).toBeCloseTo(2, 3);
    expect(t.duration).toBeCloseTo(5 * (d.period as number), 9);
    expect(t.signals.x!.length).toBe(1001);
  });

  it("A = 0: at rest, with a reason", async () => {
    const { t } = await sim({ A: 0 });
    expect(t.moves).toBe(false);
    expect(t.reason).toBeTruthy();
  });
});

describe("spring-mass: damped", () => {
  it("v is the derivative of x in every regime (central difference)", async () => {
    // m=.5,k=200 → b_crit = 20. under: 2, 8; critical: 20; over: 30, 40.
    for (const b of [0, 2, 8, 20, 30, 40]) {
      const { t } = await sim({ b });
      const x = t.signals.x!, v = t.signals.v!;
      let worst = 0;
      for (let i = 1; i < x.length - 1; i++) worst = Math.max(worst, Math.abs((x[i + 1]! - x[i - 1]!) / (2 * t.dt) - v[i]!));
      expect(worst, `b=${b}`).toBeLessThan(2e-3 * 2); // O(dt²) truncation of the difference, v_max=2
    }
  });

  it("underdamped: crossings are π/ω_d apart and the envelope decays", async () => {
    const b = 8, p = { ...base, b };
    const { t } = await sim({ b });
    const gamma = b / (2 * p.m), wd = Math.sqrt(p.k / p.m - gamma * gamma);
    const z = zeroCrossings(t.signals.x!, t.dt);
    for (let i = 1; i < z.length; i++) expect(z[i]! - z[i - 1]!).toBeCloseTo(Math.PI / wd, 3);
    const peak = (a: number, c: number) => Math.max(...t.signals.x!.slice(a, c).map(Math.abs));
    expect(peak(0, 200)).toBeGreaterThan(peak(400, 600));
  });

  it("energy never increases, and strictly falls, for every b > 0", async () => {
    for (const b of [0.5, 2, 8, 20, 30, 40]) {
      const { p, t } = await sim({ b });
      let prev = Infinity;
      t.signals.x!.forEach((x, i) => {
        const e = energy(p, x, t.signals.v![i]!);
        expect(e, `b=${b} i=${i}`).toBeLessThanOrEqual(prev + 1e-12);
        prev = e;
      });
      expect(prev).toBeLessThan(0.5 * p.k! * p.A! ** 2);
    }
  });

  it("critical and overdamped: x never crosses zero (released from rest)", async () => {
    for (const b of [20, 30, 40]) {
      const { t } = await sim({ b });
      expect(zeroCrossings(t.signals.x!, t.dt), `b=${b}`).toEqual([]);
    }
  });

  it("regime labels and ζ at the boundaries", async () => {
    expect((await sim({ b: 0 })).d.regime).toBe("undamped");
    expect((await sim({ b: 8 })).d.regime).toBe("underdamped");
    expect((await sim({ b: 20 })).d.regime).toBe("critical");
    expect((await sim({ b: 40 })).d.regime).toBe("overdamped");
  });
});

describe("spring-mass: drawing", () => {
  const scene = async (over: Record<string, number> = {}, state?: { x: number; v: number }) => {
    const p = { ...base, ...over };
    return rt.render(p, await rt.solve(p), "scene", state);
  };
  const byId = (cmds: Awaited<ReturnType<typeof scene>>, id: string) => cmds.find((c) => "id" in c && c.id === id);

  it("the spring runs from the wall to the block's left face and the block rests on the floor", async () => {
    for (const A of [0, 0.1, 0.3]) {
      const cmds = await scene({ A });
      const coil = byId(cmds, "spring/coil") as { points: { x: number; y: number }[] };
      const block = byId(cmds, "block") as { center: { x: number; y: number }; w: number; h: number };
      expect(coil.points[0]).toEqual({ x: 10, y: 46 });
      expect(coil.points.at(-1)!.x).toBeCloseTo(block.center.x - block.w / 2, 9);
      const floor = byId(cmds, "floor") as { points: { y: number }[] };
      expect(block.center.y - block.h / 2).toBeCloseTo(floor.points[0]!.y, 9);
    }
  });

  it("the spring never dips below the floor or pokes above the block, at any displacement", async () => {
    // Regression: the first-attempt zigzag width (7) put the troughs at y=39, under the floor at y=40.
    for (const x of [-0.3, -0.1, 0, 0.1, 0.3]) {
      const cmds = await scene({ A: 0.3 }, { x, v: 0 });
      const floorY = (byId(cmds, "floor") as { points: { y: number }[] }).points[0]!.y;
      const block = byId(cmds, "block") as { center: { y: number }; h: number };
      const coil = byId(cmds, "spring/coil") as { points: { y: number }[] };
      for (const pt of coil.points) {
        expect(pt.y, `x=${x}`).toBeGreaterThanOrEqual(floorY);
        expect(pt.y, `x=${x}`).toBeLessThanOrEqual(block.center.y + block.h / 2);
      }
    }
  });

  it("play mode: the block follows state.x, scaled, and the spring follows the block", async () => {
    const at = async (x: number) => (byId(await scene({}, { x, v: 0 }), "block") as { center: { x: number } }).center.x;
    expect((await at(0.1)) - (await at(0))).toBeCloseTo(0.1 * 80, 9);
    expect((await at(-0.1)) - (await at(0))).toBeCloseTo(-0.1 * 80, 9);
    const cmds = await scene({}, { x: -0.3, v: 0 });
    const coil = byId(cmds, "spring/coil") as { points: { x: number }[] };
    const block = byId(cmds, "block") as { center: { x: number }; w: number };
    expect(coil.points.at(-1)!.x).toBeCloseTo(block.center.x - block.w / 2, 9);
  });

  it("force arrows point the right way: spring toward the wall (left), gravity down, normal up", async () => {
    const p = base;
    const cmds = await rt.render(p, await rt.solve(p), "fbd");
    const dir = (id: string) => {
      const a = byId(cmds, id) as { from: { x: number; y: number }; to: { x: number; y: number } };
      return { dx: Math.sign(a.to.x - a.from.x), dy: Math.sign(a.to.y - a.from.y) };
    };
    expect(dir("force-spring")).toEqual({ dx: -1, dy: 0 });
    expect(dir("force-gravity")).toEqual({ dx: 0, dy: -1 });
    expect(dir("force-normal")).toEqual({ dx: 0, dy: 1 });
  });
});

describe("spring-mass: through the validator", () => {
  it("passes Tiers 1+2 and Tier 2 ran", async () => {
    const r = await validateModule(m, createNodeSandbox(m));
    expect(r.failures.map((f) => `${f.id}: ${f.problems.join("; ")}`)).toEqual([]);
    expect(r.checksDeclared).toBe(true);
  });
});
