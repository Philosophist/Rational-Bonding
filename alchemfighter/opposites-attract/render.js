// A small WebGL2 renderer: glowing lines and glowing dots, added together like light on black.
// Everything the level draws is one of those two, so the same code works on phones and in VR.
// Units are nanometres.

const LINE_VS = `#version 300 es
uniform mat4 uVP;
in vec3 aPos; in vec4 aCol;
out vec4 vCol;
void main() { vCol = aCol; gl_Position = uVP * vec4(aPos, 1.0); }`;
const LINE_FS = `#version 300 es
precision mediump float;
in vec4 vCol; out vec4 o;
void main() { o = vec4(vCol.rgb * vCol.a, vCol.a); }`;
// Dots: a world-size sprite (nanometres) with a soft round edge. aSize < 0 means a fixed size in pixels.
const DOT_VS = `#version 300 es
uniform mat4 uVP; uniform float uPx; uniform float uMaxPx;
in vec3 aPos; in vec4 aCol; in float aSize;
out vec4 vCol; out float vFade;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  float px = aSize < 0.0 ? -aSize : aSize * uPx / max(gl_Position.w, 1e-3);
  float shown = clamp(px, 1.5, uMaxPx);
  vFade = px < 1.5 ? (px * px) / (1.5 * 1.5) : 1.0;   // a dot too small to see dims instead of vanishing
  gl_PointSize = shown;
  vCol = aCol;
}`;
const DOT_FS = `#version 300 es
precision mediump float;
in vec4 vCol; in float vFade; out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0; float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float a = vCol.a * vFade * exp(-3.0 * r2) * (1.0 - r2);
  o = vec4(vCol.rgb * a, a);
}`;
const QUAD_VS = `#version 300 es
uniform mat4 uVP; in vec3 aPos; in vec2 aUV; out vec2 vUV;
void main() { vUV = aUV; gl_Position = uVP * vec4(aPos, 1.0); }`;
const QUAD_FS = `#version 300 es
precision mediump float; uniform sampler2D uTex; in vec2 vUV; out vec4 o;
void main() { o = texture(uTex, vUV); }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

// A growable batch of vertices: 3 floats position, 4 colour (+1 size for dots).
export class Batch {
  constructor(stride) { this.stride = stride; this.data = new Float32Array(stride * 4096); this.n = 0; }
  clear() { this.n = 0; }
  push(...v) {
    if ((this.n + 1) * this.stride > this.data.length) { const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d; }
    this.data.set(v, this.n * this.stride); this.n++;
  }
}
export class Lines extends Batch {
  constructor() { super(7); }
  seg(a, b, c, alpha = 1, alphaB = alpha) { this.push(a[0], a[1], a[2], c[0], c[1], c[2], alpha); this.push(b[0], b[1], b[2], c[0], c[1], c[2], alphaB); }
  strip(pts, c, alpha = 1, fadeEnds = false) {
    for (let i = 1; i < pts.length; i++) {
      const f = k => (fadeEnds ? Math.sin(Math.PI * k / (pts.length - 1)) : 1);
      this.seg(pts[i - 1], pts[i], c, alpha * f(i - 1), alpha * f(i));
    }
  }
}
export class Dots extends Batch {
  constructor() { super(8); }
  dot(p, c, alpha, size) { this.push(p[0], p[1], p[2], c[0], c[1], c[2], alpha, size); }
}

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, xrCompatible: true });
  if (!gl) throw new Error('This browser has no WebGL2.');
  const lineP = program(gl, LINE_VS, LINE_FS), dotP = program(gl, DOT_VS, DOT_FS), quadP = program(gl, QUAD_VS, QUAD_FS);
  const maxPx = Math.min(256, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64);
  const mkVAO = (prog, layout, stride) => {
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    let off = 0;
    for (const [name, size] of layout) {
      const loc = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); off += size;
    }
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  const lineV = mkVAO(lineP, [['aPos', 3], ['aCol', 4]], 7);
  const dotV = mkVAO(dotP, [['aPos', 3], ['aCol', 4], ['aSize', 1]], 8);
  const quadV = mkVAO(quadP, [['aPos', 3], ['aUV', 2]], 5);
  const tex = gl.createTexture(); let texVersion = -1;
  const u = (p, n) => gl.getUniformLocation(p, n);

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  // views: [{ viewport: [x, y, w, h], VP, focal (projection[5]) }]
  function draw(views, lines, dots, panel = null) {
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);   // light adds up
    gl.bindBuffer(gl.ARRAY_BUFFER, lineV.buf); gl.bufferData(gl.ARRAY_BUFFER, lines.data.subarray(0, lines.n * 7), gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, dotV.buf); gl.bufferData(gl.ARRAY_BUFFER, dots.data.subarray(0, dots.n * 8), gl.STREAM_DRAW);
    if (panel) {
      if (panel.version !== texVersion) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, panel.canvas);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        texVersion = panel.version;
      }
      const { o, x, y } = panel, P = (a, b) => [o[0] + x[0] * a + y[0] * b, o[1] + x[1] * a + y[1] * b, o[2] + x[2] * a + y[2] * b];
      const q = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]].flatMap(([a, b]) => [...P(a, b), a, 1 - b]);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadV.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(q), gl.STREAM_DRAW);
    }
    for (const v of views) {
      gl.viewport(...v.viewport);
      gl.useProgram(lineP); gl.uniformMatrix4fv(u(lineP, 'uVP'), false, v.VP);
      gl.bindVertexArray(lineV.vao); gl.drawArrays(gl.LINES, 0, lines.n);
      gl.useProgram(dotP); gl.uniformMatrix4fv(u(dotP, 'uVP'), false, v.VP);
      gl.uniform1f(u(dotP, 'uPx'), v.viewport[3] * v.focal / 2); gl.uniform1f(u(dotP, 'uMaxPx'), maxPx);
      // Dots are layered like coloured glass rather than added up, so a dense cloud keeps its own
      // colours instead of burning out to white.
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(dotV.vao); gl.drawArrays(gl.POINTS, 0, dots.n);
      gl.blendFunc(gl.ONE, gl.ONE);
      if (panel) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(quadP); gl.uniformMatrix4fv(u(quadP, 'uVP'), false, v.VP);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u(quadP, 'uTex'), 0);
        gl.bindVertexArray(quadV.vao); gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.blendFunc(gl.ONE, gl.ONE);
      }
    }
    gl.bindVertexArray(null);
  }
  return { gl, resize, draw, maxPx };
}
