"use strict";

const cabinet = Object.freeze({ width: 420, height: 540, left: 16, right: 404, floor: 522, line: 115 });
const itemRadii = Object.freeze([16, 20, 24, 28, 32, 36, 41, 46, 51, 57, 64, 72, 82]);
const lastTier = itemRadii.length - 1;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

class MergeWorld {
  constructor(onMerge) {
    this.onMerge = onMerge;
    this.bodies = [];
    this.nextId = 0;
  }

  add(tier, x, y, vx = 0, vy = 0) {
    const radius = itemRadii[tier];
    const body = {
      id: this.nextId++, tier, radius,
      x: clamp(x, cabinet.left + radius, cabinet.right - radius),
      y: Math.min(y, cabinet.floor - radius),
      vx, vy, angle: 0, age: 0, touched: false,
    };
    this.bodies.push(body);
    return body;
  }

  remove(body) {
    const index = this.bodies.indexOf(body);
    if (index >= 0) this.bodies.splice(index, 1);
  }

  step(dt) {
    for (const body of this.bodies) {
      body.age += dt;
      body.vx *= Math.pow(.64, dt);
      body.vy = Math.min(840, body.vy + 1040 * dt);
      body.x += body.vx * dt;
      body.y += body.vy * dt;
      body.angle = clamp((body.angle + body.vx * dt / (body.radius * 4)) * Math.pow(.36, dt), -.35, .35);
      this.constrain(body);
    }

    const merged = [];
    for (let pass = 0; pass < 5; pass += 1) {
      const bodies = this.bodies;
      let rebuilt = false;
      for (let index = 0; index < bodies.length; index += 1) {
        const a = bodies[index];
        for (let other = index + 1; other < bodies.length; other += 1) {
          const b = bodies[other];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const reach = a.radius + b.radius;
          const distanceSquared = dx * dx + dy * dy;
          if (distanceSquared >= reach * reach) continue;
          a.touched = true;
          b.touched = true;

          if (a.tier === b.tier && a.tier < lastTier && a.age > .10 && b.age > .10) {
            const x = (a.x + b.x) / 2;
            const y = (a.y + b.y) / 2;
            this.remove(b);
            this.remove(a);
            const result = this.add(a.tier + 1, x, y, (a.vx + b.vx) * .27, Math.min(-32, (a.vy + b.vy) * .34 - 62));
            result.touched = true;
            merged.push(result);
            rebuilt = true;
            break;
          }
          this.separate(a, b, dx, dy, reach, distanceSquared);
        }
        if (rebuilt) break;
      }
      for (const body of this.bodies) this.constrain(body);
    }
    for (const body of merged) this.onMerge(body);
  }

  constrain(body) {
    const minX = cabinet.left + body.radius;
    const maxX = cabinet.right - body.radius;
    if (body.x < minX || body.x > maxX) {
      body.x = clamp(body.x, minX, maxX);
      body.vx *= -.19;
    }
    if (body.y + body.radius >= cabinet.floor) {
      body.y = cabinet.floor - body.radius;
      if (body.vy > 0) body.vy = body.vy > 76 ? -.17 * body.vy : 0;
      body.vx *= .86;
      body.touched = true;
    }
  }

  separate(a, b, dx, dy, reach, distanceSquared) {
    const length = Math.sqrt(distanceSquared);
    const nx = length > .001 ? dx / length : 1;
    const ny = length > .001 ? dy / length : 0;
    const inverseA = 1 / (a.radius * a.radius);
    const inverseB = 1 / (b.radius * b.radius);
    const shareA = inverseA / (inverseA + inverseB);
    const shareB = 1 - shareA;
    const correction = Math.max(0, reach - length - .05) * .84;
    a.x -= correction * nx * shareA;
    a.y -= correction * ny * shareA;
    b.x += correction * nx * shareB;
    b.y += correction * ny * shareB;

    const dvx = b.vx - a.vx;
    const dvy = b.vy - a.vy;
    const approach = dvx * nx + dvy * ny;
    if (approach >= 0) return;
    const impulse = -approach * (approach < -100 ? 1.13 : 1);
    const friction = clamp(-dvx * ny + dvy * nx, -impulse * .18, impulse * .18);
    const ix = impulse * nx + friction * ny;
    const iy = impulse * ny - friction * nx;
    a.vx -= ix * shareA;
    a.vy -= iy * shareA;
    b.vx += ix * shareB;
    b.vy += iy * shareB;
  }
}
