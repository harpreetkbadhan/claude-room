import { Container, Graphics, Rectangle, Sprite, Text, Texture } from 'pixi.js';
import { deskRect } from './camera';
import { LAYOUT } from './layout';
import { C } from './palette';
import { cut, type SpriteSet } from './sprites';

import type { Theme } from './office-look';

export type { Theme };
import type { MonitorMode } from './screen-mode';
import type { World } from '../worlds/recipe';
import { clearWorldCanvasCache, worldCanvas } from '../worlds/world-canvas';

/** Painted office background plus the few things that move: monitors, LEDs, steam, desk fronts. */
export class Office extends Container {
  /** Desk fronts cut from the background; added to the actor layer so they can cover seated agents. */
  readonly deskFronts: Sprite[] = [];
  private readonly bg = new Sprite();
  private readonly screens: Graphics[] = [];
  private readonly modes: MonitorMode[] = [];
  private readonly screenKeys: string[] = [];
  private fxKey = '';
  private readonly fx = new Graphics();
  private elapsed = 0;
  /** The background with patches and overlays painted in (null: the plain background). */
  private composed: Texture | null = null;
  private composeSeq = 0;
  private readonly images = new Map<string, Promise<HTMLImageElement | null>>();
  /** Each kit layer's painted box (from the kit manifest): only that part is drawn. */
  private bounds: Promise<Readonly<Record<string, readonly number[]>>> | null = null;
  /** A drawn world, or null for the painted Classic office. */
  private world: World | null = null;
  /** The last scene asked for, so a world switch can redraw it. */
  private lastScene: { theme: Theme; layers: readonly string[] } | null = null;
  /** Called with a desk index when someone clicks a desk (not a person on it). */
  onDesk: (desk: number) => void = () => {};
  /** Called when someone clicks the floor (anything that isn't a desk or a person). */
  onFloor: () => void = () => {};

  constructor(private readonly sprites: SpriteSet) {
    super();
    this.bg.roundPixels = true;
    this.addChild(this.bg);
    LAYOUT.desks.forEach((desk) => {
      const front = new Sprite();
      front.position.set(desk.front.x, desk.front.y);
      front.zIndex = desk.front.y + desk.front.h;
      this.deskFronts.push(front);
      const screen = new Graphics();
      screen.position.set(desk.screen.x, desk.screen.y);
      this.screens.push(screen);
      this.addChild(screen);
    });
    this.addChild(this.fx);
    // Clicks: each desk is a target; the rest of the room counts as "floor".
    this.eventMode = 'static';
    this.hitArea = new Rectangle(0, 0, LAYOUT.width, LAYOUT.height);
    this.on('pointertap', (e) => {
      if (e.target === this) this.onFloor();
    });
    LAYOUT.desks.forEach((_, i) => {
      const r = deskRect(i);
      const hit = new Container();
      hit.eventMode = 'static';
      hit.cursor = 'zoom-in';
      hit.hitArea = new Rectangle(r.x, r.y, r.w, r.h);
      hit.on('pointertap', () => this.onDesk(i));
      this.addChild(hit);
    });
    const boss = new Text({
      text: 'BOSS',
      resolution: 3,
      style: {
        fontFamily: "'Pixelify Sans', monospace",
        fontSize: 13,
        letterSpacing: 2,
        fill: 0xe8b65a,
      },
    });
    boss.anchor.set(0.5);
    boss.position.set(LAYOUT.bossLabel.x, LAYOUT.bossLabel.y);
    this.addChild(boss);
    this.setTheme(sprites.firstTheme);
  }

  /** The time of day the room shows now (null before the first scene). */
  sceneTheme(): Theme | null {
    return this.lastScene?.theme ?? null;
  }

  setTheme(theme: Theme): void {
    void this.setScene(theme, []);
  }

  /**
   * Show the room at this time of day with these kit layers (patches, then seasonal overlays,
   * all from the same time of day) painted in. Desk fronts are cut from the result, so a
   * customised desk item still covers seated agents correctly.
   */
  async setScene(theme: Theme, layers: readonly string[]): Promise<void> {
    this.lastScene = { theme, layers };
    const seq = ++this.composeSeq;
    if (this.world) return this.showWorld(this.world, theme);
    let base: Texture;
    try {
      base = await this.sprites.office(theme);
    } catch {
      return; // the picture could not load: keep the room as it is
    }
    if (seq !== this.composeSeq) return;
    if (layers.length === 0) return this.show(base, null);
    this.forgetOtherThemes(theme);
    const [images, bounds] = await Promise.all([
      Promise.all(layers.map((f) => this.image(f))),
      this.layerBounds(),
    ]);
    if (seq !== this.composeSeq) return;
    const canvas = document.createElement('canvas');
    canvas.width = base.source.pixelWidth;
    canvas.height = base.source.pixelHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return this.show(base, null);
    ctx.imageSmoothingEnabled = false;
    // Pixi's PNG loader already decoded this background as an ImageBitmap or HTMLImageElement.
    ctx.drawImage(base.source.resource as ImageBitmap | HTMLImageElement, 0, 0);
    images.forEach((img, i) => {
      if (!img) return;
      // Most layers are a small item on a transparent 1080×810 canvas: draw just its box.
      const b = bounds[layers[i] ?? ''];
      if (!b || b.length !== 4) return ctx.drawImage(img, 0, 0);
      const x = Math.max(0, (b[0] ?? 0) - 2);
      const y = Math.max(0, (b[1] ?? 0) - 2);
      const w = Math.min(img.naturalWidth - x, (b[2] ?? 0) - x + 2);
      const h = Math.min(img.naturalHeight - y, (b[3] ?? 0) - y + 2);
      if (w > 0 && h > 0) ctx.drawImage(img, x, y, w, h, x, y, w, h);
    });
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'nearest';
    this.show(tex, tex);
  }

  /**
   * Switch worlds: a drawn world replaces the painted pictures and ignores the Classic-only kit
   * layers (seasons, holidays, upgrades, posters, clutter); null brings the painted office back.
   */
  setWorld(world: World | null): void {
    // Only the shown world's rooms are kept: another world's (or Classic) needs none of them.
    if (world?.id !== this.world?.id) clearWorldCanvasCache();
    this.world = world;
    // Idle screens take the world's standby colour: draw every screen again.
    this.screenKeys.fill('');
    const scene = this.lastScene ?? { theme: this.sprites.firstTheme, layers: [] };
    void this.setScene(scene.theme, scene.layers);
  }

  private showWorld(world: World, theme: Theme): void {
    const canvas = worldCanvas(world, theme);
    if (!canvas) return; // no 2D canvas here: keep the room as it is
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'nearest';
    this.show(tex, tex);
  }

  private show(tex: Texture, owned: Texture | null): void {
    const old = this.composed;
    this.composed = owned;
    this.bg.texture = tex;
    LAYOUT.desks.forEach((desk, i) => {
      const f = desk.front;
      const sprite = this.deskFronts[i];
      if (sprite) sprite.texture = cut(tex, f.x, f.y, f.w, f.h);
    });
    old?.destroy(true);
  }

  /** Decoded images are big (about 3.5 MB each): keep only the current time of day's. */
  private forgetOtherThemes(theme: Theme): void {
    for (const file of this.images.keys())
      if (!file.includes(`/${theme}/`)) this.images.delete(file);
  }

  private layerBounds(): Promise<Readonly<Record<string, readonly number[]>>> {
    this.bounds ??= fetch('./assets/kit/bounds.json')
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, readonly number[]>>) : {}))
      .catch(() => ({}));
    return this.bounds;
  }

  /** Loads (once) a file from web/public/assets; a missing file is skipped, not fatal. */
  private image(file: string): Promise<HTMLImageElement | null> {
    let p = this.images.get(file);
    if (!p) {
      p = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = `./assets/${file}`;
      });
      this.images.set(file, p);
    }
    return p;
  }

  /** Show or hide the painted room (hidden in the OBS overlay, where only people are drawn). */
  setBackdrop(visible: boolean): void {
    this.visible = visible;
    this.deskFronts.forEach((f) => (f.visible = visible));
  }

  setMonitor(deskIndex: number, mode: MonitorMode): void {
    this.modes[deskIndex] = mode;
  }

  update(dtMs: number): void {
    this.elapsed += dtMs;
    // Screens change a few times a second at most: redraw only when the picture changes.
    this.screens.forEach((g, i) => {
      const mode = this.modes[i] ?? 'off';
      const key = this.screenKey(i, mode);
      if (key === this.screenKeys[i]) return;
      this.screenKeys[i] = key;
      this.drawScreen(g, i, mode);
    });
    this.drawFx();
  }

  /** An idle screen's colour: the world's dim standby tint, or Classic's near black. */
  private standby(): number {
    return this.world?.monitors.standby ?? C.screenOff;
  }

  private screenKey(deskIndex: number, mode: MonitorMode): string {
    const t = this.elapsed;
    if (mode === 'off') return 'off';
    if (mode === 'away') return `away:${Math.floor(t / 120)}`;
    const scroll = Math.floor(t / (mode === 'code' ? 160 : 900));
    return `${mode}:${scroll}:${mode === 'code' ? Math.floor(t / 500) % 2 : 0}:${deskIndex}`;
  }

  private drawScreen(g: Graphics, deskIndex: number, mode: MonitorMode): void {
    const { w, h } = LAYOUT.desks[deskIndex]?.screen ?? { w: 60, h: 34 };
    g.clear()
      .rect(0, 0, w, h)
      .fill(mode === 'off' ? this.standby() : C.screenOn);
    if (mode === 'off') {
      g.rect(w / 2 - 3, h / 2 - 3, 6, 6).fill(C.screenDot);
      return;
    }
    if (mode === 'away') {
      // Screensaver: a dark screen with one small dot drifting slowly, so it reads as "nobody here".
      g.clear().rect(0, 0, w, h).fill(this.standby());
      const t = this.elapsed / 1000 + deskIndex * 3.7;
      const x = 4 + ((Math.sin(t * 0.7) + 1) / 2) * (w - 12);
      const y = 4 + ((Math.sin(t * 0.45 + 1.3) + 1) / 2) * (h - 12);
      g.rect(Math.round(x), Math.round(y), 4, 4).fill(C.code[deskIndex % C.code.length] as number);
      return;
    }
    const scroll = Math.floor(this.elapsed / (mode === 'code' ? 160 : 900)) + deskIndex * 7;
    for (let line = 0; line < 5; line++) {
      const n = Math.imul(scroll + line, 2654435761) >>> 0;
      const indent = (n >>> 3) % 3;
      let x = 4 + indent * 6;
      for (let tok = 0; tok < 3 && x < w - 8; tok++) {
        const len = 6 + ((n >>> (7 + tok * 3)) % 14);
        const width = Math.min(len, w - 4 - x);
        g.rect(x, 4 + line * 6, width, 2).fill(
          C.code[(n >>> (11 + tok)) % C.code.length] as number,
        );
        x += width + 4;
      }
    }
    if (mode === 'code' && Math.floor(this.elapsed / 500) % 2 === 0)
      g.rect(4, h - 6, 6, 3).fill(C.cream);
  }

  private drawFx(): void {
    const t = this.elapsed;
    // LEDs, the rack light and the steam move in steps: redraw only when a step changes.
    const key =
      [0, 400, 900].map((d) => Math.floor((t + d) / 400) % 2).join('') +
      (Math.floor(t / 500) % 2) +
      [0, 700, 1400].map((d) => Math.floor((((t + d) % 2100) / 2100) * 6)).join('');
    if (key === this.fxKey) return;
    this.fxKey = key;
    const g = this.fx.clear();
    const leds: Array<[number, number, number]> = [
      [1050, 46, 0],
      [1056, 106, 400],
      [1050, 126, 900],
    ];
    for (const [x, y, delay] of leds)
      if (Math.floor((t + delay) / 400) % 2 === 0) g.rect(x, y, 2, 2).fill(C.led);
    if (Math.floor(t / 500) % 2 === 0) g.rect(1008, 222, 8, 4).fill(C.led);
    [0, 700, 1400].forEach((delay, i) => {
      const p = ((t + delay) % 2100) / 2100;
      const stepP = Math.floor(p * 6) / 6;
      g.rect(954 + i * 3, 78 - stepP * 24, 4, 4).fill({ color: C.steam, alpha: 0.8 * (1 - stepP) });
    });
  }
}
