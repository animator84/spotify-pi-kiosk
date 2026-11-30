# Vintage-TV case

A 1950s/60s-style TV case for the Pi 3B+ mounted on the back of the 5" 1024×600
["5inch LCD Display-D" touchscreen](https://s.click.aliexpress.com/e/_c4oh8tff) (affiliate link). One-piece body with a triangular (wedge) side
profile that tilts the screen back 15°, no legs.

![Front](images/front.png)

<p align="center">
  <img src="images/side.png" width="24%" alt="Side" />
  <img src="images/back.png" width="24%" alt="Back" />
  <img src="images/top.png" width="24%" alt="Top, with the cable opening" />
  <img src="images/exploded.png" width="24%" alt="Exploded" />
</p>

Outside size: about 161 mm wide, 113 mm tall and 127 mm deep at the base.

Inside there is **23 mm above the screen** for the right-angle HDMI plug and the
power plug (both stick out about 20 mm past the glass), and **24 mm to the right**.
The power cable goes in through a **58 × 26 mm opening in the top**, right above
the Pi's power and HDMI sockets. It's big enough to pass the plug through and to
unplug it again. Use a short USB cable between the Pi and the screen's touch
port; there's no room for a long coil.

## Parts (`stl/`)

| File | Qty | Print orientation (already set in the STL) |
|---|---|---|
| `bezel.stl` | 1 | Face down |
| `body.stl` | 1 | Front opening down |
| `clamp.stl` | 4 | Flat |
| `knob_big.stl`, `knob_small.stl` | 1 each | Cap down |

Everything fits on a Bambu P2S plate. Suggested settings: PLA or PETG, 0.2 mm
layers, 3 walls, 15% infill. The inside of the sloped back is a shallow overhang
when the body prints front-down; it's hidden inside, but if your printer droops
there, turn on tree supports.

## Hardware

- 4× M3×8 countersunk (flat-head) screws for the clamps.
- 2× M3×8 button- or socket-head screws for the top of the body.
- 2× M3×12 button- or socket-head screws for the base. The base is thicker, so
  shorter screws would only catch about 2 mm of thread.
- All of them are ordinary M3 machine screws that thread straight into the printed
  2.6 mm holes. Heat-set inserts are optional.
- Optional: four 10 mm stick-on rubber feet (there are shallow recesses for them).
- A little glue for the knobs if they're loose.

## Assembly

1. Take the plastic legs off the screen and peel off any protective film tabs.
   Leave the Pi mounted on the back of the screen.
2. Lay the bezel face down. Drop the screen in, glass first, against the small stops at the top and sides
   (there are none along the bottom edge, so nothing sits under the glass).
3. Screw the 4 clamps onto the posts beside the screen so their arms press on the
   corners of the screen's circuit board. Snug, not tight.
4. Connect the HDMI cable (it loops in the space above the screen) and the USB cable
   from the Pi to the screen's touch port (it loops in the space on the right).
5. Slide the body over the back and fit the screws: M3×8 in the top, M3×12 in the base.
6. Feed the power cable down through the opening in the top and plug it into the Pi.
7. Press in the knobs.

## Adjusting the fit

`tv_case.scad` is parametric (OpenSCAD). The values worth checking against your
parts are at the top of the file:

- `act_top`: the black border above the pixels (3.2 mm, estimated from a photo).
  This decides where the window sits.
- `glass_h` / `glass_h_max`: the drawing gives both 75.65 and 77.93 mm.
- `lip_clear`: the gap on each side between the bezel's lip and the inside of the body (0.8 mm). If the body is tight or loose on your printer, change this and reprint only the bezel. The lip's tip also has a 1 mm chamfer so the body slides on easily.
- `pi_standoff`: the standoff height between the screen board and the Pi (11 mm assumed).
- `gap_top`, `gap_right`: the cable space.
- `top_hole`: the size and position of the cable opening in the top.
- `top_rear_z`, `base_rear_z`: the shape of the wedge.

Export a part with, for example:

```sh
openscad -D 'part="bezel"' -o bezel.stl tv_case.scad
```
