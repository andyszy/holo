---
target_frames_per_second: 30
reference_machine: Any MacBook with an Apple M3 chip or newer
tiers:
  - name: high
    summary: Full sharpness, crisp shadows, volumetric clouds, a simulated sea with sharp reflections of the island.
  - name: medium
    summary: Slightly softer picture, shadows and clouds, a coarser simulated sea, no mirrored island in the water.
  - name: low
    summary: Softest picture and shadows, a painted sky and a simpler sea, for older or busier machines.
---

# Performance

The world must run at 30 frames a second or better on any MacBook with an Apple M3 chip or newer. A change that breaks this rule does not pass.

Each screen draws the world at one of three levels of detail: high, medium and low. A screen starts at high. If it falls behind, it drops a level, and when it has time to spare it climbs back up. Everyone sees the same world at every level; only the sharpness changes.
