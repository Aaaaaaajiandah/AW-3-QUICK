type Point = { x: number; y: number };
type View = Point & { width: number; height: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export class MapCamera {
  private view: View;
  private target: View;
  private frame = 0;
  private pointers = new Map<number, Point>();
  private press: Point | null = null;
  private dragging = false;
  private suppressClick = false;
  private readonly maxZoom = 96;
  private readonly svg: SVGSVGElement;
  private size: { width: number; height: number };
  private readonly onChange: () => void;
  private rotate: ((horizontal: number, vertical: number) => void) | undefined;

  constructor(svg: SVGSVGElement, size: { width: number; height: number }, onChange: () => void) {
    this.svg = svg;
    this.size = size;
    this.onChange = onChange;
    this.view = this.target = this.bounds(0, 0, size.width);
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    svg.setAttribute('tabindex', '0');
    svg.addEventListener('wheel', event => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1);
      this.zoom(Math.exp(-clamp(delta, -900, 900) * 0.002), this.mapPoint({ x: event.clientX, y: event.clientY }));
    }, { passive: false });
    svg.addEventListener('pointerdown', event => this.pointerDown(event));
    svg.addEventListener('pointermove', event => this.pointerMove(event));
    svg.addEventListener('pointerup', event => this.pointerEnd(event));
    svg.addEventListener('pointercancel', event => this.pointerEnd(event));
    svg.addEventListener('lostpointercapture', event => { if (event.target === svg) this.pointerEnd(event); });
    svg.addEventListener('pointerleave', event => {
      if (!svg.hasPointerCapture(event.pointerId) && event.pointerType === 'mouse') this.pointerEnd(event);
    });
    svg.addEventListener('click', event => {
      if (!this.suppressClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.suppressClick = false;
    }, { capture: true });
    svg.addEventListener('keydown', event => this.key(event));
  }

  get zoomLevel() { return this.size.width / this.view.width; }
  get viewport() { return this.view; }
  get canZoomIn() { return this.target.width > this.size.width / this.maxZoom + 0.01; }
  get canZoomOut() { return this.target.width < this.size.width - 0.01; }
  get unitsPerPixel() {
    return Math.max(this.view.width / Math.max(1, this.svg.clientWidth), this.view.height / Math.max(1, this.svg.clientHeight));
  }

  reset() { this.animate(this.bounds(0, 0, this.size.width)); }

  setProjection(size: { width: number; height: number }, rotate?: (x: number, y: number) => void) {
    cancelAnimationFrame(this.frame);
    this.size = size;
    this.rotate = rotate;
    this.target = this.bounds(0, 0, size.width);
    this.show(this.target);
  }

  step(direction: number, focus?: Point) {
    if (direction > 0 && focus && !this.canZoomOut) {
      const width = this.size.width / 2;
      this.recenter(focus, width);
    } else this.zoom(direction > 0 ? 1.65 : 1 / 1.65);
  }

  reveal(point: Point) {
    if (this.rotate) return;
    const { x, y, width, height } = this.target;
    if (point.x < x || point.x > x + width || point.y < y || point.y > y + height) this.recenter(point, width);
  }

  private recenter(point: Point, width: number) {
    this.animate(this.bounds(point.x - width / 2, point.y - width / this.size.width * this.size.height / 2, width));
  }

  private bounds(x: number, y: number, width: number): View {
    width = clamp(width, this.size.width / this.maxZoom, this.size.width);
    const height = width * this.size.height / this.size.width;
    if (this.rotate) return { x: (this.size.width - width) / 2, y: (this.size.height - height) / 2, width, height };
    return { x: clamp(x, 0, this.size.width - width), y: clamp(y, 0, this.size.height - height), width, height };
  }

  private fraction(point: Point) {
    return { x: clamp((point.x - this.view.x) / this.view.width, 0, 1), y: clamp((point.y - this.view.y) / this.view.height, 0, 1) };
  }

  private zoom(factor: number, point?: Point) {
    const anchor = point ? this.fraction(point) : { x: 0.5, y: 0.5 };
    const view = this.target;
    const width = clamp(view.width / factor, this.size.width / this.maxZoom, this.size.width);
    const height = width * this.size.height / this.size.width;
    this.animate(this.bounds(view.x + (view.width - width) * anchor.x, view.y + (view.height - height) * anchor.y, width));
  }

  private mapPoint(point: Point): Point {
    const matrix = this.svg.getScreenCTM();
    return matrix ? new DOMPoint(point.x, point.y).matrixTransform(matrix.inverse()) : point;
  }

  private show(view: View) {
    this.view = view;
    this.svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.width} ${view.height}`);
    this.onChange();
  }

  private animate(target: View) {
    cancelAnimationFrame(this.frame);
    this.target = target;
    const start = this.view;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.show(target);
      return;
    }
    const began = performance.now();
    const redraw = (now: number) => {
      const progress = clamp((now - began) / 155, 0, 1);
      const amount = 1 - (1 - progress) ** 3;
      this.show(this.bounds(start.x + (target.x - start.x) * amount, start.y + (target.y - start.y) * amount,
        start.width + (target.width - start.width) * amount));
      if (progress < 1 && this.svg.isConnected) this.frame = requestAnimationFrame(redraw);
    };
    this.frame = requestAnimationFrame(redraw);
  }

  private pointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    cancelAnimationFrame(this.frame);
    this.target = this.view;
    const point = { x: event.clientX, y: event.clientY };
    if (this.pointers.size === 0) {
      this.press = point;
      this.suppressClick = false;
    }
    this.pointers.set(event.pointerId, point);
  }

  private pointerMove(event: PointerEvent) {
    const previous = this.pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    if (!this.dragging && !other && this.press && distance(next, this.press) < 5) return;
    this.dragging = true;
    this.svg.classList.add('map-dragging');
    if (!this.svg.hasPointerCapture(event.pointerId)) this.svg.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, next);
    const before = this.mapPoint(other ? center(previous, other) : previous);
    const after = this.mapPoint(other ? center(next, other) : next);
    if (this.rotate) this.rotate(after.x - before.x, after.y - before.y);
    const anchor = this.fraction(after);
    const ratio = other ? Math.max(1, distance(previous, other)) / Math.max(1, distance(next, other)) : 1;
    const width = clamp(this.view.width * ratio, this.size.width / this.maxZoom, this.size.width);
    const height = width * this.size.height / this.size.width;
    this.target = this.bounds(before.x - anchor.x * width, before.y - anchor.y * height, width);
    this.show(this.target);
  }

  private pointerEnd(event: PointerEvent) {
    if (!this.pointers.delete(event.pointerId) || this.pointers.size > 0) return;
    this.suppressClick = this.dragging;
    this.dragging = false;
    this.press = null;
    this.svg.classList.remove('map-dragging');
  }

  private key(event: KeyboardEvent) {
    const { x, y, width, height } = this.target;
    const directions: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (direction && this.rotate) {
      this.rotate(-direction[0] * width / 5, -direction[1] * height / 5);
      this.show(this.view);
    } else if (direction) this.animate(this.bounds(x + direction[0] * width / 5, y + direction[1] * height / 5, width));
    else if (event.key === '+' || event.key === '=') this.step(1);
    else if (event.key === '-') this.step(-1);
    else if (event.key === 'Home') this.reset();
    else return;
    event.preventDefault();
  }
}
