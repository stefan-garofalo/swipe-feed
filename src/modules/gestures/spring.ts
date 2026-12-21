// A small spring integrator for gesture-driven motion: it keeps the finger's velocity through a release, so a fling
// carries on and a snap-back settles instead of stopping dead. Values are written per frame by the caller (usually
// straight to `style.transform`), never through React state.
export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface SpringConfig {
  readonly damping: number;
  readonly stiffness: number;
}

/** Snap back to rest: quick, with a hint of overshoot. */
export const SNAP: SpringConfig = { damping: 30, stiffness: 420 };
/** Carry a released card off screen. */
export const FLING: SpringConfig = { damping: 28, stiffness: 180 };

const REST_DISTANCE = 0.5;
const REST_SPEED = 0.02;
const MAX_STEP_MS = 32;

interface SpringRun {
  readonly config: SpringConfig;
  readonly from: Point;
  readonly onFrame: (point: Point) => void;
  readonly onRest?: () => void;
  readonly to: Point;
  /** Starting velocity in px/ms (the finger's speed at release). */
  readonly velocity: Point;
}

/** Animate from `from` to `to`; returns a function that stops the run where it is. */
export const runSpring = ({ config, from, onFrame, onRest, to, velocity }: SpringRun) => {
  let { x } = from;
  let { y } = from;
  let vx = velocity.x;
  let vy = velocity.y;
  let last = performance.now();
  let frame = 0;
  const step = (now: number) => {
    const dt = Math.min(MAX_STEP_MS, now - last) / 1000;
    last = now;
    // semi-implicit Euler, velocity in px/s inside the step
    const ax = -config.stiffness * (x - to.x) - config.damping * vx * 1000;
    const ay = -config.stiffness * (y - to.y) - config.damping * vy * 1000;
    vx += (ax * dt) / 1000;
    vy += (ay * dt) / 1000;
    x += vx * 1000 * dt;
    y += vy * 1000 * dt;
    const resting =
      Math.abs(x - to.x) < REST_DISTANCE &&
      Math.abs(y - to.y) < REST_DISTANCE &&
      Math.abs(vx) < REST_SPEED &&
      Math.abs(vy) < REST_SPEED;
    if (resting) {
      onFrame(to);
      onRest?.();
      return;
    }
    onFrame({ x, y });
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
  };
};

/** iOS-style resistance past a limit: the farther you pull, the less it moves. */
export const rubberBand = (offset: number, limit: number) => {
  const sign = Math.sign(offset);
  const distance = Math.abs(offset);
  return sign * limit * (1 - 1 / ((distance * 0.55) / limit + 1));
};

interface Sample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

const WINDOW_MS = 100;

/** The pointer's recent velocity (px/ms) over the last 100 ms of moves. */
export const velocityTracker = () => {
  let samples: Sample[] = [];
  return {
    add: (x: number, y: number, t: number) => {
      samples = [...samples.filter((sample) => t - sample.t <= WINDOW_MS), { t, x, y }];
    },
    reset: () => {
      samples = [];
    },
    velocity: (): Point => {
      const first = samples.at(0);
      const last = samples.at(-1);
      if (!first || !last || last.t === first.t) {
        return { x: 0, y: 0 };
      }
      const dt = last.t - first.t;
      return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
    },
  };
};
