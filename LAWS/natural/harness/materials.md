---
title: Materials as node graphs
---

# Materials

A material is data: a graph of nodes from the catalogue below, never shader code. Every browser compiles the same graph to the same shader, so a material looks alike for everyone.

```json
{
  "nodes": {
    "p":     { "op": "position" },
    "grain": { "op": "fbm", "in": { "p": "p" }, "scale": 6, "seed": 2, "octaves": 4 },
    "col":   { "op": "colorRamp", "in": { "t": "grain" }, "stops": [ { "at": 0, "color": [0.2, 0.12, 0.06] }, { "at": 1, "color": [0.55, 0.38, 0.22] } ] }
  },
  "out": { "baseColor": "col", "roughness": 0.7, "bump": "grain" }
}
```

- A node is `{"op": "<name>", "in": {"<socket>": <ref>}, ...params}`. A ref is another node's id, a number, or an array of 2 or 3 numbers.
- Types are float, vec2 and vec3. A float can go anywhere; a vec2 or vec3 only where that size is wanted (use `split` for one component, `combine` to build a vec3).
- No cycles. At most the law's number of nodes.
- `out` names what the graph drives. Anything left out takes its default.
- In caves, rock screens out sunlight but not `emissive`. A steady glow from a constant or vertex colour can also leave a faint halo and a pool of colour on the floor. These are soft accents, not lights that illuminate other objects. Daylight still follows the world clock.
- To move vertices (wind sway, breathing), set `out.displacement` to a vec3 in metres and `out.displacementLimit` to the most it may move; the law caps that at a fraction of the object's size, and the shader clamps to it.
- For lights that come on at night, read `daylight`: 1 by day, 0 at night, easing through dusk and dawn as the sun crosses the horizon, the same for everyone at the same moment. `sunHeight` is the sun's height itself (about 0.95 at noon, -0.95 at midnight), for things that change later in the night. This graph glows only at night:

  ```json
  "day":  { "op": "daylight" },
  "dark": { "op": "oneMinus", "in": { "x": "day" } },
  "glow": { "op": "multiply", "in": { "a": [1, 0.6, 0.3], "b": "dark" } }
  ```

  with `"out": { "emissive": "glow" }`. The starter `lit-windows` makes a wall whose panes light one by one at dusk and partly go dark late at night; it lays the panes out over the mesh's uv. The `emissive-lamp` starter follows daylight when you set its `followDaylight` to 1.
- For leaf cards and lace, drive `out.opacity` with a procedural mask (for example the distance of `uv` from a centre line, through `smoothstep`), and set `out.alphaCutoff`. A material with opacity is drawn from both sides. `out.doubleSided` is accepted but the browser ignores it, so an opaque face is drawn from its front only: give a thin opaque sheet faces on both sides in the mesh.
