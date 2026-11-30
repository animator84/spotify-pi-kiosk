// Vintage-TV case for the Spotify Turntable Kiosk
// Raspberry Pi 3B+ mounted on the back of a 5" 1024x600 HDMI touchscreen
// ("5inch LCD Display-D"). Parametric OpenSCAD; export each part with
//   openscad -D 'part="bezel"' -o bezel.stl tv_case.scad
// Parts: bezel, body (unibody with built-in wedge base), clamp (x4), knob_big, knob_small
// Views: assembly, exploded
//
// Two frames are used:
//  * screen frame (bezel, clamps): X = right, Y = up the screen, Z = towards the viewer,
//    front face of the bezel at Z = 0;
//  * world frame (body): the screen frame tilted back by `tilt`, Y = up from the desk.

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
gap_bot   = 8;       // inside, below glass
gap_top   = 23;      // inside, above glass: HDMI and power plugs (about 20 mm past the glass)
gap_right = 24;      // inside, right of glass: USB cable + "control panel"
W = wall + gap_left + glass_w + gap_right + wall;   // 161.1
H = wall + gap_bot + glass_h + gap_top + wall;      // 112.65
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
knob_big_y = 78;   knob_big_d = 20;
knob_small_y = 53; knob_small_d = 16;

// bezel <-> body screws (M3, through top and bottom walls into lip blocks)
lip_depth = 9;
lip_t = 2.2;
lip_clear = 0.8;     // gap each side between the lip and the body's inside wall (was 0.3: too tight)
lip_lead = 1.0;      // chamfer on the back edge of the lip so the body slides on easily
join_x = [36, W - 36];          // bottom screws
join_x_top = [84, W - 36];      // top screws (clear of the cable opening)
join_z = -(wall + 4.5);

// power cable opening in the top of the body, above the Pi's power and HDMI sockets
top_hole = [20, 78, -40, -66];   // x0, x1, z0, z1 (world)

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
      difference() {
        union() {
          translate([0, 0, -wall - lip_depth + lip_lead]) linear_extrude(lip_depth - lip_lead)
            outline(body_wall + lip_clear);
          // lead-in: the last 1 mm narrows by 0.8 mm each side
          hull() {
            translate([0, 0, -wall - lip_depth + lip_lead - 0.01]) linear_extrude(0.01) outline(body_wall + lip_clear);
            translate([0, 0, -wall - lip_depth]) linear_extrude(0.01) outline(body_wall + lip_clear + 0.8);
          }
        }
        translate([0, 0, -wall - lip_depth - 1]) linear_extrude(lip_depth + 2)
          outline(body_wall + lip_clear + lip_t);
      }
      // lip screw blocks (top and bottom)
      // (the bottom ones are kept short so they stay well clear of the glass)
      for (top = [0, 1]) for (x = top ? join_x_top : join_x)
        translate([x - 5, top ? H - body_wall - lip_clear - 7 : body_wall + lip_clear, -wall - lip_depth + lip_lead])
          cube([10, top ? 7 : 5, lip_depth - lip_lead]);
      // clamp bosses
      for (p = boss_pts) translate([p[0], p[1], board_back_z + 0.3])
        cylinder(d = boss_d, h = -(board_back_z + 0.3) - wall + 0.01);
      // glass locating stops (top corners + sides only, 2.5 mm tall: nothing under the glass)
      for (sx = [0, 1]) {
        x = sx ? gx1 + 0.35 : gx0 - 0.35 - 1.2;
        translate([x, gy1 - 14, -wall - 2.5]) cube([1.2, 12, 2.5]);
        translate([sx ? gx1 - 10 : gx0 + 2, gy1 + 0.35, -wall - 2.5]) cube([8, 1.2, 2.5]);
      }
    }
    // engraved double frame around the picture tube (recessed so the face prints flat)
    for (o = [4.5, 8]) translate([0, 0, -0.8]) linear_extrude(1)
      difference() {
        translate([win_x0 - o - 1.2, win_y0 - o - 1.2]) rrect(win_x1 - win_x0 + 2*o + 2.4, win_y1 - win_y0 + 2*o + 2.4, win_r + o + 1.2);
        translate([win_x0 - o, win_y0 - o]) rrect(win_x1 - win_x0 + 2*o, win_y1 - win_y0 + 2*o, win_r + o);
      }
    // engraved divider between the screen and the control panel
    translate([gx1 + 3, 12, -0.8]) cube([1.2, H - 24, 1]);
    // window with a CRT-style bevel
    hull() {
      translate([win_x0, win_y0, -wall - 0.1]) linear_extrude(0.1) rrect(win_x1 - win_x0, win_y1 - win_y0, win_r);
      translate([win_x0 - 2.2, win_y0 - 2.2, 0]) linear_extrude(0.2) rrect(win_x1 - win_x0 + 4.4, win_y1 - win_y0 + 4.4, win_r + 2.2);
    }
    // clamp screw pilot holes (M3 self-tapping)
    for (p = boss_pts) translate([p[0], p[1], board_back_z - 1]) cylinder(d = 2.6, h = 8);
    // lip screw pilots (vertical)
    for (top = [0, 1]) for (x = top ? join_x_top : join_x)
      translate([x, top ? H - 12 : -1, join_z]) rotate([-90, 0, 0]) cylinder(d = 2.6, h = 13);
    // gap in the top of the lip under the cable opening
    translate([top_hole[0], H - body_wall - lip_clear - lip_t - 1, -wall - lip_depth - 1])
      cube([top_hole[1] - top_hole[0], lip_t + 2, lip_depth + 0.9]);
    // knob sockets
    translate([panel_cx, knob_big_y, -2]) cylinder(d = 6.3, h = 5);
    translate([panel_cx, knob_small_y, -2]) cylinder(d = 6.3, h = 5);
    // speaker grille
    for (i = [0:5]) translate([panel_cx - 9, 14 + i * 5, -wall - 1])
      linear_extrude(wall + 3) rrect(18, 2.4, 1.19);
  }
}

// ---------------- Body: one piece with a triangular (wedge) side profile ----------------
tilt = 15;                 // screen leans back
module tv_place() { rotate([-tilt, 0, 0]) children(); }        // screen frame -> world
module tv_unplace() { rotate([tilt, 0, 0]) children(); }       // world -> screen frame

base_y   = -4;             // underside of the body (world); bezel bottom edge sits 4 mm up
rod_r    = 7;              // roundness of the back edges
top_y    = 0.966 * H - 0.259 * wall;   // top of the front opening (world)
top_rear_z  = -56;         // where the short flat top ends and the back slope starts
base_rear_z = -120;        // back of the footprint
side_in  = 10;             // the back tapers in at the sides by this much
collar   = 14;             // depth behind the face that keeps the full outline
// power cable opening in the top, above the Pi's power and HDMI sockets

module body_shape(inset) {
  hull() {
    // front opening (follows the bezel outline)
    tv_place() translate([0, 0, -wall - 0.01 - (inset > 0 ? -1 : 0)]) linear_extrude(0.01) outline(inset);
    // straight collar behind the face so the bezel lip and screen clamps fit
    tv_place() translate([0, 0, -wall - collar]) linear_extrude(0.01) outline(inset);
    // top-rear edge, base-rear edge, base-front edge (rods along X)
    for (c = [[top_y - rod_r, top_rear_z], [base_y + rod_r, base_rear_z], [base_y + rod_r, -wall - 9]])
      translate([side_in + inset, c[0], c[1]]) rotate([0, 90, 0])
        cylinder(r = rod_r - inset, h = W - 2 * (side_in + inset), $fn = 40);
  }
}

module body() {
  difference() {
    union() {
      difference() { body_shape(0); body_shape(body_wall); }
    }
    // bezel screws: clearance + counterbore through the top and the base
    tv_place() {
      for (x = join_x) {
        translate([x, -20, join_z]) rotate([-90, 0, 0]) cylinder(d = 3.4, h = 30);
        translate([x, -30, join_z]) rotate([-90, 0, 0]) cylinder(d = 6.4, h = 26.5);
      }
      for (x = join_x_top) {
        translate([x, H - 10, join_z]) rotate([-90, 0, 0]) cylinder(d = 3.4, h = 30);
        translate([x, H + 0.2, join_z]) rotate([-90, 0, 0]) cylinder(d = 6.4, h = 30);
      }
    }
    // big opening in the top for the power cable (and HDMI slack)
    translate([top_hole[0], top_y - 20, top_hole[3]])
      cube([top_hole[1] - top_hole[0], 40, top_hole[2] - top_hole[3]]);
    // top vents to the right of the opening
    for (i = [0:3]) translate([90 + i * 8, top_y - 20, -54]) cube([3.4, 40, 14]);
    // back vents: vertical slots through the back slope only (nothing else is behind z = -68)
    for (i = [0:13]) translate([W/2 - 54.6 + i * 8, 26, -200]) cube([3.4, 58, 132]);
    // rubber-foot recesses (optional 10 mm stick-on feet)
    for (x = [24, W - 24]) for (z = [-14, base_rear_z + 8])
      translate([x, base_y - 0.01, z]) rotate([-90, 0, 0]) cylinder(d = 10.6, h = 0.8);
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

// ---------------- Assembly preview ----------------
module screen_dummy() {
  color([0.08, 0.08, 0.1]) translate([gx0, gy0, -wall - module_t - 0.05]) cube([glass_w, glass_h, module_t]);
  // Pi 3B+ on standoffs (USB end to the right, HDMI/power edge up)
  color([0.1, 0.45, 0.2]) translate([gx0 + 17.4, gy1 - 60.36, board_back_z - pi_standoff - 1.6]) cube([85, 56, 1.6]);
  color([0.7, 0.7, 0.7]) translate([gx0 + 17.4 + 64, gy1 - 60.36 + 2, board_back_z - pi_standoff - 1.6 - 16.5]) cube([21 + 2, 52, 16.5]);
}
module tv_front_parts(explode = 0) {
  tv_place() translate([0, 0, explode]) {
    color([0.85, 0.55, 0.3]) bezel();
    color([0.25, 0.2, 0.18]) translate([panel_cx, knob_big_y, 2.4 + explode * 0.4]) knob(knob_big_d);
    color([0.25, 0.2, 0.18]) translate([panel_cx, knob_small_y, 2.4 + explode * 0.4]) knob(knob_small_d);
  }
  tv_place() translate([0, 0, explode * 0.55]) screen_dummy();
  tv_place() for (p = boss_pts) color("grey") translate([p[0], p[1], board_back_z - 3 + explode * 0.3]) rotate([0, 0, p[0] < W/2 ? 0 : 180]) clamp();
}
module assembly() {
  translate([0, -base_y, 0]) {
    tv_front_parts();
    color([0.92, 0.88, 0.8]) body();
  }
}
module exploded() {
  translate([0, -base_y, 0]) {
    tv_front_parts(80);
    color([0.92, 0.88, 0.8]) body();
  }
}

// ---------------- Print-ready orientations ----------------
if (part == "bezel") rotate([180, 0, 0]) bezel();                                // face down
if (part == "body") translate([0, 0, -wall]) rotate([180, 0, 0]) tv_unplace() body();  // front opening down
if (part == "clamp") clamp();
if (part == "knob_big") rotate([180, 0, 0]) translate([0, 0, -knob_big_d * 0.42 - 2]) knob(knob_big_d);     // cap down
if (part == "knob_small") rotate([180, 0, 0]) translate([0, 0, -knob_small_d * 0.42 - 2]) knob(knob_small_d);
if (part == "assembly") rotate([90, 0, 0]) assembly();     // Y-up model shown Z-up
if (part == "exploded") rotate([90, 0, 0]) exploded();
