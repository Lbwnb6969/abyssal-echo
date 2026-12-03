import { clamp } from './constants.js';

// Also used by fauna and flares. Project normal velocity only, preserving
// tangential momentum. Re-query after projection for two-face corner contacts.
export function moveCircle(body, world, dt, restitution = 0) {
  const steps = Math.max(1, Math.ceil(Math.hypot(body.vx, body.vy) * dt / Math.min(16, body.radius)));
  let impactSpeed = 0, scrapeIntensity = 0;
  for (let i = 0; i < steps; i++) {
    body.x += body.vx * dt / steps;
    body.y += body.vy * dt / steps;
    for (let j = 0; j < 6; j++) {
      const hit = world.sampleCollision(body.x, body.y, body.radius);
      if (!hit.collided) break;
      body.x += hit.nx * (hit.penetration + 0.001);
      body.y += hit.ny * (hit.penetration + 0.001);
      const normal = body.vx * hit.nx + body.vy * hit.ny;
      if (normal < 0) {
        impactSpeed = Math.max(impactSpeed, -normal);
        body.vx -= (1 + restitution) * normal * hit.nx;
        body.vy -= (1 + restitution) * normal * hit.ny;
      }
      scrapeIntensity = Math.max(scrapeIntensity, Math.min(1, Math.abs(body.vx * hit.ny - body.vy * hit.nx) / 100));
    }
  }
  return { impactSpeed, scrapeIntensity };
}

export function currentAt(world, x, y) {
  let currentVx = 0, currentVy = 0, inCurrent = false;
  for (const zone of world.currents ?? []) {
    const u = Math.abs(2 * (x - zone.x) / zone.width);
    const v = Math.abs(2 * (y - zone.y) / zone.height);
    if (u >= 1 || v >= 1) continue;
    const t = Math.min(1, (1 - Math.max(u, v)) * 4);
    const gain = t * t * (3 - 2 * t);
    inCurrent = true;
    currentVx += zone.vx * gain;
    currentVy += zone.vy * gain;
  }
  return { inCurrent, currentVx, currentVy };
}

export function ventStrengthAt(vent, x, y) {
  const h = (vent.y - y) / vent.plumeHeight;
  if (h < 0 || h >= 1) return 0;
  const lateral = Math.abs(x - vent.x) / (vent.width * (0.5 + h * 0.25));
  return lateral < 1 ? (1 - h * 0.72) * (1 - lateral * lateral) : 0;
}

export function stepSubmarinePhysics(sub, world, input, stats, env, dt) {
  const mx = input.moveX ?? 0, my = input.moveY ?? 0;
  const length = Math.hypot(mx, my);
  sub.throttle = Math.min(1, length);
  const mass = stats.baseMass + sub.cargoMass + sub.bilgeWater * 1.6;
  sub.totalMass = mass;
  const target = sub.thermalTrip > 0 ? 0.08 : sub.silentRunning ? 0.2 : 1;
  sub.thrustResponse += (target - sub.thrustResponse) * (1 - Math.exp(-7 * dt));
  const force = stats.thrustForce * sub.powerAlloc.thrust / 60 * sub.thrustResponse * (sub.battery > 0 ? 1 : 0.12);
  const drag = 31 + 0.43 * Math.hypot(sub.vx, sub.vy);
  let ax = (mx / Math.max(1, length) * force - drag * sub.vx) / mass;
  let ay = (my / Math.max(1, length) * force - drag * sub.vy + sub.bilgeWater * 115) / mass;
  const { currentVx, currentVy, inCurrent } = currentAt(world, sub.x, sub.y);
  Object.assign(sub, { inCurrent, currentVx, currentVy });
  ax += currentVx;
  // Cargo displaces no additional water inside the pressure hull.
  ay += currentVy + 140 * sub.buoyancyTrim + 90 * sub.cargoMass / mass;
  const boostTime = Math.min(sub.ballastBoostTimer, dt);
  sub.ballastBoostTimer = Math.max(0, sub.ballastBoostTimer - dt);
  let ventHeatRate = 0, ventMaskDb = 0, inVent = false;
  for (const vent of world.vents) {
    const strength = ventStrengthAt(vent, sub.x, sub.y);
    if (!strength) continue;
    inVent = true;
    ay -= vent.force * strength;
    ax += 52 * (world.seaState?.ventMult ?? 1) * strength * Math.sin((env.time ?? 0) * 6 + sub.y * 0.033);
    ventHeatRate = Math.max(ventHeatRate, vent.heatRate * strength);
    ventMaskDb = Math.max(ventMaskDb, vent.noiseDb * 0.52 * strength);
  }
  sub.vx += ax * dt;
  sub.vy += ay * dt - 580 * boostTime;
  const beforeImpact = sub.vx;
  const contact = moveCircle(sub, world, dt, 0.07);
  const impulse = sub.vx - beforeImpact;
  const roll = clamp(ax * 0.00055 + sub.vx * 0.00065, -0.24, 0.24);
  const slosh = clamp(-ax / 260, -1, 1);
  sub.tilt = clamp(sub.tilt + (roll - sub.tilt) * (1 - Math.exp(-4 * dt)) + impulse * 0.0009, -0.24, 0.24);
  sub.bilgeSlosh = clamp(sub.bilgeSlosh + (slosh - sub.bilgeSlosh) * (1 - Math.exp(-3 * dt)) - impulse / 200, -1, 1);
  sub.scrapeIntensity = clamp(contact.scrapeIntensity, 0, 1);
  return { ...contact, inVent, ventHeatRate, ventMaskDb, inCurrent, currentVx, currentVy };
}
