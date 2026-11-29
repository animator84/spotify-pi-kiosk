# Vintage-TV case

A 1950s/60s-style TV case for the Pi 3B+ mounted on the back of the 5" 1024×600
"5inch LCD Display-D" touchscreen. The TV sits on a retro stand with splayed legs,
tilted back 15°.

![Front](images/front.png)

<p align="center">
  <img src="images/side.png" width="32%" alt="Side" />
  <img src="images/back.png" width="32%" alt="Back" />
  <img src="images/exploded.png" width="32%" alt="Exploded" />
</p>

Outside size: about 181 × 126 × 55 mm for the TV. With the stand and legs it is
about 165 mm tall.

Inside there is about **38 mm above the screen** for the HDMI cables to bend,
and **44 mm to the right** for the USB cable loop. The power cable leaves through
a hole in the back, near the Pi's power socket.

## Parts (`stl/`)

| File | Qty | Print orientation (already set in the STL) |
|---|---|---|
| `bezel.stl` | 1 | Face down |
| `body.stl` | 1 | Standing on its back |
| `stand.stl` | 1 | Flat base down. Use 25% infill so it's heavy and stable. |
| `clamp.stl` | 4 | Flat |
| `knob_big.stl`, `knob_small.stl` | 1 each | Cap down |
| `leg.stl` | 4 | Peg down |

Everything fits on a Bambu P2S plate and none of it needs supports.
Suggested settings: PLA or PETG, 0.2 mm layers, 3 walls, 15% infill
(stand 25%).

## Hardware

- 8× M3×8 screws: 4 for the clamps, 4 to join the face to the body (2 top, 2 bottom).
  They thread straight into the printed 2.6 mm holes; heat-set inserts are optional.
- 2× M3×16 screws: from under the stand up into the body.
- A little glue for the knobs and legs if they're loose.

## Assembly

1. Take the plastic legs off the screen and peel off any protective film tabs.
   Leave the Pi mounted on the back of the screen.
2. Lay the bezel face down. Drop the screen in, glass first, against the small stops.
3. Screw the 4 clamps onto the posts beside the screen so their arms press on the
   corners of the screen's circuit board. Snug, not tight.
4. Connect the cables: HDMI loops up into the top space, and the USB (Pi to screen
   touch) loops into the right-hand space. Feed the power cable in through the hole
   in the back of the body, then plug it into the Pi.
5. Slide the body over the back and fit the 4 M3×8 screws through the top and bottom.
6. Press in the knobs and the legs, and screw the stand on from underneath
   with the 2 M3×16 screws.

## Adjusting the fit

`tv_case.scad` is parametric (OpenSCAD). The values worth checking against your
parts are at the top of the file:

- `act_top`: the black border above the pixels (3.2 mm, estimated from a photo).
  This decides where the window sits.
- `glass_h` / `glass_h_max`: the drawing gives both 75.65 and 77.93 mm.
- `pi_standoff`: the standoff height between the screen board and the Pi (11 mm assumed).
- `gap_top`, `gap_right`: the cable space.

Export a part with, for example:

```sh
openscad -D 'part="bezel"' -o bezel.stl tv_case.scad
```
