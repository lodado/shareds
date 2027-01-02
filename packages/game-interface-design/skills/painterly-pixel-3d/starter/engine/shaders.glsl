// GLSL for the deferred low-resolution pipeline. A line "//// NAME" opens the section of one pass or shared block,
// a line "#use NAME" pulls another section in. Every pass runs at the internal resolution: nothing is filtered or
// antialiased. "#helpers" and "#surface" in BAKE_FS are where a recipe's ground painting goes.

//// HEAD
precision highp float;
precision highp int;
precision highp sampler2D;
// world to clip space for the camera and for the shadow map
uniform mat4 uVP;
uniform mat4 uLVP;
// internal resolution; pixels per metre, sine and cosine of the pitch, depth range in metres
uniform vec2 uRes;
uniform float uPpm, uSinP, uCosP, uRange, uTime, uWind;
// camera right, up and forward, camera target, direction to the sun
uniform vec3 uR, uU, uD, uT, uSun;
// height scale and offset: (1,0) normal, (-1,2*plane) mirrored
uniform vec2 uFlip;
uniform sampler2D uShadow;

//// NOISE
uint pcg(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v.x;
}
// Hash: one random value in 0..1 per whole-number cell.
float h21(vec2 p) {
  ivec2 i = ivec2(floor(p));
  return float(pcg(uvec2(i + 32768)) >> 8u) / 16777216.;
}
vec2 h22(vec2 p) {
  return vec2(h21(p), h21(p + vec2(71., 113.)));
}
// Value noise, 0..1, one bump per unit.
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
// Four octaves of it.
float fbm(vec2 p) {
  float s = 0., a = .5;
  for (int i = 0; i < 4; i++) {
    s += a * vn(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= .5;
  }
  return s / .9375;
}
// Posterize t into three or four flat tones.
vec3 P3(float t, vec3 a, vec3 b, vec3 c) {
  return t < .34 ? a : t < .67 ? b : c;
}
vec3 P4(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return t < .25 ? a : t < .5 ? b : t < .75 ? c : d;
}
// One random value per brush stroke: staggered cells stretched along dir, edges torn by noise.
float stroke(vec2 p, vec2 dir, float len, float wid) {
  vec2 q = vec2(dot(p, dir), dot(p, vec2(-dir.y, dir.x)));
  q += (vec2(vn(p * 1.7), vn(p * 1.7 + 31.)) - .5) * vec2(len, wid) * .9;
  float row = floor(q.y / wid);
  q.x += h21(vec2(row, 3.)) * len;
  return h21(vec2(floor(q.x / len), row));
}

//// SUNVIS
float sunVis(vec3 P, vec3 N) {
  vec4 s = uLVP * vec4(P + N * .07 + uSun * .05, 1.);
  vec3 q = s.xyz * .5 + .5;
  if (any(lessThan(q, vec3(0))) || any(greaterThan(q, vec3(1)))) return 1.;
  float v = 0., t = .75 / 2048.;
  v += step(q.z - .0006, texture(uShadow, q.xy + vec2(-t, -t)).r);
  v += step(q.z - .0006, texture(uShadow, q.xy + vec2(t, -t)).r);
  v += step(q.z - .0006, texture(uShadow, q.xy + vec2(-t, t)).r);
  v += step(q.z - .0006, texture(uShadow, q.xy + vec2(t, t)).r);
  return v < 1.5 ? 0. : v < 3.5 ? .5 : 1.;
}

//// GOUT
layout(location = 0) out vec4 o0;  // albedo sRGB, emissive
layout(location = 1) out vec4 o1;  // normal, class: 0 solid, .5 foliage, 1 actor
layout(location = 2) out vec4 o2;  // sun visibility, cavity, gloss, id
void emit(vec3 alb, float emi, vec3 N, float cls, float vis, float cav, float gloss, float id) {
  o0 = vec4(clamp(alb, 0., 1.), emi);
  o1 = vec4(N * .5 + .5, cls);
  o2 = vec4(vis, cav, gloss, id);
}

//// MESH_VS
// Static scenery and rigid-bound actors: vertex colour plus a material pattern on the screen texel grid.
in vec3 position, normal, color;
in vec2 uv;
in vec4 mat;
#ifdef RIG
in float bone;
uniform mat4 uBones[RIG];
#endif
out vec3 vN, vC, vW;
out vec2 vU;
flat out vec4 vM;
void main() {
#ifdef RIG
  mat4 B = uBones[int(bone + .5)];
  vec3 W = (B * vec4(position, 1.)).xyz;
  vN = mat3(B) * normal;
#else
  vec3 W = position;
  vN = normal;
#endif
  vC = color;
  vU = uv;
  vM = mat;
  vW = W;
  gl_Position = uVP * vec4(W.x, W.y * uFlip.x + uFlip.y, W.z, 1.);
}

//// MESH_FS
in vec3 vN, vC, vW;
in vec2 vU;
flat in vec4 vM;
uniform float uClass, uId;
#use NOISE
#use SUNVIS
#use GOUT
float tone(float h) {
  return h < .2 ? .9 : h < .45 ? .96 : h < .8 ? 1. : 1.07;
}
void main() {
  vec3 N = normalize(vN), c = vC;
  int id = int(vM.x + .5);
  float emi = vM.y, gloss = vM.z, seed = vM.w, cav = 1.;
  if (uFlip.x < 0. && vW.y < uFlip.y * .5 + .006) discard;
  if (dot(N, vec3(uD.x, uD.y * uFlip.x, uD.z)) > .25) N = -N;
  float pu = max(abs(dFdx(vU.x)), .004), pv = max(abs(dFdy(vU.y)), .004);
  bool flr = abs(N.y) > .9;
  if (flr) {
    pu = 1. / 12.;
    pv = 1. / 12.;
  }
  float U = floor(vU.x / pu + .001), V = floor(vU.y / pv + .001);
  if (id == 1) {  // lap siding
    float r = mod(V, 6.), w = floor(V / 6.);
    c *= tone(h21(vec2(w, floor(U / 46.) + seed * 9.)));
    if (r < 1.)
      c *= .74;
    else if (r > 4.5)
      c *= 1.08;
  } else if (id == 2) {  // shingles
    float w = floor(V / 5.), r = mod(V, 5.), x = U + mod(w, 2.) * 4.;
    float k = h21(vec2(floor(x / 8.), w + seed * 31.));
    c *= k < .18 ? .8 : k < .5 ? .92 : k < .85 ? 1. : 1.14;
    if (r < 1.)
      c *= .68;
    else if (mod(x, 8.) < 1.)
      c *= .8;
  } else if (id == 3) {  // brick
    float w = floor(V / 5.), r = mod(V, 5.), x = U + mod(w, 2.) * 5.;
    float k = h21(vec2(floor(x / 10.), w + seed * 7.));
    c *= k < .2 ? .82 : k < .6 ? .95 : k < .9 ? 1.04 : 1.15;
    if (r < 1. || mod(x, 10.) < 1.) c = mix(c, vec3(dot(c, vec3(.33))) * .92 + .03, .62);
  } else if (id == 4) {  // vertical planks
    float w = floor(U / 6.), r = mod(U, 6.);
    c *= tone(h21(vec2(w, seed * 13.)));
    if (r < 1.)
      c *= .7;
    else if (h21(vec2(U, floor(V / 7.) + seed)) > .86)
      c *= .87;
    if (h21(vec2(w, floor(V / 17.) + 5.)) > .93 && r > 1. && r < 4. && mod(V, 17.) < 3.) c *= .72;
  } else if (id == 5) {  // floorboards
    float w = floor(V / 3.), x = U + h21(vec2(w, seed)) * 40.;
    c *= tone(h21(vec2(floor(x / 24.), w + seed * 5.)));
    if (mod(V, 3.) < 1.) c *= .84;
    if (mod(x, 24.) < 1.) c *= .76;
  } else if (id == 6) {  // corrugated sheet
    float r = mod(U, 4.);
    c *= r < 1. ? .74 : r < 2. ? .94 : r < 3. ? 1.1 : 1.;
    if (h21(floor(vec2(U / 5., V / 9.)) + seed) > .9) c = mix(c, vec3(.47, .3, .2), .4);
  } else if (id == 7) {  // plaster, concrete
    float n = fbm(vU * 1.3 + seed * 17.);
    c *= n < .4 ? .93 : n < .62 ? 1. : 1.05;
    if (vn(vec2(vU.x * 9., vU.y * .7) + seed * 3.) > .8) c *= .93;
  } else if (id == 8) {  // glazing: streaked by day, curtained when lit
    float g = mod(U + V * 2. + seed * 40., 34.);
    if (emi < .02) {
      if (g < 5. || (g > 8. && g < 10.)) c = c * 1.25 + .05;
    } else
      c *= .9 + .16 * step(.5, vn(vec2(U * .16, seed * 9.)));
  } else if (id == 9) {  // checker tile
    float k = mod(floor(U / 6.) + floor(V / 6.), 2.);
    c *= k < .5 ? 1. : .83;
    if (mod(U, 6.) < 1. || mod(V, 6.) < 1.) c *= .93;
  } else if (id == 10) {  // bark
    float k = vn(vec2(vU.x * 9. + seed, vU.y * 2.2));
    c *= k < .35 ? .74 : k < .6 ? .92 : k < .85 ? 1.04 : 1.2;
  } else if (id == 11) {  // rock
    float k = fbm(vU * 2.4 + seed * 11.);
    c *= k < .42 ? .86 : k < .6 ? 1. : 1.1;
    if (h21(vec2(U, V) + seed * 50.) > .965) c *= .8;
  } else if (id == 12) {  // cloth
    float k = vn(vU * vec2(3., 2.) + seed * 5.);
    c *= k < .35 ? .88 : k < .7 ? 1. : 1.08;
  } else if (id == 13) {  // convex roof tile columns
    float r = mod(U, 8.);
    c *= r < 1. ? .5 : r < 3. ? .95 : r < 5. ? 1.28 : r < 7. ? .86 : .62;
    float w = floor(V / 6.);
    if (mod(V, 6.) < 1.) c *= .72;
    c *= tone(h21(vec2(floor(U / 8.), w + seed)));
  } else if (id == 14) {  // hazard stripes
    c = mod(V + floor(U * .5), 8.) < 4. ? c : c * .35;
  } else if (id == 16) {  // snow
    float k = fbm(vU * .9 + seed);
    c *= k < .4 ? .95 : k < .65 ? 1. : 1.03;
  } else if (id == 18) {  // stocked shelves
    float shelf = mod(V, 11.), cx = floor(U / 4.), cy = floor(V / 11.);
    float k = h21(vec2(cx, cy + seed * 30.));
    float hgt = 5. + floor(h21(vec2(cx + 9., cy)) * 4.);
    vec3 a = k < .16   ? vec3(.86, .3, .26)
             : k < .3  ? vec3(.95, .74, .28)
             : k < .45 ? vec3(.3, .62, .44)
             : k < .6  ? vec3(.3, .5, .78)
             : k < .74 ? vec3(.93, .9, .82)
             : k < .87 ? vec3(.9, .52, .66)
                       : vec3(.55, .4, .7);
    if (shelf < 2.)
      c = vec3(.8, .84, .84);
    else if (shelf < 2. + hgt && mod(U, 4.) > 0.)
      c = a * (mod(U, 4.) < 2. ? 1.08 : .92);
    else
      c = vec3(.36, .4, .46);
  } else if (id == 19) {  // thatch
    float k = vn(vec2(vU.x * 14. + seed, vU.y * 3.));
    c *= k < .3 ? .78 : k < .6 ? .94 : k < .85 ? 1.06 : 1.2;
    if (mod(V, 7.) < 1.) c *= .8;
  } else if (id == 20) {  // wall tile
    float a = floor(U / 10.), b = floor(V / 12.);
    if (mod(U, 10.) < 1. || mod(V, 12.) < 1.)
      c *= .62;
    else
      c *= .97 + .06 * h21(vec2(a, b) + seed);
  } else if (id == 22) {  // snow lying on convex tile columns; bare tile shows through near the eave (v = 0)
    float col = floor(U / 7.), q = mod(U, 7.),
          cov = fbm(vU * vec2(.75, 1.1) + seed * 19.) * .75 + h21(vec2(col, seed * 7.)) * .16 +
                smoothstep(.05, 1., vU.y) * .34;
    if (cov > .58) {
      c = vec3(.890, .914, .945);
      c *= q < 1. ? .86 : q < 2. ? .94 : q < 5. ? 1. : .965;
      if (cov < .625) c *= .86;
      if (vn(vU * 2.3 + seed * 5.) > .72) c *= .965;
    } else {
      c *= q < 1. ? .5 : q < 3. ? .95 : q < 5. ? 1.3 : q < 6. ? .9 : .62;
      if (mod(V, 6.) < 1.) c *= .74;
    }
  } else if (id == 23) {  // rubble set in clay
    float row = floor(vU.y / .235 + .35 * vn(vec2(vU.x * 1.3, 4. + seed)));
    vec2 st = vec2(vU.x / .37 + .5 * mod(row, 2.) + .3 * h21(vec2(row, 2.)),
                   vU.y / .235 + .35 * vn(vec2(vU.x * 1.3, 4. + seed)));
    vec2 j = abs(fract(st) - .5);
    float rim = max(j.x * 1.02, j.y * 1.1) + (vn(vU * 9.) - .5) * .16;
    float k = h21(floor(st) + seed * 9.);
    c = rim > .40 ? c * vec3(.80, .74, .68)
                  : (k < .3    ? vec3(.478, .482, .514)
                     : k < .6  ? vec3(.549, .541, .557)
                     : k < .85 ? vec3(.604, .588, .580)
                               : vec3(.533, .478, .455)) *
                        (fract(st.y) > .62 ? 1.1 : 1.);
  } else if (id == 21) {  // animated screen
    float k = h21(vec2(floor(U / 3.), floor(V / 2.) + floor(uTime * 6.) * 17.));
    c *= .75 + .6 * k;
  }
  emit(c, emi, N, uClass, sunVis(vW, N), cav, gloss, uId);
}

//// DEPTH_FS
out vec4 o;
void main() {
  o = vec4(1.);
}

//// MESH_DEPTH_VS
in vec3 position;
#ifdef RIG
in float bone;
uniform mat4 uBones[RIG];
#endif
void main() {
#ifdef RIG
  gl_Position = uLVP * (uBones[int(bone + .5)] * vec4(position, 1.));
#else
  gl_Position = uLVP * vec4(position, 1.);
#endif
}

//// TERRAIN_VS
in vec3 position, normal;
out vec3 vN, vW;
void main() {
  vN = normal;
  vW = position;
  gl_Position = uVP * vec4(position.x, position.y * uFlip.x + uFlip.y, position.z, 1.);
}

//// TERRAIN_FS
in vec3 vN, vW;
uniform sampler2D uGA, uGD;
uniform float uHalf;
#use SUNVIS
#use GOUT
void main() {
  if (uFlip.x < 0. && vW.y < uFlip.y * .5 + .02) discard;
  vec2 q = vW.xz / (2. * uHalf) + .5;
  vec4 a = texture(uGA, q), d = texture(uGD, q);
  vec3 N = normalize(vN);
  emit(a.rgb, 0., N, a.a > .25 ? .5 : 0., sunVis(vW, N), d.a, d.g, 0.);
}

//// BAKE_VS
in vec3 position;
out vec2 vP;
uniform float uHalf;
void main() {
  vP = position.xy * uHalf;
  gl_Position = vec4(position.xy, 0., 1.);
}

//// BAKE_FS
// Control map in, painted albedo and scatter data out. The recipe supplies the body of surface().
in vec2 vP;
uniform sampler2D uCtl;
uniform float uHalf;
layout(location = 0) out vec4 a0;  // painted albedo, grass density
layout(location = 1) out vec4 a1;  // grass height, gloss, tuft type, cavity
layout(location = 2) out vec4 a2;  // tuft tint
#use NOISE
struct S {
  vec3 c;  // albedo, sRGB
  float grass, tall, gloss, kind, cav;
  vec3 g;  // tint of the tufts; negative takes c
};
// Ready-made painted ground: dir runs along the road, a, b, c go from dark to light.
vec3 asphalt(vec2 p, vec2 dir, vec3 a, vec3 b, vec3 c) {
  float k = stroke(p, dir, 3.4, .42) * .42 + fbm(p * .45) * .58;
  vec3 r = P3(k * 1.2 - .1, a, b, c);
  float s = h21(p * 14.);
  if (s > .994)
    r *= 1.1;
  else if (s < .006)
    r *= .9;
  return r;
}
vec3 dirt(vec2 p, vec2 dir, vec3 a, vec3 b, vec3 c) {
  float k = stroke(p, dir, 1.5, .26) * .5 + fbm(p * .9) * .5;
  vec3 r = P3(k, a, b, c);
  float s = h21(p * 13.);
  if (s > .985)
    r *= 1.13;
  else if (s < .015)
    r *= .87;
  return r;
}
vec3 snowy(vec2 p, vec3 a, vec3 b, vec3 c) {
  float k = fbm(p * .55) * .7 + vn(p * 2.1) * .3;
  return P3(k * 1.25 - .1, a, b, c);
}
#helpers
void surface(vec2 p, vec4 k, inout S s) {
#surface
}
void main() {
  S s = S(vec3(.5), 0., .5, 0., 0., 1., vec3(-1.));
  surface(vP, texture(uCtl, vP / (2. * uHalf) + .5), s);
  a0 = vec4(clamp(s.c, 0., 1.), s.grass);
  a1 = vec4(s.tall, s.gloss, s.kind, s.cav);
  a2 = vec4(s.g.r < 0. ? s.c : s.g, 1.);
}

//// GRASS_VS
// Scattered on the GPU: one jittered cell per instance, tinted from the ground below, snapped to whole pixels.
in vec3 position;
uniform sampler2D uGA, uGD, uGT, uHgt;
uniform float uHalf, uCells, uSpread;
flat out vec3 vT, vNr;
flat out float vS, vCv;
out vec2 vU;
#use NOISE
#use SUNVIS
void main() {
  float id = float(gl_InstanceID);
  vec2 cell = vec2(mod(id, uCells), floor(id / uCells));
  vec2 j = h22(cell), p = (cell + j) / uCells * 2. * uSpread - uSpread;
  vec2 q = p / (2. * uHalf) + .5;
  vec4 a = texture(uGA, q), d = texture(uGD, q);
  float r = h21(cell + 7.);
  if (r > a.a || any(greaterThan(abs(p), vec2(uHalf * .985)))) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec4 hh = texture(uHgt, q);
  vec3 N = normalize(vec3(hh.y, 1., hh.z));
  vec3 W = vec3(p.x, hh.x, p.y);
  float r2 = h21(cell + 19.), r3 = h21(cell + 43.);
  float row = clamp(floor(d.r * 3.99 + (r2 - .5) * .9), 0., 3.);
  if (d.b > .5) row += 4.;
  float var = floor(r3 * 8.);
  vec4 c = uVP * vec4(W, 1.);
  vec2 px = floor((c.xy * .5 + .5) * uRes);
  float wind = vn(p * .22 + vec2(-uTime * .55, uTime * .2)) * 2. - .6, amp = (.6 + row * .55) * uWind;
  float sh = floor(wind * amp + r2 * .9);
  vec2 off = vec2((position.x - .5) * 16. + sh * position.y, position.y * 16.);
  c.xy = (px + off) / uRes * 2. - 1.;
  c.z -= off.y / (uPpm * uCosP) * uSinP / uRange;
  gl_Position = c;
  vU = vec2((var + position.x) * 16., (row + position.y) * 16.);
  float v = r2 < .2 ? -.035 : r2 < .75 ? 0. : .03;
  vec3 g = texture(uGT, q).rgb;
  vT = g * (1. + v * 1.4) + vec3(.3, .26, -.1) * v * .3;
  vNr = N;
  vS = sunVis(W + vec3(0., .12, 0.), N);
  vCv = d.a;
}

//// GRASS_FS
flat in vec3 vT, vNr;
flat in float vS, vCv;
in vec2 vU;
uniform sampler2D uTuft;
#use GOUT
void main() {
  vec4 t = texelFetch(uTuft, ivec2(vU), 0);
  if (t.a < .5) discard;
  vec3 c = vT * (t.r * 1.6 + .24);
  c = mix(c, vec3(c.r * 1.1 + .05, c.g * 1.06 + .035, c.b * .9), t.g);
  emit(c, 0., vNr, .5, vS, vCv, 0., 0.);
}

//// CARD_VS
// Sprite cards: one texel is one pixel, anchored in the world, lit once per card.
in vec3 position;
in vec3 iPos, iNrm, iTint;
in vec4 iRect, iMisc;  // misc: pivotY, sway, class, emissive
uniform sampler2D uAtlas;
uniform float uBias;
flat out vec3 vT, vNr;
flat out vec2 vSE;
flat out float vCl;
out vec2 vU;
#use NOISE
#use SUNVIS
void main() {
  vec4 c = uVP * vec4(iPos.x, iPos.y * uFlip.x + uFlip.y, iPos.z, 1.);
  vec2 px = floor((c.xy * .5 + .5) * uRes), sz = iRect.zw;
  float wind = vn(iPos.xz * .25 + vec2(-uTime * .55, uTime * .2)) * 2. - .6;
  float sh = floor(wind * iMisc.y * uWind + .5);
  vec2 off = vec2(position.x * sz.x - floor(sz.x * .5) + sh * (iMisc.x > .01 ? 1. : position.y),
                  position.y * sz.y - floor(iMisc.x * sz.y));
  off.y *= uFlip.x;
  c.xy = (px + off) / uRes * 2. - 1.;
  c.z -= (off.y / (uPpm * uCosP) * uSinP + uBias) / uRange;
  gl_Position = c;
  vU = iRect.xy + position.xy * sz;
  vT = iTint;
  vNr = iNrm;
  // four wide taps: a clump is lit in steps, not on or off
  vec3 sp = iPos + uSun * .3 + vec3(0., sz.y * .4 * (1. - iMisc.x) / (uPpm * uCosP), 0.);
  float sv = sunVis(sp, iNrm) * .4 + (sunVis(sp + vec3(.32, .1, 0.), iNrm) + sunVis(sp + vec3(-.2, .1, .27), iNrm) +
                                      sunVis(sp + vec3(-.2, .1, -.27), iNrm)) *
                                         .2;
  vSE = vec2(floor(sv * 4. + .5) / 4., iMisc.w);
  vCl = iMisc.z;
}

//// CARD_FS
flat in vec3 vT, vNr;
flat in vec2 vSE;
flat in float vCl;
in vec2 vU;
uniform sampler2D uAtlas;
#use GOUT
void main() {
  vec4 t = texelFetch(uAtlas, ivec2(vU), 0);
  if (t.a < .25) discard;
  vec3 c = t.a < .75 ? vT * (t.r * 2.) : t.rgb;
  emit(c, vSE.y * (t.a < .75 ? 0. : 1.), vNr, vCl, vSE.x, 1., 0., 0.);
}

//// CARD_DEPTH_VS
in vec3 position;
in vec3 iPos;
in vec4 iRect, iMisc;
uniform vec3 uLR, uLU;
out vec2 vU;
void main() {
  vec2 sz = iRect.zw, o = vec2(position.x * sz.x - sz.x * .5, position.y * sz.y - iMisc.x * sz.y) / uPpm;
  gl_Position = uLVP * vec4(iPos + uLR * o.x + uLU * o.y, 1.);
  vU = iRect.xy + position.xy * sz;
}

//// CARD_DEPTH_FS
in vec2 vU;
uniform sampler2D uAtlas;
out vec4 o;
void main() {
  if (texelFetch(uAtlas, ivec2(vU), 0).a < .25) discard;
  o = vec4(1.);
}

//// QUAD_VS
in vec3 position;
void main() {
  gl_Position = vec4(position.xy, 0., 1.);
}

//// GREAD
// G-buffer access: zAt is the depth of a pixel in metres, wAt its world position.
uniform sampler2D g0, g1, g2, gd;
float zAt(ivec2 p) {
  return (texelFetch(gd, clamp(p, ivec2(0), ivec2(uRes) - 1), 0).r * 2. - 1.) * uRange;
}
vec3 wAt(ivec2 p, float z) {
  vec3 w = uT + uR * ((float(p.x) + .5 - uRes.x * .5) / uPpm) + uU * ((float(p.y) + .5 - uRes.y * .5) / uPpm) + uD * z;
  w.y = (w.y - uFlip.y) * uFlip.x;
  return w;
}
vec3 lin(vec3 c) {
  return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c));
}
vec3 srgb(vec3 c) {
  c = max(c, 0.);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
}

//// LIGHT_FS
#use GREAD
#use NOISE
#use SUNVIS
uniform vec3 uSunCol, uSky, uGround, uFog, uBack;
uniform vec4 uFogP;  // ground mist density, height, start; aerial perspective strength
uniform int uNL;     // position and radius, colour, box min, box max
uniform vec4 uLP[MAX_LIGHTS], uLC[MAX_LIGHTS], uLA[MAX_LIGHTS], uLB[MAX_LIGHTS];
uniform vec4 uRay;
uniform vec3 uRayCol, uFill;
uniform float uAO, uWrap;
out vec4 o;
const ivec2 K[18] = ivec2[18](ivec2(3, 0), ivec2(-3, 0), ivec2(2, 3), ivec2(-2, 3), ivec2(2, -3), ivec2(-2, -3),
                              ivec2(8, 0), ivec2(-8, 0), ivec2(4, 7), ivec2(-4, 7), ivec2(4, -7), ivec2(-4, -7),
                              ivec2(15, 4), ivec2(-15, 4), ivec2(0, 15), ivec2(15, -5), ivec2(-15, -5), ivec2(0, -15));
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float dz = texelFetch(gd, p, 0).r;
  if (dz >= .9999) {
    o = vec4(uBack, 0.);
    return;
  }
  vec4 a = texelFetch(g0, p, 0), n = texelFetch(g1, p, 0), m = texelFetch(g2, p, 0);
  vec3 N = normalize(n.xyz * 2. - 1.);
  float z = (dz * 2. - 1.) * uRange;
  vec3 P = wAt(p, z);
  bool fol = n.a > .25 && n.a < .75;
  float ao = 1.;
  if (!fol) {
    float s = 0.;
    ivec2 last = textureSize(gd, 0) - 1;
    for (int i = 0; i < 18; i++) {
      ivec2 q = clamp(p + K[i], ivec2(0), last);
      vec3 v = wAt(q, zAt(q)) - P;
      float l = length(v) + 1e-4;
      s += max(dot(v, N) / l - .12, 0.) * smoothstep(.9, .05, l);
    }
    ao = 1. - clamp(s / 18. * 2.6, 0., 1.) * uAO;
    ao = floor(ao * 5. + .5) / 5.;
  }
  ao *= m.g;
  float nl = dot(N, uSun), w = fol ? uWrap : 0.;
  nl = (nl + w) / (1. + w);
  float band = nl > .62 ? 1. : nl > .32 ? .78 : nl > .08 ? .45 : 0.;
  vec3 L = mix(uGround, uSky, N.y * .5 + .5) * ao + uSunCol * band * m.r;
  // fill light linked to actors only
  if (n.a > .75) L += uFill * (.45 + .55 * step(.1, dot(N, normalize(uU * .7 - uR * .5 - uD * .5))));
  // torn band edges
  float brush = (vn(vec2(P.x + P.y * .7, P.z - P.y * .4) * 2.6) - .5) * .9 +
                (vn(vec2(P.x - P.y * .3, P.z + P.y * .9) * 7.) - .5) * .5;
  for (int i = 0; i < uNL; i++) {
    vec3 v = uLP[i].xyz - P;
    float r = uLP[i].w, l = length(v);
    if (l > r) continue;
    if (any(lessThan(P, uLA[i].xyz - .02)) || any(greaterThan(P, uLB[i].xyz + .02))) continue;
    float f = 1. - l / r;
    f *= f;
    float k = clamp(dot(N, v / l) * .7 + .3, 0., 1.);
    if (fol) k = .75;
    if (n.a > .75) k = .35 + .65 * k;
    f = max(floor(sqrt(f * k) * 11. + .3 + brush), 0.) / 11.;
    L += uLC[i].rgb * f * f * mix(1., ao, .5);
  }
  vec3 c = lin(a.rgb) * mix(L, vec3(.2), min(a.a, 1.) * .8) + lin(a.rgb) * a.a * 1.9;
  if (uRay.x > 0. && uFlip.x > 0.) {
    float s = 0.;
    for (int i = 0; i < 14; i++) {
      float t = (float(i) + .5) * uRay.y / 14.;
      vec3 Q = P - uD * t;
      if (Q.y < uRay.z) s += sunVis(Q, vec3(0.));
    }
    s = floor(s / 14. * 6. + .2) / 6.;
    c += uRayCol * s * uRay.x;
  }
  float fh = exp(-max(P.y - uFogP.y, 0.) * 1.1), far = smoothstep(0., 1., (dot(P - uT, uD) + uFogP.z) / 26.);
  float fn = .55 + .45 * vn(P.xz * .16 + vec2(uTime * .05, 0.));
  // depth alone would draw a ruler-straight line across level ground at every step
  float drift = (vn(vec2(P.x + P.y * .6, P.z - P.y * .6) * .45) - .5) * 2.6 + brush * .5;
  float air = uFogP.w * smoothstep(1., 9.5, dot(P - uT, uD) + drift);
  float fg = 1. - (1. - clamp(uFogP.x * fh * fn * far, 0., 1.)) * (1. - air);
  fg = floor(sqrt(fg) * 14. + .5) / 14.;  // steps of the root look even, also on a dark wall
  c = mix(c, uFog, fg * fg * (1. - min(a.a, 1.) * .6));
  o = vec4(c, 1.);
}

//// MIRROR_FS
// Planar reflection: the mirrored scene was drawn with the same camera, so its pixel sits at the same place.
// Roughness smears it along the screen vertical, more so the higher the reflected point is.
#use GREAD
#use NOISE
uniform sampler2D uLit, uMir, uMirZ;
uniform vec3 uSkyRef;
uniform vec4 uWet;  // strength, blur, ripple, plane height
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(uLit, p, 0).rgb;
  float dz = texelFetch(gd, p, 0).r;
  vec4 m = texelFetch(g2, p, 0);
  vec3 P = wAt(p, (dz * 2. - 1.) * uRange);
  if (dz >= .9999 || m.b < .03 || abs(P.y - uWet.w) > .13) {
    o = vec4(c, 1.);
    return;
  }
  float g = m.b, rough = (1. - g) * uWet.y;
  vec2 w = 1.414 * vec2(dot(P.xz, uR.xz), dot(P.xz, -uD.xz) / uCosP * 3.4);  // ripples stay level on screen at any yaw
  float jx = floor((vn(w * .8 + vec2(uTime * .35, uTime * .8)) - .5) * 2.4 * uWet.z + .5);
  ivec2 q = p + ivec2(int(jx), 0), mx = ivec2(uRes) - 1;
  float mz = texelFetch(uMirZ, clamp(q, ivec2(0), mx), 0).r;
  float h = mz >= .9999 ? 2.5 : abs(wAt(q, (mz * 2. - 1.) * uRange).y - uWet.w);
  float span = rough * (3. + h * 7.);
  vec3 acc = vec3(0.);
  float ws = 0.;
  for (int i = -5; i <= 5; i++) {
    float k = 1. - abs(float(i)) / 6.;
    vec4 t = texelFetch(uMir, clamp(q + ivec2(0, int(floor(float(i) * span * .36 + .5))), ivec2(0), mx), 0);
    acc += mix(uSkyRef, t.rgb, t.a) * k;
    ws += k;
  }
  acc /= ws;
  float keep = smoothstep(.04, .85, g);
  float chop = vn(w * vec2(.5, 1.6) + vec2(0., uTime * .9));
  acc *= 1. - .22 * uWet.z * step(.66, chop);
  o = vec4(mix(c, c * .5 + acc * uWet.x, keep), 1.);
}

//// BLUR_FS
uniform sampler2D uTex;
uniform vec2 uDir;
uniform float uThr;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), mx = ivec2(uRes) - 1;
  vec3 s = vec3(0.);
  float w = 0.;
  for (int i = -14; i <= 14; i++) {
    float k = exp(-float(i * i) / 58.);
    vec3 c = texelFetch(uTex, clamp(p + ivec2(uDir * float(i)), ivec2(0), mx), 0).rgb;
    s += (uThr > 0. ? max(c - uThr, 0.) : c) * k;
    w += k;
  }
  o = vec4(s / w, 1.);
}

//// POST_FS
#use GREAD
uniform sampler2D uLit, uBloom, uLut;
uniform float uBloomK, uLutOn, uDither, uOutline;
uniform vec3 uGain, uLift;
uniform float uSat, uGamma;
uniform int uView;
out vec4 o;
float bayer(ivec2 p) {
  int x = p.x & 3, y = p.y & 3;
  int b = ((x ^ y) & 1) * 8 + (y & 1) * 4 + (((x ^ y) >> 1) & 1) * 2 + ((y >> 1) & 1);
  return (float(b) + .5) / 16. - .5;
}
vec3 lut(vec3 c) {
  vec3 q = floor(clamp(c, 0., 1.) * 31. + .5);
  return texelFetch(uLut, ivec2(int(q.r + q.b * 32.), int(q.g)), 0).rgb;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(g0, p, 0), n = texelFetch(g1, p, 0), m = texelFetch(g2, p, 0);
  if (uView == 1) {
    vec3 N = normalize(n.xyz * 2. - 1.);
    float k = texelFetch(gd, p, 0).r >= .9999 ? .93 : .34 + .5 * max(dot(N, uSun), 0.) * mix(.35, 1., m.r) + .16 * N.y;
    o = vec4(vec3(k) * vec3(1., .985, .96), 1.);
    return;
  }
  if (uView == 2) {
    o = vec4(a.rgb, 1.);
    return;
  }
  // actor ids, for measuring
  if (uView == 5) {
    o = vec4(n.a > .9 ? m.a : 0., 0., 0., 1.);
    return;
  }
  vec3 c = texelFetch(uLit, p, 0).rgb;
  if (uView == 3) {
    vec3 al = max(lin(a.rgb), .02);
    o = vec4(srgb(c / al * .42), 1.);
    return;
  }
  if (uView == 4) {
    float d = texelFetch(gd, p, 0).r;
    o = vec4(vec3(1. - clamp((d - .5) * 3.2 + .5, 0., 1.)), 1.);
    return;
  }
  c += texelFetch(uBloom, p, 0).rgb * uBloomK;
  if (uOutline > 0. && n.a < .9) {
    float z = zAt(p), e = 0.;
    for (int i = 0; i < 4; i++) {
      ivec2 q = p + ivec2(i == 0 ? 1 : i == 1 ? -1 : 0, i == 2 ? 1 : i == 3 ? -1 : 0);
      if (texelFetch(g1, q, 0).a > .9 && zAt(q) < z - .05) e = 1.;
    }
    c *= 1. - e * uOutline;
  }
  c = c / (1. + max(c - .75, 0.) * .55);
  c = srgb(c);
  c = pow(max(c * uGain + uLift * (1. - c), 0.), vec3(uGamma));
  c = mix(vec3(dot(c, vec3(.299, .587, .114))), c, uSat);
  if (uLutOn > .5) c = lut(c + bayer(p) * uDither);
  o = vec4(c, 1.);
}

//// FX_VS
// Forward effects over the lit buffer, depth-tested by hand against the G-buffer.
in vec3 position;
in vec3 iPos;
in vec4 iRect, iTint, iMisc;  // misc: pivotY, additive, scale, -
flat out vec4 vT;
flat out float vA;
out vec2 vU;
void main() {
  vec4 c = uVP * vec4(iPos, 1.);
  vec2 px = floor((c.xy * .5 + .5) * uRes), sz = iRect.zw * iMisc.z;
  vec2 off = vec2(position.x * sz.x - floor(sz.x * .5), position.y * sz.y - floor(iMisc.x * sz.y));
  c.xy = (px + off) / uRes * 2. - 1.;
  gl_Position = c;
  vU = iRect.xy + position.xy * iRect.zw;
  vT = iTint;
  vA = iMisc.y;
}

//// FX_FS
flat in vec4 vT;
flat in float vA;
in vec2 vU;
uniform sampler2D uAtlas, gd;
out vec4 o;
void main() {
  vec4 t = texelFetch(uAtlas, ivec2(vU), 0);
  if (t.a < .25) discard;
  if (gl_FragCoord.z > texelFetch(gd, ivec2(gl_FragCoord.xy), 0).r + .0005) discard;
  vec3 c = t.a < .75 ? vT.rgb * t.r * 2. : vT.rgb * t.rgb;
  o = vec4(c * vT.a, vT.a * (1. - vA));
}

//// GLASS_VS
in vec3 position;
in vec2 uv;
in vec4 color;
out vec2 vU;
out vec4 vC;
void main() {
  vU = uv;
  vC = color;
  gl_Position = uVP * vec4(position, 1.);
}

//// GLASS_FS
in vec2 vU;
in vec4 vC;
uniform sampler2D gd;
uniform float uMode;
out vec4 o;
void main() {
  if (gl_FragCoord.z > texelFetch(gd, ivec2(gl_FragCoord.xy), 0).r + .0004) discard;
  float a = vC.a;
  if (uMode < .5) {
    float s = mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y) * .5 + 900., 96.);
    a *= s < 10. ? 2.4 : (s > 15. && s < 19.) ? 1.9 : 1.;
  } else
    a *= floor((1. - vU.y) * 5. + .5) / 5.;
  o = vec4(vC.rgb * a, a * (1. - step(.5, uMode)));
}
