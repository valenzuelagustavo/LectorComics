import type { Filter } from "./filter.ts";
import { measure, type Levels } from "./levels.ts";

/*
 * Mismo shader que `Imaging/PageShader.cs` del programa de Windows, para que un ajuste se vea igual en los
 * dos. Si se toca uno, hay que tocar el otro. Los #define son sólo la diferencia de nombres entre lenguajes.
 */
const FRAGMENT = `#version 300 es
precision highp float;
#define float2 vec2
#define float3 vec3
#define half4 vec4
out vec4 color;
uniform sampler2D page;
uniform float2 size;       // tamaño de la página en el lienzo
uniform float pixel;       // cuántas unidades del lienzo mide un píxel de pantalla
uniform float tap;         // distancia a los vecinos, para la nitidez
uniform float3 paperWhite; // color medido del papel
uniform float2 range;      // negro y blanco medidos
uniform float whiten, levels, brightness, contrast, saturation, warmth, sepia, sharpness, invert;
uniform float paper, dots;

float hash(float2 p) {
    p = fract(p * float2(0.1031, 0.1030));
    p += dot(p, p.yx + 33.33);
    return fract((p.x + p.y) * p.x);
}

float noise(float2 p) {
    float2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + float2(1, 0)), f.x),
               mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}

float3 read(float2 p) {
    half4 c = texture(page, p / size);
    return float3(c.rgb) + (1.0 - float(c.a)); // la transparencia se ve blanca
}

float3 tone(float2 p) {
    float3 c = read(p);
    if (sharpness > 0.0) {
        float3 around = (read(p + float2(tap, 0)) + read(p - float2(tap, 0))
                       + read(p + float2(0, tap)) + read(p - float2(0, tap))) * 0.25;
        c = clamp(c + (c - around) * sharpness * 1.2, 0.0, 1.0);
    }
    c = mix(c, min(c / paperWhite, 1.0), whiten);
    c = mix(c, clamp((c - range.x) / (range.y - range.x), 0.0, 1.0), levels);
    c = (c - 0.5) * (1.0 + contrast) + 0.5 + brightness * 0.5;
    float grey = dot(c, float3(0.2126, 0.7152, 0.0722));
    c = mix(float3(grey), c, 1.0 + saturation);
    c = mix(c, float3(grey) * float3(1.0, 0.87, 0.68) + float3(0.05, 0.02, 0.0), sepia);
    c = clamp(c, 0.0, 1.0);
    return mix(c, 1.0 - c, invert);
}

// Cuánto cubre la tinta en este punto. Cada color lleva su trama girada, como en la imprenta.
float screen(float2 u, float ink, float angle, float visible, float soft) {
    const float cells = 260.0; // puntos a lo alto de la página
    float s = sin(angle), k = cos(angle);
    float2 q = float2(k * u.x - s * u.y, s * u.x + k * u.y) * cells * 6.2831853;
    float wave = 0.5 + 0.25 * (cos(q.x) + cos(q.y));
    float dot_ = smoothstep(-soft, soft, mix(-soft, 1.0 + soft, ink) - (1.0 - wave));
    return mix(ink, dot_, visible);
}

void main() {
    float2 p = float2(gl_FragCoord.x, size.y - gl_FragCoord.y);
    float3 c = tone(p);
    if (paper + dots > 0.0) {
        float2 u = p / size.y; // en alturas de página: no depende del zoom

        // Planchas apenas corridas entre sí.
        float shift = 0.0007 * paper * size.y;
        float3 plates = float3(tone(p + float2(shift, 0.0)).r, tone(p - float2(0.0, shift)).g, c.b);

        // El negro va pleno, sin trama: así el dibujo y el texto siguen nítidos.
        float black = 1.0 - max(c.r, max(c.g, c.b));
        float3 ink = clamp((1.0 - plates - black) / max(1.0 - black, 0.001), 0.0, 1.0);

        float cell = size.y / (260.0 * pixel); // píxeles de pantalla por punto
        float visible = dots * smoothstep(1.8, 3.6, cell); // si no entran, se vería muaré
        float soft = clamp(1.6 / cell, 0.1, 0.5);
        float uneven = 1.0 - 0.16 * paper * noise(u * 420.0);
        float cy = screen(u, ink.r, 0.2618, visible, soft) * uneven;
        float ma = screen(u, ink.g, 1.3090, visible, soft) * uneven;
        float ye = screen(u, ink.b, 0.0, visible, soft) * uneven;

        // Las tintas reales no son puras: de ahí los colores más apagados.
        c = mix(float3(1), mix(float3(0, 1, 1), float3(0.08, 0.61, 0.88), paper), cy)
          * mix(float3(1), mix(float3(1, 0, 1), float3(0.86, 0.20, 0.46), paper), ma)
          * mix(float3(1), mix(float3(1, 1, 0), float3(0.98, 0.87, 0.18), paper), ye)
          * mix(float3(1), float3(0.13, 0.12, 0.12) * paper, black * (1.0 - 0.08 * paper * noise(u * 700.0)));

        // Papel de diario: amarillento, con fibras y grano.
        float fibre = noise(float2(u.x * 90.0, u.y * 520.0)) * 0.5 + noise(u.yx * float2(110.0, 640.0)) * 0.5;
        float grain = noise(u * 1100.0);
        float stain = noise(u * 5.0);
        float speck = smoothstep(0.93, 0.99, noise(u * 330.0)) * 0.10;
        float3 sheet = float3(0.95, 0.90, 0.80)
            * (1.0 + (fibre - 0.5) * 0.10 + (grain - 0.5) * 0.10 + (stain - 0.5) * 0.05 - speck);
        c *= mix(float3(1), sheet, paper);
    }
    c *= mix(float3(1), float3(1.0, 0.82, 0.55), warmth);
    color = vec4(clamp(c, 0.0, 1.0), 1);
}
`;

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0, 1); }`;

const MAX_SIDE = 4096;

export class FilterCanvas {
  readonly canvas: HTMLCanvasElement;
  #gl: WebGL2RenderingContext | null;
  #uniforms = new Map<string, WebGLUniformLocation | null>();
  #program!: WebGLProgram;
  #loaded = "";
  #levels!: Levels;
  #width = 0;

  constructor(canvas: HTMLCanvasElement, onRestored: () => void) {
    this.canvas = canvas;
    this.#gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
    if (this.#gl) this.#setup(this.#gl);
    // El celular puede quitarle la placa a una pestaña en segundo plano.
    canvas.addEventListener("webglcontextlost", e => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => { this.#loaded = ""; this.#setup(this.#gl!); onRestored(); });
  }

  get supported() { return this.#gl !== null; }

  #setup(gl: WebGL2RenderingContext) {
    const program = this.#program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "shader");
    this.#uniforms.clear();
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  #load(gl: WebGL2RenderingContext, image: HTMLImageElement) {
    if (this.#loaded === image.src) return;
    const side = Math.max(image.naturalWidth, image.naturalHeight);
    const most = Math.min(MAX_SIDE, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const source = side > most ? shrink(image, most / side) : image;
    this.#width = side > most ? (source as HTMLCanvasElement).width : image.naturalWidth;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    const small = shrink(image, Math.min(1, 256 / side));
    this.#levels = measure(small.getContext("2d")!.getImageData(0, 0, small.width, small.height).data);
    this.#loaded = image.src;
  }

  /** `width` y `height` en píxeles de pantalla. */
  draw(image: HTMLImageElement, filter: Filter, width: number, height: number) {
    const gl = this.#gl;
    if (!gl || gl.isContextLost()) return;
    const fit = Math.min(1, MAX_SIDE / Math.max(width, height));
    width = Math.max(1, Math.round(width * fit));
    height = Math.max(1, Math.round(height * fit));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.#program);
    this.#load(gl, image);

    const set = (name: string, ...v: number[]) => {
      let at = this.#uniforms.get(name);
      if (at === undefined) this.#uniforms.set(name, at = gl.getUniformLocation(this.#program, name));
      if (v.length === 1) gl.uniform1f(at, v[0]);
      else if (v.length === 2) gl.uniform2f(at, v[0], v[1]);
      else gl.uniform3f(at, v[0], v[1], v[2]);
    };
    const levels = this.#levels;
    set("size", width, height);
    set("pixel", 1);
    set("tap", Math.max(width / this.#width, 1));
    set("paperWhite", ...levels.paper);
    set("range", levels.black, levels.white);
    for (const name of ["Whiten", "Levels", "Brightness", "Contrast", "Saturation", "Warmth", "Sepia", "Sharpness", "Paper", "Dots"] as const)
      set(name.toLowerCase(), filter[name] / 100);
    set("invert", filter.Invert ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

function shrink(image: HTMLImageElement, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.floor(image.naturalHeight * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
