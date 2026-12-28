import { useEffect, useRef } from 'react';
import s from './poker.module.css';

const vertex = `
  attribute vec2 point;
  void main() { gl_Position = vec4(point, 0., 1.); }
`;

// Signed distance to a stadium, in physical pixels. A common contour keeps
// the felt, stitching, illuminated rail and shadow aligned at any aspect.
const fragment = `
  precision highp float;
  uniform vec2 size;
  uniform float win;
  float grain(vec2 p) {
    vec3 v = fract(vec3(p.xyx) * .1031);
    v += dot(v, v.yzx + 33.33);
    return fract((v.x + v.y) * v.z);
  }
  void main() {
    vec2 p = gl_FragCoord.xy - size * .5;
    float unit = min(size.x, size.y);
    float radius = unit * .435;
    vec2 q = abs(p) - (size * .5 - radius - unit * .045);
    float d = (length(max(q, 0.)) + min(max(q.x, q.y), 0.) - radius) / unit;
    vec2 uv = p / size;
    float angle = atan(uv.y, uv.x);
    float light = pow(.5 + .5 * cos(angle * 3. + win), 9.);
    // Alternate cool arcade lights and red lantern reflections on the rail.
    float lantern = pow(.5 + .5 * cos(angle * 8.), 4.);
    vec3 arcade = mix(vec3(.13,.72,1.), vec3(1.,.08,.16), lantern);
    vec3 neon = mix(arcade, vec3(1.,.65,.13), win);
    vec3 cloth = mix(vec3(.026,.095,.32), vec3(.105,.32,.78),
                     smoothstep(.0,.37,-d));
    cloth += .04 * sin(uv.y * 6. + 1.) + .065 * (grain(gl_FragCoord.xy) - .5);
    cloth += neon * .22 * exp(-abs(d + .037) * 290.);
    vec3 rail = vec3(.018,.037,.093) + (.22 + .25 * uv.y) * exp(-abs(d - .016) * 155.);
    rail += neon * (.58 + light) * exp(-abs(d - .003) * 380.);
    rail += vec3(.5,.67,.9) * exp(-abs(d - .029) * 480.);
    vec3 col = mix(cloth, rail, smoothstep(-.002, 0., d));
    col += neon * (.33 + light) * exp(-abs(d) * 65.);
    float alpha = 1. - smoothstep(.032,.037,d);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function Felt({ won }: { won: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const surface = canvas.current;
    const gl = surface?.getContext('webgl', { premultipliedAlpha: false, antialias: false });
    if (!surface || !gl) return;
    const program = gl.createProgram();
    if (!program) return;
    for (const [kind, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) return;
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, 'point');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    const size = gl.getUniformLocation(program, 'size');
    const win = gl.getUniformLocation(program, 'win');
    function render() {
      if (!surface || !gl) return;
      const longest = Math.max(surface.clientWidth, surface.clientHeight);
      const scale = Math.min(2, window.devicePixelRatio, 1280 / longest);
      const width = Math.round(surface.clientWidth * scale);
      const height = Math.round(surface.clientHeight * scale);
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
        gl.viewport(0, 0, width, height);
      }
      gl.uniform2f(size, width, height);
      gl.uniform1f(win, won ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // The cloth only changes on a win or resize. Leave card animations to CSS.
    const observer = new ResizeObserver(render);
    observer.observe(surface);
    return () => {
      observer.disconnect();
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    };
  }, [won]);

  return <canvas ref={canvas} className={s.felt} aria-hidden="true" />;
}
