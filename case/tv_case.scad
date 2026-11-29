// Vintage-TV case for the Spotify Turntable Kiosk
// Raspberry Pi 3B+ mounted on the back of a 5" 1024x600 HDMI touchscreen
// ("5inch LCD Display-D"). Parametric OpenSCAD; export each part with
//   openscad -D 'part="bezel"' -o bezel.stl tv_case.scad
// Parts: bezel, body, clamp (x4), knob_big, knob_small, stand, leg (x4), assembly
//
// Screen frame used for the TV itself: X = right, Y = up, Z = towards the viewer.
// Front face of the bezel plate is Z = 0; everything inside is at Z < 0.

part = "assembly";
$fn = 48;

// ---------------- Screen module (from the seller's drawing) ----------------
glass_w   = 121.11;
glass_h   = 75.65;   // drawing also shows 77.93 at one side: pocket allows for it
glass_h_max = 78.0;
act_w     = 108.0;   // visible pixels
act_h     = 64.8;
act_left  = (glass_w - act_w) / 2;   // 6.55
act_top   = 3.2;                     // black border above the pixels (measured from photo)
module_t  = 7.66;    // glass front to back of the screen's own circuit board
board_hole_x = 5.0;   // corner holes, from glass left/right edge
board_hole_y = (glass_h - 67.93) / 2;   // from glass top/bottom edge
pi_standoff = 11;     // standoffs between screen board and Pi
pi_stack    = 1.6 + 16.5;               // Pi PCB + tallest port (USB)

// ---------------- Case layout ----------------
wall      = 3.0;     // bezel plate thickness / outer wall
body_wall = 2.5;
gap_left  = 10;      // inside, left of glass
gap_bot   = 6;       // inside, below glass
gap_top   = 38;      // inside, above glass: HDMI cables bend here
gap_right = 44;      // inside, right of glass: USB cable loop + "control panel"
W = wall + gap_left + glass_w + gap_right + wall;   // 181.1
H = wall + gap_bot + glass_h + gap_top + wall;      // 125.65
R = 16;              // big rounded TV corners
D = 52;              // total depth of the body (front plate back face is at Z=-3)
taper_from = 34;     // depth where the back starts to taper like a CRT
taper_scale = 0.86;

gx0 = wall + gap_left;            // glass left edge (X)
gy1 = wall + gap_bot + glass_h;   // glass top edge (Y)
gx1 = gx0 + glass_w;
gy0 = gy1 - glass_h;

// window shown through the bezel: pixels + small margin, CRT-style corners
win_m = [2.5, 1.6, 2.5, 2.5];     // left, top, right, bottom margin around pixels
win_x0 = gx0 + act_left - win_m[0];
win_x1 = gx0 + act_left + act_w + win_m[2];
win_y1 = gy1 - act_top + win_m[1];
win_y0 = gy1 - act_top - act_h - win_m[3];
win_r  = 7;

// clamp bosses: beside the glass, level with the board's corner holes
boss_off = 4.5;
boss_d   = 8;
boss_pts = [
  [gx0 - boss_off, gy1 - board_hole_y], [gx0 - boss_off, gy0 + board_hole_y],
  [gx1 + boss_off, gy1 - board_hole_y], [gx1 + boss_off, gy0 + board_hole_y]];
board_back_z = -(wall + module_t);

// control panel on the right
panel_cx = (gx1 + W) / 2 + 1;
knob_big_y = 92;   knob_big_d = 28;
knob_small_y = 60; knob_small_d = 22;

// bezel <-> body screws (M3, through top and bottom walls into lip blocks)
lip_depth = 9;
lip_t = 2.2;
lip_clear = 0.3;
join_x = [36, W - 36];
join_z = -(wall + 4.5);

// ---------------- helpers ----------------
module rrect(w, h, r) { offset(r) offset(-r) square([w, h]); }
module outline(inset = 0) { translate([inset, inset]) rrect(W - 2*inset, H - 2*inset, max(R - inset, 1)); }
module slab(z, inset = 0, s = 1) {
  translate([W/2, H/2, z]) scale([s, s, 1]) translate([-W/2, -H/2, 0])
    linear_extrude(0.01) outline(inset);
}

// ---------------- Bezel (TV face) ----------------
module bezel() {
  difference() {
    union() {
      // front plate
      translate([0, 0, -wall]) linear_extrude(wall) outline();
      // lip that slides inside the body
      translate([0, 0, -wall - lip_depth]) linear_extrude(lip_depth)
        difference() { outline(body_wall + lip_clear); outline(body_wall + lip_clear + lip_t); }
      // lip screw blocks (top and bottom)
      for (x = join_x) for (top = [0, 1])
        translate([x - 5, top ? H - body_wall - lip_clear - 7 : body_wall + lip_clear, -wall - lip_depth])
          cube([10, 7, lip_depth]);
      // clamp bosses
      for (p = boss_pts) translate([p[0], p[1], board_back_z + 0.3])
        cylinder(d = boss_d, h = -(board_back_z + 0.3) - wall + 0.01);
      // glass corner stops (top corners + sides); bottom stop sized for the taller value
      for (sx = [0, 1]) {
        x = sx ? gx1 + 0.35 : gx0 - 0.35 - 1.2;
        translate([x, gy1 - 14, -wall - 4]) cube([1.2, 12, 4]);
        translate([sx ? gx1 - 10 : gx0 + 2, gy1 + 0.35, -wall - 4]) cube([8, 1.2, 4]);
        translate([sx ? gx1 - 10 : gx0 + 2, gy1 - glass_h_max - 0.35 - 1.2, -wall - 4]) cube([8, 1.2, 4]);
      }
    }
    // engraved double frame around the picture tube (recessed so the face prints flat)
    for (o = [4.5, 8]) translate([0, 0, -0.8]) linear_extrude(1)
      difference() {
        translate([win_x0 - o - 1.2, win_y0 - o - 1.2]) rrect(win_x1 - win_x0 + 2*o + 2.4, win_y1 - win_y0 + 2*o + 2.4, win_r + o + 1.2);
        translate([win_x0 - o, win_y0 - o]) rrect(win_x1 - win_x0 + 2*o, win_y1 - win_y0 + 2*o, win_r + o);
      }
    // engraved divider between the screen and the control panel
    translate([gx1 + 6, 12, -0.8]) cube([1.2, H - 24, 1]);
    // window with a CRT-style bevel
    hull() {
      translate([win_x0, win_y0, -wall - 0.1]) linear_extrude(0.1) rrect(win_x1 - win_x0, win_y1 - win_y0, win_r);
      translate([win_x0 - 2.2, win_y0 - 2.2, 0]) linear_extrude(0.2) rrect(win_x1 - win_x0 + 4.4, win_y1 - win_y0 + 4.4, win_r + 2.2);
    }
    // clamp screw pilot holes (M3 self-tapping)
    for (p = boss_pts) translate([p[0], p[1], board_back_z - 1]) cylinder(d = 2.6, h = 8);
    // lip screw pilots (vertical)
    for (x = join_x) for (top = [0, 1])
      translate([x, top ? H - 12 : -1, join_z]) rotate([-90, 0, 0]) cylinder(d = 2.6, h = 13);
    // knob sockets
    translate([panel_cx, knob_big_y, -2]) cylinder(d = 6.3, h = 5);
    translate([panel_cx, knob_small_y, -2]) cylinder(d = 6.3, h = 5);
    // speaker grille
    for (i = [0:5]) translate([panel_cx - 15, 14 + i * 5, -wall - 1])
      linear_extrude(wall + 3) rrect(30, 2.4, 1.19);
  }
}

// ---------------- Body (shell behind the face) ----------------
module body_solid(inset) {
  hull() {
    slab(-wall - (inset > 0 ? -1 : 0), inset);
    slab(-wall - taper_from, inset);
    slab(-wall - D + (inset > 0 ? body_wall : 0), inset, taper_scale);
  }
}
stand_boss_x = [48, W - 48];
stand_boss_z = -wall - 20;
cable_hole = [46, 96];      // power cable exit on the back (near the Pi's power socket)

module body() {
  difference() {
    union() {
      difference() { body_solid(0); body_solid(body_wall); }
      // bosses for the stand screws
      for (x = stand_boss_x) translate([x, 0, stand_boss_z]) rotate([-90, 0, 0]) cylinder(d = 11, h = body_wall + 7);
    }
    // stand screw pilots
    for (x = stand_boss_x) translate([x, -1, stand_boss_z]) rotate([-90, 0, 0]) cylinder(d = 2.6, h = body_wall + 8);
    // bezel screws: clearance + counterbore through top and bottom walls
    for (x = join_x) {
      translate([x, -1, join_z]) rotate([-90, 0, 0]) cylinder(d = 3.4, h = body_wall + 2);
      translate([x, -1, join_z]) rotate([-90, 0, 0]) cylinder(d = 6.2, h = 1.6);
      translate([x, H - body_wall - 1, join_z]) rotate([-90, 0, 0]) cylinder(d = 3.4, h = body_wall + 2);
      translate([x, H - 0.6, join_z]) rotate([-90, 0, 0]) cylinder(d = 6.2, h = 2);
    }
    // back vents: vintage vertical slots
    for (i = [0:13]) translate([W/2 - 52 + i * 8, 34, -wall - D - 1])
      linear_extrude(body_wall + 2) rrect(3.2, 52, 1.59);
    // top vents (front-to-back slots)
    for (i = [0:8]) translate([30 + i * 9, H - body_wall - 1, -wall - 30])
      cube([3.2, body_wall + 4, 20]);
    // power cable exit
    translate([cable_hole[0] - 7, cable_hole[1] - 5, -wall - D - 1])
      linear_extrude(body_wall + 4) rrect(14, 10, 4.9);
  }
}

// ---------------- Clamp (x4): presses the screen board into the bezel ----------------
clamp_len = 9.5;   // boss centre to board hole
module clamp() {
  difference() {
    hull() {
      cylinder(d = boss_d, h = 3);
      translate([clamp_len + 2, -4, 0]) cube([2, 8, 3]);
    }
    translate([0, 0, -1]) cylinder(d = 3.4, h = 5);
    translate([0, 0, 1.6]) cylinder(d1 = 3.4, d2 = 6.4, h = 1.41);
  }
}

// ---------------- Knobs ----------------
module knob(d) {
  h = d * 0.42;
  difference() {
    union() {
      // fluted body
      difference() {
        cylinder(d1 = d, d2 = d * 0.9, h = h);
        for (a = [0:15:359]) rotate([0, 0, a]) translate([d/2 + 0.4, 0, -1]) cylinder(d = 2.2, h = h + 2, $fn = 16);
      }
      // cap
      translate([0, 0, h]) cylinder(d1 = d * 0.9, d2 = d * 0.78, h = 2);
      // peg
      translate([0, 0, -2.4]) cylinder(d = 6.0, h = 2.5);
    }
    // pointer line
    translate([-0.8, d * 0.1, h + 1.2]) cube([1.6, d * 0.3, 2]);
  }
}

// ---------------- Stand (retro cradle) ----------------
tilt = 15;
stand_bottom_y = -26;       // world height of the stand's underside (legs add more)
module tv_place() { rotate([-tilt, 0, 0]) children(); }
// the body's flat underside (screen frame Y = 0) between these depths rests on the stand
contact_z = [-wall - 8, -wall - taper_from + 2];
stand_x = [22, W - 22];
stand_z = [-6, -86];        // footprint front/back (world)
leg_pts = [[stand_x[0] + 10, stand_z[0] - 9], [stand_x[1] - 10, stand_z[0] - 9],
           [stand_x[0] + 10, stand_z[1] + 9], [stand_x[1] - 10, stand_z[1] + 9]];
module stand() {
  difference() {
    hull() {
      // pad under the TV, tilted with it
      tv_place() translate([stand_x[0], -0.01, contact_z[1]]) cube([stand_x[1] - stand_x[0], 0.01, contact_z[0] - contact_z[1]]);
      // flat base
      translate([stand_x[0] - 4, stand_bottom_y, stand_z[1]]) linear_extrude_y(8, stand_x[1] - stand_x[0] + 8, stand_z[0] - stand_z[1]);
    }
    // keep the TV body itself clear (in case of rounding)
    tv_place() translate([0, 0, -wall - D - 5]) cube([W, H, D + 5]);
    // screws up into the body (M3 x 20 with counterbore from below)
    for (x = stand_boss_x) tv_place() translate([x, 0.5, stand_boss_z]) rotate([90, 0, 0]) {
      cylinder(d = 3.4, h = 40);
      translate([0, 0, 9]) cylinder(d = 6.5, h = 40);
    }
    // leg sockets, splayed outwards and fore/aft
    for (p = leg_pts) leg_frame(p) translate([0, 0, -1]) cylinder(d = 8.4, h = 11);
    // power cable channel at the back
    translate([cable_hole[0] - 8, stand_bottom_y - 1, stand_z[1] - 1]) cube([16, 10, 30]);
  }
}
// local +Z of children points up into the stand (socket axis); legs hang along -Z
module leg_frame(p) {
  translate([p[0], stand_bottom_y, p[1]])
    rotate([p[1] > -40 ? -12 : 12, 0, 0]) rotate([0, 0, p[0] < W/2 ? -12 : 12]) rotate([-90, 0, 0]) children();
}
module linear_extrude_y(h, w, d) { // box w (x) x h (y) x d (z) with rounded footprint
  rotate([90, 0, 0]) translate([0, 0, -h]) linear_extrude(h) rrect(w, d, 10);
}

// ---------------- Leg (x4) ----------------
leg_len = 20;
module leg() {
  cylinder(d = 7.8, h = 9);                       // peg into the stand
  translate([0, 0, -leg_len]) {
    cylinder(d1 = 6, d2 = 11, h = leg_len);     // tapered leg
    sphere(d = 6.4);                              // rounded toe
  }
  translate([0, 0, -0.01]) cylinder(d = 12, h = 1.2); // collar
}

// ---------------- Assembly preview ----------------
module screen_dummy() {
  color([0.08, 0.08, 0.1]) translate([gx0, gy0, -wall - module_t]) cube([glass_w, glass_h, module_t]);
  // Pi 3B+ on standoffs (USB end to the right, HDMI/power edge up)
  color([0.1, 0.45, 0.2]) translate([gx0 + 17.4, gy1 - 60.36, board_back_z - pi_standoff - 1.6]) cube([85, 56, 1.6]);
  color([0.7, 0.7, 0.7]) translate([gx0 + 17.4 + 64, gy1 - 60.36 + 2, board_back_z - pi_standoff - 1.6 - 16.5]) cube([21 + 2, 52, 16.5]);
}
module assembly() {
  translate([0, -stand_bottom_y + leg_len, 0]) {
    tv_place() {
      color([0.85, 0.55, 0.3]) bezel();
      color([0.92, 0.88, 0.8]) body();
      screen_dummy();
      for (p = boss_pts) color("grey") translate([p[0], p[1], board_back_z - 3]) rotate([0, 0, p[0] < W/2 ? 0 : 180]) clamp();
      color([0.25, 0.2, 0.18]) translate([panel_cx, knob_big_y, 2.4]) knob(knob_big_d);
      color([0.25, 0.2, 0.18]) translate([panel_cx, knob_small_y, 2.4]) knob(knob_small_d);
    }
    color([0.6, 0.35, 0.2]) stand();
    for (p = leg_pts) color([0.3, 0.2, 0.15]) leg_frame(p) leg();
  }
}

module exploded() {
  translate([0, 120, 0]) {
    translate([0, 0, 70]) {
      color([0.85, 0.55, 0.3]) bezel();
      color([0.25, 0.2, 0.18]) translate([panel_cx, knob_big_y, 30]) knob(knob_big_d);
      color([0.25, 0.2, 0.18]) translate([panel_cx, knob_small_y, 30]) knob(knob_small_d);
    }
    translate([0, 0, 40]) screen_dummy();
    for (p = boss_pts) color("grey") translate([p[0], p[1], board_back_z - 3 + 22]) rotate([0, 0, p[0] < W/2 ? 0 : 180]) clamp();
    color([0.92, 0.88, 0.8]) body();
  }
  translate([0, -stand_bottom_y - 10, 0]) {
    color([0.6, 0.35, 0.2]) stand();
    for (p = leg_pts) color([0.3, 0.2, 0.15]) translate([0, -25, 0]) leg_frame(p) leg();
  }
}

// ---------------- Print-ready orientations ----------------
if (part == "bezel") rotate([180, 0, 0]) bezel();             // face down on the plate
if (part == "body") translate([0, 0, wall + D]) body();       // standing on its back
if (part == "clamp") clamp();
if (part == "knob_big") rotate([180, 0, 0]) translate([0, 0, -knob_big_d * 0.42 - 2]) knob(knob_big_d);     // cap down
if (part == "knob_small") rotate([180, 0, 0]) translate([0, 0, -knob_small_d * 0.42 - 2]) knob(knob_small_d);
if (part == "stand") rotate([90, 0, 0]) translate([0, -stand_bottom_y, 0]) stand();   // flat base down
if (part == "leg") rotate([180, 0, 0]) translate([0, 0, -9]) leg(); // peg down
if (part == "assembly") rotate([90, 0, 0]) assembly();   // Y-up model shown Z-up
if (part == "exploded") rotate([90, 0, 0]) exploded();
