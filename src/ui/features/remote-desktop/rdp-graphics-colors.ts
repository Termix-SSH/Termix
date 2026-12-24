import type { Rect, VideoView } from "./rdp-graphics-commands";

/**
 * Turns decoded pictures into exact colours with WebGL. Windows sends full
 * range BT.709, which browsers would guess wrong, and 4:4:4 colours as two
 * 4:2:0 pictures that have to be put together (MS-RDPEGFX 3.3.8.3).
 */

const VERTEX = `#version 300 es
in vec2 position;
uniform vec2 size;
uniform float flip;
void main() {
  vec2 p = position / size * 2.0 - 1.0;
  gl_Position = vec4(p.x, p.y * flip, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D planeY;
uniform sampler2D planeU;
uniform sampler2D planeV;
uniform bool packed;
uniform int width;
out vec4 result;
float lumaAt(int x, int y) { return texelFetch(planeY, ivec2(x, y), 0).r; }
float blueAt(int x, int y) { return texelFetch(planeU, ivec2(x, y), 0).r; }
float redAt(int x, int y) {
  return packed ? texelFetch(planeU, ivec2(x, y), 0).g
                : texelFetch(planeV, ivec2(x, y), 0).r;
}
`;

/** Each fragment shader writes Y, U and V of one pixel of the surface. */
const VIEWS: Record<VideoView, string> = {
  main: `${HEAD}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 c = p / 2;
  result = vec4(lumaAt(p.x, p.y), blueAt(c.x, c.y), redAt(c.x, c.y), 1.0);
}`,
  chroma1: `${HEAD}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 c = p / 2;
  if (p.y % 2 == 1) {
    int row = 16 * (c.y / 8) + c.y % 8;
    result = vec4(0.0, lumaAt(p.x, row), lumaAt(p.x, row + 8), 1.0);
  } else if (p.x % 2 == 1) {
    result = vec4(0.0, blueAt(c.x, c.y), redAt(c.x, c.y), 1.0);
  } else {
    discard;
  }
}`,
  chroma2: `${HEAD}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int x = p.x / 4;
  int y = p.y / 2;
  if (p.x % 2 == 1) {
    int half_x = p.x / 2;
    result = vec4(0.0, lumaAt(half_x, p.y), lumaAt(width / 2 + half_x, p.y), 1.0);
  } else if (p.y % 2 == 0) {
    discard;
  } else if (p.x % 4 == 0) {
    result = vec4(0.0, blueAt(x, y), blueAt(width / 4 + x, y), 1.0);
  } else {
    result = vec4(0.0, redAt(x, y), redAt(width / 4 + x, y), 1.0);
  }
}`,
};

/**
 * The encoder keeps the average of four colours at even pixels, so the real
 * one there comes from its three neighbours. Small differences are noise.
 */
const TO_RGB = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform int top;
out vec4 result;
ivec3 at(ivec2 p) { return ivec3(texelFetch(picture, p, 0).rgb * 255.0 + 0.5); }
int sharp(int value, int others) {
  int real = clamp(value * 4 - others, 0, 255);
  return abs(real - value) >= 30 ? real : value;
}
void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), top - 1 - int(gl_FragCoord.y));
  ivec3 yuv = at(p);
  if (p.x % 2 == 0 && p.y % 2 == 0) {
    ivec3 others = at(p + ivec2(1, 0)) + at(p + ivec2(0, 1)) + at(p + ivec2(1, 1));
    yuv.y = sharp(yuv.y, others.y);
    yuv.z = sharp(yuv.z, others.z);
  }
  int y = yuv.x * 256;
  int u = yuv.y - 128;
  int v = yuv.z - 128;
  ivec3 rgb = ivec3(y + 403 * v, y - 48 * u - 120 * v, y + 475 * u) >> 8;
  result = vec4(vec3(clamp(rgb, 0, 255)) / 255.0, 1.0);
}`;

/** The decoded picture's memory, as VideoFrame.copyTo leaves it. */
export interface Planes {
  format: "I420" | "NV12";
  data: Uint8Array;
  layout: PlaneLayout[];
  /** Which part of the picture was copied, all even numbers. */
  area: Rect;
  /** The whole picture. */
  width: number;
  height: number;
}

/** The part of a decoded picture that these rects of a surface come from. */
export function neededArea(
  view: VideoView,
  rects: Rect[],
  width: number,
  height: number,
): Rect | null {
  const box: Rect = { left: width, top: height, right: 0, bottom: 0 };
  for (const r of rects) {
    box.left = Math.min(box.left, r.left);
    box.top = Math.min(box.top, r.top);
    box.right = Math.max(box.right, r.right);
    box.bottom = Math.max(box.bottom, r.bottom);
  }
  // The second picture spreads each block over the whole width.
  if (view !== "main") {
    box.left = 0;
    box.right = width;
    box.top &= ~15;
    box.bottom = (box.bottom + 15) & ~15;
  }
  box.left &= ~1;
  box.top &= ~1;
  box.right = Math.min(width, (box.right + 1) & ~1);
  box.bottom = Math.min(height, (box.bottom + 1) & ~1);
  return box.left < box.right && box.top < box.bottom ? box : null;
}

/** Two triangles for each rect. */
export function rectVertices(rects: Rect[]): Float32Array {
  const out = new Float32Array(rects.length * 12);
  rects.forEach(({ left, top, right, bottom }, i) => {
    out.set(
      [
        left,
        top,
        right,
        top,
        left,
        bottom,
        left,
        bottom,
        right,
        top,
        right,
        bottom,
      ],
      i * 12,
    );
  });
  return out;
}

interface Program {
  program: WebGLProgram;
  uniform(name: string): WebGLUniformLocation | null;
}

/** The Y, U and V of every pixel of one surface, kept between frames. */
export interface ColorState {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export class ColorPainter {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly views: Record<VideoView, Program>;
  private readonly toRgb: Program;
  private readonly planes: WebGLTexture[] = [];
  private planeKey = "";

  constructor(private readonly onLost: () => void) {
    this.canvas = document.createElement("canvas");
    const gl = this.canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error("No WebGL");
    this.gl = gl;
    this.canvas.addEventListener("webglcontextlost", this.onLost);
    this.views = {
      main: this.compile(VIEWS.main),
      chroma1: this.compile(VIEWS.chroma1),
      chroma2: this.compile(VIEWS.chroma2),
    };
    this.toRgb = this.compile(TO_RGB);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  state(width: number, height: number): ColorState {
    const { gl } = this;
    // Neighbours of the last pixel are read too, so the size is even.
    const w = (width + 1) & ~1;
    const h = (height + 1) & ~1;
    const texture = this.texture(gl.RGBA8, w, h);
    const buffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    gl.clearColor(0, 0.5, 0.5, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { texture, buffer, width: w, height: h };
  }

  free(state: ColorState): void {
    this.gl.deleteTexture(state.texture);
    this.gl.deleteFramebuffer(state.buffer);
  }

  /**
   * Works a decoded picture into the surface and draws these rects of it on
   * `canvas`, where they stay until the next call.
   */
  paint(
    state: ColorState,
    view: VideoView,
    picture: Planes,
    rects: Rect[],
  ): void {
    const { gl } = this;
    this.upload(picture);
    const vertices = rectVertices(rects);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);

    const { program, uniform } = this.views[view];
    gl.useProgram(program);
    gl.uniform1i(uniform("planeY"), 0);
    gl.uniform1i(uniform("planeU"), 1);
    gl.uniform1i(uniform("planeV"), 2);
    gl.uniform1i(uniform("packed"), picture.format === "NV12" ? 1 : 0);
    // The second picture is laid out for a width of whole 32 pixel blocks.
    gl.uniform1i(uniform("width"), (state.width + 31) & ~31);
    gl.uniform2f(uniform("size"), state.width, state.height);
    gl.uniform1f(uniform("flip"), 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, state.buffer);
    gl.viewport(0, 0, state.width, state.height);
    gl.colorMask(view === "main", true, true, true);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);
    gl.colorMask(true, true, true, true);

    if (this.canvas.width < state.width) this.canvas.width = state.width;
    if (this.canvas.height < state.height) this.canvas.height = state.height;
    const { width, height } = this.canvas;
    gl.useProgram(this.toRgb.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.texture);
    gl.uniform1i(this.toRgb.uniform("picture"), 0);
    gl.uniform1i(this.toRgb.uniform("top"), height);
    gl.uniform2f(this.toRgb.uniform("size"), width, height);
    gl.uniform1f(this.toRgb.uniform("flip"), -1);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);
  }

  close(): void {
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    // Browsers allow only a few of these at a time.
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private upload(picture: Planes): void {
    const { gl } = this;
    const { format, width, height, area, data, layout } = picture;
    const nv12 = format === "NV12";
    const half = [(width + 1) >> 1, (height + 1) >> 1] as const;
    const key = `${format} ${width} ${height}`;
    if (key !== this.planeKey) {
      for (const texture of this.planes) gl.deleteTexture(texture);
      this.planes.length = 0;
      this.planes.push(
        this.texture(gl.R8, width, height),
        this.texture(nv12 ? gl.RG8 : gl.R8, ...half),
      );
      if (!nv12) this.planes.push(this.texture(gl.R8, ...half));
      this.planeKey = key;
    }
    this.planes.forEach((texture, i) => {
      const pair = nv12 && i === 1;
      const shift = i === 0 ? 0 : 1;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, layout[i].stride >> (pair ? 1 : 0));
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        area.left >> shift,
        area.top >> shift,
        (area.right - area.left + shift) >> shift,
        (area.bottom - area.top + shift) >> shift,
        pair ? gl.RG : gl.RED,
        gl.UNSIGNED_BYTE,
        data,
        layout[i].offset,
      );
    });
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  }

  private texture(format: number, width: number, height: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return texture;
  }

  private compile(fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "WebGL failed");
    }
    const known = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      uniform: (name) => {
        if (!known.has(name)) {
          known.set(name, gl.getUniformLocation(program, name));
        }
        return known.get(name) ?? null;
      },
    };
  }
}
