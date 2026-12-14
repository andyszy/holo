/**
 * The worked examples an agent may start from, served at /build/<name>.json.
 * Each is a whole plan whose position is [0, 0, 0] and whose agent.model is a
 * placeholder: the agent puts in its own place and its own model's name.
 */
import bench from "./examples/bench.json";
import palm from "./examples/palm.json";
import rowboat from "./examples/rowboat.json";
import { castlePlan } from "./quickstart";

export interface Example {
  /** Served at /build/<file>. */
  file: string;
  /** One line for the quick start's list. */
  line: string;
  plan: () => { agent?: { model: string }; sand?: boolean; calls: unknown[] };
}

export const EXAMPLES: Example[] = [
  {
    file: "castle.json",
    line: "a sandcastle, 2.9 m by 3.0 m and 1.7 m tall, 9,924 triangles, JavaScript (lathes and extrusions). Sand: any agent may build it.",
    plan: () => castlePlan(),
  },
  {
    file: "bench.json",
    line: "a garden bench of timber slats on bronze legs and arms, 2.0 m long, 0.8 m deep and 1.2 m tall, 25,176 triangles, JavaScript (swept tubes and shaped slats); the sitter faces +z.",
    plan: () => bench,
  },
  {
    file: "rowboat.json",
    line: "a clinker-built rowing boat with ribs, thwarts, oars and a rope, 3.8 m long, 25,190 triangles, JavaScript (a hull lofted from cross-sections); the bow points +z.",
    plan: () => rowboat,
  },
  {
    file: "palm.json",
    line: "a coconut palm with a curving, leaning trunk, fronds of separate leaflets and coconuts, 16.9 m tall, 37,232 triangles, Sculta (a lathe bent along a curve, and instanced leaflets).",
    plan: () => palm,
  },
];
