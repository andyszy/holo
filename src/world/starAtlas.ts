import { CanvasTexture, LinearFilter, Matrix3, Vector3 } from "three";
import { If, dot, float, mix, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { stewardDirection } from "./beings/stewardSky";
import { catalog, figures, skyRotation, type Drawing } from "./constellations";

function surface(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  return canvas.getContext("2d")!;
}

function sheet(size: number) {
  const ctx = surface(size);
  return { ctx, map: new CanvasTexture(ctx.canvas) };
}

// Cache a softly lit cluster, so a moving stroke needs only one blit per puff.
function brush() {
  const ctx = surface(256);
  for (let i = 0; i < 54; i++) {
    const r = i < 11 ? 48 + 16 * Math.cos(i * 7) : 9 + 6 * Math.sin(i * 8);
    const x = 128 + (i < 11 ? 58 : 84) * Math.sin(i * 5);
    const y = 128 + (i < 11 ? 34 : 46) * Math.cos(i * 4);
    const g = ctx.createRadialGradient(x, y - 0.35 * r, 0, x, y, r);
    g.addColorStop(0, "#e6f1ffce");
    g.addColorStop(0.53, "#91a6baa0");
    g.addColorStop(1, "#56678600");
    ctx.globalAlpha = i < 11 ? 1 : 0.34;
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  return ctx.canvas;
}

// Two overlapping stereographic discs: finite and conformal even at the
// steward's pole. Neither chart has a discontinuity at zero right ascension.
const half = 1024;
const radius = 960;
function project(d: Vector3, sign: number) {
  const scale = radius / (1 + sign * d.z);
  return { x: half + d.x * scale, y: half + sign * d.y * scale, k: scale / 650 };
}

export class StarAtlas {
  readonly rotation = uniform(new Matrix3());
  readonly drawing: Drawing = { links: [], clouds: [] };
  private readonly north = sheet(2 * half);
  private readonly south = sheet(2 * half);
  private readonly paint = sheet(768);
  private readonly painted = uniform(0);
  private stamp?: HTMLCanvasElement;

  constructor() {
    this.paint.map.generateMipmaps = false;
    this.paint.map.minFilter = LinearFilter;
    this.chart();
  }

  turn(phase: number) {
    skyRotation(phase, this.rotation.value);
  }

  stars(dir: Node<"vec3">) {
    const s = this.rotation.mul(dir);
    const sample = (map: CanvasTexture, sign: number) => {
      const scale = float(radius / (2 * half)).div(s.z.mul(sign).add(1).max(0.94));
      return texture(map, vec2(s.x, s.y.mul(-sign)).mul(scale).add(0.5)).rgb;
    };
    return mix(sample(this.south.map, -1), sample(this.north.map, 1), smoothstep(-0.01, 0.01, s.z));
  }

  // Painted clouds use a third, stationary chart centred at the zenith.
  weather(dir: Node<"vec3">, sky: Node<"vec3">, night: Node<"float">, steward: Node<"float">) {
    If(this.painted.greaterThan(0), () => {
      const uv = vec2(dir.x, dir.z.negate()).div(dir.y.max(0).add(1)).mul(0.5).add(0.5);
      const puff = texture(this.paint.map, uv);
      const lit = mix(puff.rgb.mul(0.85).add(0.3), puff.rgb.pow(2).mul(0.24).add(vec3(0.005, 0.009, 0.025)), night);
      const clearPole = smoothstep(0.991, 0.999, dot(dir, vec3(stewardDirection()))).oneMinus();
      const cover = puff.a.mul(smoothstep(0, 0.05, dir.y)).mul(steward.oneMinus()).mul(clearPole);
      sky.assign(mix(sky, lit, cover));
    });
    return sky;
  }

  chart(guides = false, anchor?: number) {
    for (const sign of [1, -1]) {
      const { ctx, map } = sign === 1 ? this.north : this.south;
      ctx.fillStyle = "black";
      ctx.fillRect(0, 0, half * 2, half * 2);
      function path(ids: number[]) {
        for (let i = 1; i < ids.length; i++) {
          const a = catalog.get(ids[i - 1]!)!.direction, b = catalog.get(ids[i]!)!.direction;
          const steps = Math.ceil(a.angleTo(b) * 60);
          let joined = false;
          ctx.beginPath();
          for (let j = 0; j <= steps; j++) {
            const d = a.clone().lerp(b, j / steps).normalize();
            if (d.z * sign < -0.05) {
              joined = false;
              continue;
            }
            const { x, y } = project(d, sign);
            if (joined) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
            joined = true;
          }
          ctx.stroke();
        }
      }
      if (guides) {
        ctx.strokeStyle = "#9ad5ffaa";
        ctx.lineWidth = 1.4;
        for (const [name, paths] of Object.entries(figures)) {
          paths.forEach(path);
          const d = catalog.get(paths[0]![0]!)!.direction;
          if (d.z * sign < -0.05) continue;
          const { x, y, k } = project(d, sign);
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(sign * (Math.atan2(d.y, d.x) - Math.PI / 2));
          ctx.font = `${13 * k}px system-ui`;
          ctx.textAlign = "center";
          ctx.fillStyle = "#b8dfff";
          ctx.fillText(name, 0, 21 * k);
          ctx.restore();
        }
      }
      ctx.strokeStyle = "#ffc478";
      ctx.lineWidth = 2;
      this.drawing.links.forEach(path);
      for (const [id, { direction, magnitude, color }] of catalog) {
        if (direction.z * sign < -0.05) continue;
        const { x, y, k } = project(direction, sign);
        const r = (1.8 - 0.24 * magnitude) * k;
        const tint = color > 1 ? "#ffb77c" : color < 0.2 ? "#a6cfff" : "#fff4d9";
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 4.5 * r);
        glow.addColorStop(0, tint + "af");
        glow.addColorStop(0.3, tint + "17");
        glow.addColorStop(0.62, tint + "03");
        glow.addColorStop(1, tint + "00");
        ctx.fillStyle = glow;
        ctx.globalAlpha = Math.min(1, 0.25 * 1.8 ** (4.2 - magnitude));
        ctx.fillRect(x - 6 * r, y - 6 * r, 12 * r, 12 * r);
        ctx.fillStyle = magnitude < 2 ? "#fffdf4" : tint;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (id === anchor) {
          ctx.beginPath();
          ctx.arc(x, y, k * 9, 0, 2 * Math.PI);
          ctx.stroke();
        }
      }
      map.needsUpdate = true;
    }
  }

  clouds() {
    const { ctx, map } = this.paint;
    const mid = ctx.canvas.width / 2;
    this.painted.value = this.drawing.clouds.length;
    ctx.clearRect(0, 0, 2 * mid, 2 * mid);
    for (const puff of this.drawing.clouds) {
      const r = mid * puff.radius * 1.4;
      this.stamp ??= brush();
      ctx.drawImage(this.stamp, mid * (1 + puff.x) - r, mid * (1 + puff.y) - r, 2 * r, 2 * r);
    }
    map.needsUpdate = true;
  }

  dispose() {
    for (const s of [this.north, this.south, this.paint]) s.map.dispose();
  }
}
