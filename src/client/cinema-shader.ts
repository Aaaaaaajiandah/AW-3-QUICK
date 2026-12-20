export const cinemaVertexShader = `
attribute vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }
`;

export const cinemaFragmentShader = `
precision highp float;
uniform vec2 uSize;
uniform float uTime;
uniform sampler2D uLand;
uniform sampler2D uTitle;
uniform int uScene;
uniform vec2 uFocus;

const vec3 amber = vec3(1.0, 0.46, 0.16);
const vec3 ivory = vec3(1.0, 0.79, 0.51);
const vec3 blue = vec3(0.09, 0.37, 0.88);

float square(float x) { return x * x; }

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                 mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                 mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

float detail(vec3 position) {
  return noise(position) * 0.56 + noise(position * 2.11 + 2.4) * 0.27
    + noise(position * 4.23 - 1.7) * 0.12 + noise(position * 8.5) * 0.05;
}

vec2 sphere(vec3 origin, vec3 direction, float radius) {
  float b = dot(origin, direction);
  float discriminant = b * b - dot(origin, origin) + radius * radius;
  if (discriminant < 0.0) return vec2(-1.0);
  return -b + sqrt(discriminant) * vec2(-1.0, 1.0);
}

vec3 sky(vec2 point) {
  float fade = exp(-length(point) * 1.4);
  vec2 grid = point * 103.0;
  vec2 cell = floor(grid);
  float seed = hash(vec3(cell, 1.0));
  vec2 offset = vec2(hash(vec3(cell, 3.0)), hash(vec3(cell, 7.0))) * 0.7 + 0.15;
  float star = 1.0 - smoothstep(0.024, 0.11 + seed * 0.08, length(fract(grid) - offset));
  return vec3(0.004, 0.008, 0.020) * (0.45 + fade)
    + star * smoothstep(0.86, 1.0, seed) * vec3(0.36, 0.48, 0.62);
}

// Integrate a thin atmosphere along the viewing ray, ending at the surface.
vec3 atmosphere(vec3 origin, vec3 ray, vec2 shell, float surface, vec3 sun, float power) {
  if (shell.y <= 0.0) return vec3(0.0);
  float stepSize = ((surface > 0.0 ? surface : shell.y) - shell.x) / 7.0;
  float skyGlow = 0.0;
  float sunlight = 0.0;
  for (int i = 0; i < 7; i++) {
    vec3 p = origin + ray * (shell.x + (float(i) + 0.5) * stepSize);
    float radius = length(p);
    float altitude = max(0.0, radius - 1.0);
    float density = exp(-altitude * 92.0) + 0.28 * exp(-altitude * 34.0);
    float lit = smoothstep(-0.08, 0.18, dot(p / radius, sun));
    skyGlow += density * (0.24 + lit * 0.76);
    sunlight += density * pow(lit, 2.0);
  }
  float scatter = pow(max(0.0, dot(ray, sun)), 24.0);
  return (blue * skyGlow * 2.8 + ivory * sunlight * (1.4 + 20.0 * scatter) * power) * stepSize;
}

vec3 surfaceColor(vec3 normal, vec3 ray, vec3 sun, float t, float power) {
  bool countryScene = uScene == 1 || uScene == 3;
  float tilt = countryScene ? uFocus.y : 0.53;
  float spin = countryScene ? uFocus.x : mix(1.50, 1.88, t);
  float s = sin(tilt);
  float c = cos(tilt);
  vec3 axis = vec3(normal.x, normal.y * c + normal.z * s, normal.z * c - normal.y * s);
  float longitude = atan(axis.x, axis.z) + spin;
  float latitude = asin(clamp(axis.y, -1.0, 1.0));
  vec2 map = vec2(fract(longitude / 6.283185 + 0.5), latitude / 3.141593 + 0.5);
  vec2 atlas = texture2D(uLand, map).rg;
  float land = atlas.r;
  float terrain = detail(axis * 15.0 + 3.0);
  float desert = smoothstep(0.28, 0.67, terrain) * (1.0 - smoothstep(0.60, 1.04, abs(latitude)));
  vec3 soil = mix(vec3(0.048, 0.087, 0.060), vec3(0.26, 0.156, 0.077), desert);
  vec3 sea = mix(vec3(0.008, 0.034, 0.066), vec3(0.025, 0.098, 0.137), terrain);
  vec3 base = mix(sea, soil, land);
  base = mix(base, vec3(0.45, 0.57, 0.64), smoothstep(0.93, 1.30, abs(latitude) + terrain * 0.22));

  vec3 flow = axis * vec3(8.8, 5.0, 8.8) + vec3(t * 0.65, 3.4, -0.8);
  flow.x += noise(flow.yzx * 0.68) * 1.6;
  float clouds = smoothstep(0.48, 0.76, detail(flow));
  base = mix(base, vec3(0.52, 0.65, 0.79) * (0.73 + clouds * 0.27), clouds * 0.91);
  float daylight = smoothstep(-0.26, 0.72, dot(normal, sun));
  float edge = pow(1.0 - clamp(dot(normal, -ray), 0.0, 1.0), 3.6);
  float seaShine = pow(max(0.0, dot(normal, normalize(sun - ray))), 31.0) * (1.0 - land) * (1.0 - clouds);
  vec3 color = base * (0.19 + 2.26 * daylight * power) + blue * edge * 0.15 + ivory * seaShine * 0.27;
  if (countryScene) {
    float marked = atlas.g;
    vec2 dx = vec2(0.0011, 0.0);
    vec2 dy = vec2(0.0, 0.0018);
    float boundary = max(abs(texture2D(uLand, map + dx).g - texture2D(uLand, map - dx).g),
      abs(texture2D(uLand, map + dy).g - texture2D(uLand, map - dy).g));
    float outline = smoothstep(0.06, 0.83, boundary) * smoothstep(0.06, 0.25, t);
    if (uScene == 3) {
      float line = mix(-0.80, 0.82, smoothstep(0.21, 0.76, t));
      float restored = (1.0 - smoothstep(line - 0.025, line + 0.035, normal.y)) * smoothstep(0.16, 0.42, t);
      vec3 teal = vec3(0.08, 0.77, 0.61);
      color = mix(color, vec3(0.051, 0.027, 0.023), marked * (1.0 - restored) * 0.82);
      color += mix(amber, teal, restored) * outline * (0.24 + 0.86 * restored);
      color += teal * marked * restored * (0.29 + 0.56 * exp(-abs(normal.y - line) * 23.0));
    } else {
      float hit = smoothstep(0.48, 0.66, t);
      color = mix(color, vec3(0.050, 0.012, 0.006), marked * hit * 0.86);
      color += amber * (marked * 0.21 + outline * 1.1) * (1.0 - 0.61 * hit);
      color += vec3(1.0, 0.16, 0.046) * marked * exp(-square((t - 0.53) * 8.0)) * hit * 1.23;
    }
  }
  return color;
}

// Sample an emitting corona in depth. The planet cuts off the back of the volume at sunrise.
vec3 corona(vec3 origin, vec3 ray, vec3 source, float radius, float surface, float t) {
  vec3 offset = origin - source;
  vec2 span = sphere(offset, ray, radius);
  if (surface > 0.0) span.y = min(span.y, surface);
  if (span.x < 0.0 || span.y <= span.x) return vec3(0.0);
  float stepSize = (span.y - span.x) / 8.0;
  vec3 emission = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 q = (offset + ray * (span.x + (float(i) + 0.5) * stepSize)) / radius;
    float r = length(q);
    vec3 radial = q / max(r, 0.001);
    float strand = noise(radial * 6.0 + vec3(0.0, t, 1.4));
    float density = square(max(0.0, 1.0 - r)) * (0.14 + 3.8 * pow(strand, 3.0));
    emission += mix(ivory, amber, smoothstep(0.05, 0.7, r)) * density;
  }
  return emission * (stepSize / radius);
}

vec3 applyTitle(vec3 color, vec3 origin, vec3 ray, float surface, float lens, float t) {
  float reveal = smoothstep(0.68, 0.87, t);
  if (reveal <= 0.0) return color;
  float z = -0.90;
  vec3 center = vec3(0.0, mix(0.10, 0.15, reveal) * (origin.z - z) / lens, z);
  float yaw = mix(-0.12, 0.0, reveal);
  vec3 normal = vec3(sin(yaw), 0.0, cos(yaw));
  float depth = dot(center - origin, normal) / dot(ray, normal);
  if (surface > 0.0 && surface < depth) return color;
  vec3 intersection = origin + ray * depth - center;
  vec2 projected = vec2(dot(intersection, vec3(normal.z, 0.0, -normal.x)), intersection.y) * lens / (origin.z - z);
  vec2 uv = projected / vec2(1.26, 0.315) + 0.5;
  vec4 metal = texture2D(uTitle, uv);
  float shadow = texture2D(uTitle, uv + vec2(-0.0028, 0.007)).a;
  float edge = abs(uv.x - 0.5);
  float front = reveal * 0.60;
  float exposed = 1.0 - smoothstep(front - 0.07, front, edge);
  color *= 1.0 - shadow * exposed * 0.58;
  float glint = exp(-square((uv.x - mix(-0.32, 1.3, smoothstep(0.78, 0.96, t))) * 13.0));
  float heat = (1.0 - smoothstep(0.0, 0.20, front - edge)) * (1.0 - reveal);
  return mix(color, metal.rgb * 1.29 + ivory * (glint * 1.9 + heat * 6.0), metal.a * exposed);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float aspect = uSize.x / uSize.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) / min(1.0, aspect / 1.55);
  float t = uTime;
  float approach = smoothstep(0.0, 1.0, t);
  float lens = 2.4;
  vec3 origin = vec3(0.0, 0.0, mix(4.05, 3.67, approach));
  vec3 direction = normalize(vec3(p, -lens));
  vec3 center = vec3(mix(-0.08, 0.03, approach), mix(-1.22, -1.13, approach), 0.0);
  float impactAge = max(0.0, (t - 0.41) * 10.0);
  if (uScene == 0) {
    float recoil = sin(impactAge * 5.4) * exp(-2.5 * impactAge);
    center += vec3(0.035, -0.24, -0.17) * recoil;
  } else if (uScene == 1 || uScene == 3) {
    origin.z = mix(4.85, uScene == 1 ? 3.47 : 3.02, approach);
    center = vec3(0.0);
  } else if (uScene == 2) {
    origin.z = mix(4.25, 3.92, approach);
    center = vec3(mix(0.61, 0.69, approach), -0.75, 0.0);
  }
  vec3 relative = origin - center;
  float earth = sphere(relative, direction, 1.0).x;

  float sunrise = smoothstep(0.08, 0.35, t);
  float settle = smoothstep(0.46, 0.82, t);
  vec2 solarCenter = vec2(mix(-0.11, 0.0, sunrise), mix(-0.29, 0.10, sunrise));
  vec3 sunView = normalize(vec3(solarCenter, -lens));
  vec3 sunDirection = normalize(vec3(solarCenter.x * 2.5, 1.9, -2.7));
  if (uScene != 0) {
    solarCenter = uScene == 2 ? vec2(0.26, 0.13) : vec2(-0.50, 0.48);
    sunView = normalize(vec3(solarCenter, -lens));
    sunDirection = normalize(uScene == 2 ? vec3(-1.2, 1.15, -1.22) : vec3(-0.8, 1.32, 1.8));
  }
  float height = length(relative - dot(relative, sunView) * sunView) - 1.0;
  float visible = smoothstep(-0.17, 0.07, height);
  float peak = exp(-square((t - 0.39) / 0.11));
  float power = 0.43 + 0.68 * sunrise + 1.65 * peak;
  if (uScene != 0) {
    power = uScene == 2 ? 0.56 : 0.52;
    peak = 0.0;
  }
  vec2 light = p - solarCenter;
  if (uScene == 0) light /= vec2(1.0 + 1.5 * settle, 1.0 - 0.94 * settle);
  float distanceToSun = length(light);
  float solarFade = uScene == 0 ? 1.0 - settle : 1.0;
  float disc = uScene == 0 ? mix(0.033, 0.085, peak) * solarFade : 0.09;
  float sunEdge = (1.0 - smoothstep(disc, disc + 0.004, distanceToSun)) * solarFade;
  float aura = exp(-distanceToSun * 6.0) * visible * power * solarFade;
  float halo = exp(-distanceToSun * 16.0) * visible * power * solarFade;
  float angle = atan(light.y, light.x);
  float rays = pow(0.5 + 0.5 * cos(angle * 7.0 + 0.15), 25.0);
  rays = rays * pow(0.5 + 0.5 * sin(angle * 3.0 + 1.0), 2.0);
  float streak = exp(-abs(light.y) * 126.0 - abs(light.x) * 2.35) * visible * power * solarFade;

  vec3 color = sky(p);
  if (earth > 0.0) {
    vec3 normal = normalize(relative + direction * earth);
    color = surfaceColor(normal, direction, sunDirection, t, power);
    if (uScene == 0 && impactAge > 0.0 && impactAge < 2.0) {
      // Distance along the spherical surface from the first point of contact.
      float arc = acos(clamp(dot(normal, normalize(vec3(-0.02, 1.0, 0.09))), -1.0, 1.0));
      float front = arc - impactAge * 1.45;
      color += ivory * exp(-square(front / 0.078)) * exp(-impactAge * 1.45) * 2.3;
    }
  } else {
    color += ivory * 6.0 * sunEdge * power + amber * aura * 0.73 + ivory * halo * 2.12;
    color += amber * rays * aura * (0.21 + peak * 1.5);
    if (uScene == 0 && t > 0.35 && t < 0.65) {
      float radius = (t - 0.35) * 3.45;
      float front = length(p - solarCenter) - radius;
      color += ivory * exp(-square(front / (0.009 + radius * 0.021))) * exp(-radius * 2.1) * 1.8;
    }
  }
  color += atmosphere(relative, direction, sphere(relative, direction, 1.075), earth, sunDirection, power);
  if (uScene == 0 && solarFade > 0.0) {
    vec3 source = origin + vec3(solarCenter / lens, -1.0) * (origin.z + 0.9);
    color += corona(origin, direction, source, (0.48 + 1.35 * peak) * (1.0 - 0.75 * settle), earth, t) * power * solarFade * 3.2;
  }

  // Bloom and flare are lens effects, so they can cross in front of the silhouette.
  color += ivory * halo * 0.56 + amber * streak * (0.31 + peak * 0.99);
  color += amber * visible * peak * exp(-square(length(p + solarCenter * 1.27) / 0.105)) * 0.18;
  if (uScene == 0) color = applyTitle(color, origin, direction, earth, lens, t);
  color *= 1.0 - smoothstep(0.27, 1.13, length(p) * 0.91) * 0.45;
  gl_FragColor = vec4(pow(1.0 - exp(-max(color, 0.0)), vec3(0.81)), 1.0);
}
`;
