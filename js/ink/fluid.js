// Stable fluids on the GPU (Stam 1999, "Stable Fluids"), written for WebGL 1 and 2.
// Per frame: curl -> vorticity confinement -> divergence -> Jacobi pressure solve -> gradient
// subtraction (makes the velocity field divergence-free) -> semi-Lagrangian advection of velocity
// and of the dye. Dye has two channels: neutral ink (r) and accent ink (g). A text mask keeps
// the hero title "inked", so stirring drags ink off the letters.

const BASE_VS = `
precision highp float;
attribute vec2 aPos;
uniform vec2 texel;
varying vec2 vUv, vL, vR, vT, vB;
void main() {
  vUv = aPos * 0.5 + 0.5;
  vL = vUv - vec2(texel.x, 0.0); vR = vUv + vec2(texel.x, 0.0);
  vT = vUv + vec2(0.0, texel.y); vB = vUv - vec2(0.0, texel.y);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS = {
  clear: `precision mediump float; varying vec2 vUv; uniform sampler2D uTex; uniform float value;
    void main() { gl_FragColor = value * texture2D(uTex, vUv); }`,

  splat: `precision highp float; varying vec2 vUv; uniform sampler2D uTarget; uniform float aspect, radius; uniform vec3 color; uniform vec2 point;
    void main() {
      vec2 p = vUv - point; p.x *= aspect;
      gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + exp(-dot(p, p) / radius) * color, 1.0);
    }`,

  force: `precision highp float; varying vec2 vUv; uniform sampler2D uVelocity; uniform vec2 uForce;
    void main() { gl_FragColor = vec4(texture2D(uVelocity, vUv).xy + uForce, 0.0, 1.0); }`,

  advect: `precision highp float; varying vec2 vUv; uniform sampler2D uVelocity, uSource; uniform vec2 texel, srcTexel; uniform float dt, dissipation;
    vec4 bilerp(sampler2D s, vec2 uv, vec2 ts) {
      vec2 st = uv / ts - 0.5; vec2 i = floor(st); vec2 f = fract(st);
      vec4 a = texture2D(s, (i + vec2(0.5, 0.5)) * ts), b = texture2D(s, (i + vec2(1.5, 0.5)) * ts);
      vec4 c = texture2D(s, (i + vec2(0.5, 1.5)) * ts), d = texture2D(s, (i + vec2(1.5, 1.5)) * ts);
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    void main() {
    #ifdef MANUAL_FILTERING
      vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texel).xy * texel;
      vec4 r = bilerp(uSource, coord, srcTexel);
    #else
      vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texel;
      vec4 r = texture2D(uSource, coord);
    #endif
      gl_FragColor = r / (1.0 + dissipation * dt);
    }`,

  divergence: `precision mediump float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uVelocity;
    void main() {
      float L = texture2D(uVelocity, vL).x, R = texture2D(uVelocity, vR).x;
      float T = texture2D(uVelocity, vT).y, B = texture2D(uVelocity, vB).y;
      vec2 C = texture2D(uVelocity, vUv).xy;
      if (vL.x < 0.0) L = -C.x; if (vR.x > 1.0) R = -C.x;     // reflective walls
      if (vT.y > 1.0) T = -C.y; if (vB.y < 0.0) B = -C.y;
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
    }`,

  curl: `precision mediump float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uVelocity;
    void main() {
      float L = texture2D(uVelocity, vL).y, R = texture2D(uVelocity, vR).y;
      float T = texture2D(uVelocity, vT).x, B = texture2D(uVelocity, vB).x;
      gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
    }`,

  vorticity: `precision highp float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uVelocity, uCurl; uniform float curl, dt;
    void main() {
      float L = texture2D(uCurl, vL).x, R = texture2D(uCurl, vR).x, T = texture2D(uCurl, vT).x, B = texture2D(uCurl, vB).x;
      float C = texture2D(uCurl, vUv).x;
      vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
      f /= length(f) + 0.0001;
      f *= curl * C; f.y *= -1.0;
      vec2 v = texture2D(uVelocity, vUv).xy + f * dt;
      gl_FragColor = vec4(clamp(v, -1000.0, 1000.0), 0.0, 1.0);
    }`,

  pressure: `precision mediump float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uPressure, uDivergence;
    void main() {
      float L = texture2D(uPressure, vL).x, R = texture2D(uPressure, vR).x, T = texture2D(uPressure, vT).x, B = texture2D(uPressure, vB).x;
      gl_FragColor = vec4((L + R + B + T - texture2D(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
    }`,

  gradient: `precision mediump float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uPressure, uVelocity;
    void main() {
      float L = texture2D(uPressure, vL).x, R = texture2D(uPressure, vR).x, T = texture2D(uPressure, vT).x, B = texture2D(uPressure, vB).x;
      gl_FragColor = vec4(texture2D(uVelocity, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
    }`,

  // Keep the title inked: dye.r is raised to the mask wherever the letters are.
  emit: `precision highp float; varying vec2 vUv; uniform sampler2D uDye, uMask; uniform float strength;
    void main() {
      vec4 d = texture2D(uDye, vUv);
      d.r = max(d.r, texture2D(uMask, vUv).a * strength);
      gl_FragColor = d;
    }`,

  // Ink on paper: density -> colour, with soft shading from the density gradient.
  display: `precision highp float; varying vec2 vUv, vL, vR, vT, vB; uniform sampler2D uDye, uMask; uniform vec3 bg, ink, accent; uniform float shade, maskOn;
    float dens(vec2 uv) { vec3 c = texture2D(uDye, uv).rgb; return c.r + c.g; }
    void main() {
      vec3 d = texture2D(uDye, vUv).rgb;
      float a = 1.0 - exp(-d.r * 2.2);
      float b = 1.0 - exp(-d.g * 2.0);
      vec3 n = normalize(vec3(dens(vR) - dens(vL), dens(vT) - dens(vB), 0.06));
      float light = clamp(dot(n, normalize(vec3(-0.4, 0.5, 1.0))), 0.0, 1.0);
      vec3 c = mix(bg, ink, a * 0.94);
      c = mix(c, accent, b * 0.9);
      c += (light - 0.85) * shade * (a + b) * 0.35;
      c = mix(c, ink, maskOn * texture2D(uMask, vUv).a);   // the letters themselves stay crisp
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export function createInk(canvas, { dyeRes = 1024, simRes = 128 } = {}) {
  const params = { alpha: false, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' };
  let gl = canvas.getContext('webgl2', params);
  const isGL2 = !!gl;
  if (!gl) gl = canvas.getContext('webgl', params) || canvas.getContext('experimental-webgl', params);
  if (!gl) return null;

  // Render-to-texture formats: half float where possible.
  let halfType, internal, linear;
  if (isGL2) {
    if (!gl.getExtension('EXT_color_buffer_float')) return null;
    linear = !!gl.getExtension('OES_texture_float_linear') || true;   // half-float linear filtering is core in WebGL 2
    halfType = gl.HALF_FLOAT; internal = gl.RGBA16F;
  } else {
    const hf = gl.getExtension('OES_texture_half_float');
    if (!hf) return null;
    linear = !!gl.getExtension('OES_texture_half_float_linear');
    halfType = hf.HALF_FLOAT_OES; internal = gl.RGBA;
  }

  /* ---------- Programs ---------- */
  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  const vs = compile(gl.VERTEX_SHADER, BASE_VS);
  function program(fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, (linear ? '' : '#define MANUAL_FILTERING\n') + fsSrc));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }
  let P;
  try { P = Object.fromEntries(Object.entries(FS).map(([k, src]) => [k, program(src)])); }
  catch (e) { console.warn('ink: shader error', e); return null; }

  // Full-screen quad
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  /* ---------- Framebuffers ---------- */
  function fbo(w, h) {
    gl.activeTexture(gl.TEXTURE0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, halfType, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('ink: framebuffer incomplete');
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fb, w, h, tx: 1 / w, ty: 1 / h, attach(unit) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); return unit; } };
  }
  const double = (w, h) => {
    let a = fbo(w, h), b = fbo(w, h);
    return { get read() { return a; }, get write() { return b; }, swap() { [a, b] = [b, a]; }, w, h, tx: 1 / w, ty: 1 / h };
  };
  const res = (r) => {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const aspect = W > H ? W / H : H / W;
    const lo = Math.round(r), hi = Math.round(r * aspect);
    return W > H ? [hi, lo] : [lo, hi];
  };

  let velocity, dye, pressure, divergence, curlFbo;
  const maskTex = gl.createTexture();
  let hasMask = false;

  function size() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width === w && canvas.height === h && velocity) return false;
    canvas.width = w; canvas.height = h;
    const [sw, sh] = res(simRes), [dw, dh] = res(dyeRes);
    velocity = double(sw, sh); pressure = double(sw, sh);
    divergence = fbo(sw, sh); curlFbo = fbo(sw, sh);
    dye = double(dw, dh);
    return true;
  }
  try { size(); } catch (e) { console.warn(e); return null; }

  function blit(target) {
    if (target) { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb); }
    else { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  }
  const use = (prog, texel) => { gl.useProgram(prog.p); if (texel && prog.u.texel) gl.uniform2f(prog.u.texel, texel[0], texel[1]); return prog.u; };

  // Calm by default: currents die out within a couple of seconds and stray ink fades,
  // so the title stays legible and the page never fills with smoke.
  const cfg = { curl: 12, pressureIters: 20, velDiss: 1.4, dyeDiss: 2.0, pressureKeep: 0.8, maskStrength: 0.5 };
  const colors = { bg: [0.024, 0.027, 0.043], ink: [0.93, 0.94, 0.96], accent: [0.49, 0.94, 0.84], shade: 1 };

  /* ---------- Public API ---------- */
  const aspect = () => canvas.width / canvas.height;

  function splat(x, y, dx, dy, color, radius = 0.0022) {
    // x, y in uv (0..1, y up); dx, dy force in uv/s
    let u = use(P.splat, [velocity.tx, velocity.ty]);
    gl.uniform1i(u.uTarget, velocity.read.attach(0));
    gl.uniform1f(u.aspect, aspect());
    gl.uniform2f(u.point, x, y);
    gl.uniform3f(u.color, dx, dy, 0);
    gl.uniform1f(u.radius, radius * (aspect() > 1 ? aspect() : 1));
    blit(velocity.write); velocity.swap();
    if (color) {
      u = use(P.splat, [dye.tx, dye.ty]);
      gl.uniform1i(u.uTarget, dye.read.attach(0));
      gl.uniform3f(u.color, color[0], color[1], color[2] || 0);
      blit(dye.write); dye.swap();
    }
  }

  function setMask(src) {
    if (!src) { hasMask = false; return; }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    hasMask = true;
  }

  let pendingForce = [0, 0];
  const push = (fx, fy) => { pendingForce[0] += fx; pendingForce[1] += fy; };

  function step(dt) {
    gl.disable(gl.BLEND);
    const vt = [velocity.tx, velocity.ty];
    let u;
    if (pendingForce[0] || pendingForce[1]) {
      u = use(P.force, vt);
      gl.uniform1i(u.uVelocity, velocity.read.attach(0));
      gl.uniform2f(u.uForce, pendingForce[0], pendingForce[1]);
      blit(velocity.write); velocity.swap();
      pendingForce = [0, 0];
    }
    u = use(P.curl, vt); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(curlFbo);
    u = use(P.vorticity, vt);
    gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uCurl, curlFbo.attach(1));
    gl.uniform1f(u.curl, cfg.curl); gl.uniform1f(u.dt, dt);
    blit(velocity.write); velocity.swap();
    u = use(P.divergence, vt); gl.uniform1i(u.uVelocity, velocity.read.attach(0)); blit(divergence);
    u = use(P.clear, vt); gl.uniform1i(u.uTex, pressure.read.attach(0)); gl.uniform1f(u.value, cfg.pressureKeep);
    blit(pressure.write); pressure.swap();
    u = use(P.pressure, vt); gl.uniform1i(u.uDivergence, divergence.attach(0));
    for (let i = 0; i < cfg.pressureIters; i++) { gl.uniform1i(u.uPressure, pressure.read.attach(1)); blit(pressure.write); pressure.swap(); }
    u = use(P.gradient, vt);
    gl.uniform1i(u.uPressure, pressure.read.attach(0)); gl.uniform1i(u.uVelocity, velocity.read.attach(1));
    blit(velocity.write); velocity.swap();
    // advect velocity
    u = use(P.advect, vt);
    gl.uniform2f(u.srcTexel, velocity.tx, velocity.ty);
    const vId = velocity.read.attach(0);
    gl.uniform1i(u.uVelocity, vId); gl.uniform1i(u.uSource, vId);
    gl.uniform1f(u.dt, dt); gl.uniform1f(u.dissipation, cfg.velDiss);
    blit(velocity.write); velocity.swap();
    // advect dye
    gl.uniform2f(u.srcTexel, dye.tx, dye.ty);
    gl.uniform1i(u.uVelocity, velocity.read.attach(0)); gl.uniform1i(u.uSource, dye.read.attach(1));
    gl.uniform1f(u.dissipation, cfg.dyeDiss);
    blit(dye.write); dye.swap();
    // re-ink the title
    if (hasMask) {
      u = use(P.emit, [dye.tx, dye.ty]);
      gl.uniform1i(u.uDye, dye.read.attach(0));
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex); gl.uniform1i(u.uMask, 1);
      gl.uniform1f(u.strength, cfg.maskStrength);
      blit(dye.write); dye.swap();
    }
  }

  function render() {
    const u = use(P.display, [dye.tx, dye.ty]);
    gl.uniform1i(u.uDye, dye.read.attach(0));
    gl.uniform3fv(u.bg, colors.bg); gl.uniform3fv(u.ink, colors.ink); gl.uniform3fv(u.accent, colors.accent);
    gl.uniform1f(u.shade, colors.shade);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskTex); gl.uniform1i(u.uMask, 1);
    gl.uniform1f(u.maskOn, hasMask ? 1 : 0);
    blit(null);
  }

  return {
    gl, cfg, colors, splat, setMask, push, step, render,
    resize: () => { try { return size(); } catch (e) { console.warn(e); return false; } },
    get simSize() { return [velocity.w, velocity.h]; },
    get dyeSize() { return [dye.w, dye.h]; },
  };
}
