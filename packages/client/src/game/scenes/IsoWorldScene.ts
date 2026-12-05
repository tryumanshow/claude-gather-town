import Phaser from 'phaser';
import { MAP_HEIGHT, MAP_WIDTH, TILE_SIZE, ZONES } from '../mapConfig.ts';
import type { ZoneName } from '../mapConfig.ts';
import type { Scene, SceneAgent, SceneState } from '../../world/sceneModel.ts';
import { EMPTY_SCENE } from '../../world/sceneModel.ts';
import { diffScene } from '../cues.ts';
import { PERSONAS } from '../../world/personas.ts';
import { subscribeScene } from '../../world/sceneFeed.ts';
import { SpriteGenerator } from '../SpriteGenerator.ts';
import { stepPlayer } from '../player.ts';
import { isTyping } from '../../ui/controls.ts';
import type { MapTheme } from '../../ui/background.ts';
import { coverRect, subscribeBackground, subscribeTheme } from '../../ui/background.ts';

/**
 * The office drawn in isometric 2.5D. It reads the same SceneModel as any other renderer: map
 * positions in tile space come in, and this scene only decides how they look. Every prop is drawn
 * in code (no image assets), so the look is the app's own.
 */

const TW = 48; // tile width on screen
const TH = 24; // tile height on screen
const HW = TW / 2;
const HH = TH / 2;
const ORIGIN_X = MAP_HEIGHT * HW;
const ORIGIN_Y = 60; // room for the back walls
const WORLD_W = (MAP_WIDTH + MAP_HEIGHT) * HW;
const WORLD_H = ORIGIN_Y + (MAP_WIDTH + MAP_HEIGHT) * HH;
/** Text is drawn this much larger than the tiles, so it stays readable once the whole map is fitted. */
const TEXT = 1.6;
/** Sprite of the user's own character. */
const PLAYER_TYPE = 'designer';
const px = (size: number): string => `${Math.round(size * TEXT)}px`;

/** Screen position of a point in tile space (tile corners are integers). */
export function isoPoint(tx: number, ty: number): { x: number; y: number } {
  return { x: ORIGIN_X + (tx - ty) * HW, y: ORIGIN_Y + (tx + ty) * HH };
}

const FLOOR: Record<ZoneName | 'hall', [number, number]> = {
  hall: [0xe9e2d3, 0xe1d9c8],
  desks: [0xeadcc4, 0xe2d2b6],
  planning: [0xc9b6e4, 0xc0abdd],
  'code-workshop': [0xb5cdea, 0xaac4e4],
  'message-center': [0xf1c4d6, 0xebb6cb],
  'research-lab': [0xb9e2d8, 0xaddbd0],
  'tool-forge': [0xf0c0b8, 0xeab2a9],
};

/** Ring pulse colour when an agent enters a state (the original app's palette). */
const STATE_RING: Partial<Record<SceneState, number>> = { thinking: 0x9b59b6, acting: 0x3498db, completed: 0x2ecc71, failed: 0xe74c3c };

const TOOL_ICON: Record<string, string> = {
  Read: '📖', Edit: '✏️', Write: '📝', NotebookEdit: '📓', Bash: '💻', Grep: '🔍', Glob: '📂',
  WebSearch: '🌐', WebFetch: '📡', Task: '✨', Agent: '✨', TaskOutput: '📥', TaskStop: '⏹', TodoWrite: '📋', TaskCreate: '📋', TaskUpdate: '✅', TaskList: '📋', TaskGet: '📋', ToolSearch: '🧰',
};

/** How close (screen pixels at zoom 1) your character must be for a name tag to light up. */
const NEAR = 110;

/** Red and blue channel gains per room: warm where people sit, cool where machines work. */
const ZONE_TONE: Record<ZoneName | 'hall', [number, number]> = {
  hall: [1, 1], desks: [1.05, 0.95], 'message-center': [1.06, 0.95], planning: [1.03, 0.98],
  'code-workshop': [0.97, 1.04], 'research-lab': [0.97, 1.04], 'tool-forge': [0.95, 1.06],
};

const STATE_ICON: Record<SceneState, string> = {
  thinking: '💭', acting: '⚡', communicating: '💬', waiting: '✋', completed: '✅', failed: '❌', idle: '',
};

interface Shade { top: number; left: number; right: number }

const GRASS = 0x15291f;
/** The office floor's carpet, also the colour past its edge. */
const CARPET = 0x353c4a;
const CANOPY = [0x1f5a3a, 0x24693f, 0x2d7a49] as const;
/** How far, in tiles, the grounds reach past the office: enough to fill any panel shape. */
const GROUNDS = 40;
/** The street runs along the office's east side, this many tiles out. */
const STREET = { from: MAP_WIDTH + 5, to: MAP_WIDTH + 8 };

/** Deterministic pseudo-random numbers, so the grounds look the same on every launch. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Face colours of a box: a lit top, the base colour on the left, a darker right. */
function shade(base: number, light = 1.12, dark = 0.72): Shade {
  const c = Phaser.Display.Color.IntegerToColor(base);
  const scale = (f: number): number => Phaser.Display.Color.GetColor(Math.min(255, c.red * f), Math.min(255, c.green * f), Math.min(255, c.blue * f));
  return { top: scale(light), left: base, right: scale(dark) };
}

interface IsoAgent {
  container: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Sprite;
  icon: Phaser.GameObjects.Text;
  ring: Phaser.GameObjects.Ellipse;
  /** Name tag, drawn above all furniture and kept on the character each frame. */
  nameplate: Phaser.GameObjects.Container;
  breathing: Phaser.Tweens.Tween;
  type: string;
  resident: boolean;
  bubble: Phaser.GameObjects.Container | null;
  walk: Phaser.Tweens.Tween | null;
}

export class IsoWorldScene extends Phaser.Scene {
  private agents = new Map<string, IsoAgent>();
  private shown: Scene = EMPTY_SCENE;
  private focusKey: string | null = null;
  private alive = false;
  /** The user's own character, in tile space; it starts at the user's desk. */
  private player: {
    container: Phaser.GameObjects.Container;
    sprite: Phaser.GameObjects.Sprite;
    name: Phaser.GameObjects.Text;
    at: { x: number; y: number };
    bubble: Phaser.GameObjects.Container | null;
    lastDust: number;
  } | null = null;
  private keysDown = new Set<string>();
  private monitors: Phaser.GameObjects.Image[] = [];
  private racks: Phaser.GameObjects.Image[] = [];
  private lampGlows: Phaser.GameObjects.Ellipse[] = [];
  private mug: { x: number; y: number } | null = null;
  /** The room your character is in, its name shown as a banner on entry. */
  private zoneHere: ZoneName | 'hall' | null = null;
  private banner: Phaser.GameObjects.Text | null = null;
  private tone: Phaser.FX.ColorMatrix | null = null;
  /** The drawn surroundings of each theme; only the chosen one shows, and none under an uploaded picture. */
  private gardenObjects: Phaser.GameObjects.GameObject[] = [];
  private officeObjects: Phaser.GameObjects.GameObject[] = [];
  private theme: MapTheme = 'office';
  private hasPicture = false;
  private backdrop: Phaser.GameObjects.Image | null = null;
  private backdropCount = 0;

  constructor() {
    super({ key: 'IsoWorldScene' });
  }

  create(): void {
    SpriteGenerator.generateAllSprites(this);
    SpriteGenerator.createAnimations(this);
    this.alive = true;

    const firstGarden = this.children.list.length;
    this.buildSurroundings();
    this.gardenObjects = this.children.list.slice(firstGarden);
    const firstOffice = this.children.list.length;
    this.buildOfficeFloor();
    this.officeObjects = this.children.list.slice(firstOffice);
    this.buildFloor();
    this.buildWalls();
    this.buildFurniture();
    this.buildLabels();
    this.setupCamera();
    this.spawnPlayer();
    this.listenToKeys();
    this.startAmbience();

    const unsubscribeBackground = subscribeBackground((dataUrl) => {
      if (this.alive) this.setBackdrop(dataUrl);
    });
    const unsubscribeTheme = subscribeTheme((next) => {
      this.theme = next;
      if (this.alive) this.showSurroundings();
    });
    this.events.once('shutdown', () => {
      unsubscribeBackground();
      unsubscribeTheme();
    });
    const unsubscribe = subscribeScene((model) => {
      if (this.alive) this.reconcile(model);
    });
    this.events.once('shutdown', () => {
      this.alive = false;
      unsubscribe();
    });
  }

  update(time: number, delta: number): void {
    this.movePlayer(delta / 1000, time);
    const you = this.player?.container;
    if (this.banner?.active) {
      const view = this.cameras.main.worldView;
      this.banner.setPosition(view.centerX, view.top + 40 / this.cameras.main.zoom).setScale(1 / this.cameras.main.zoom / TEXT);
    }
    if (this.player?.bubble?.active) this.placeBubble(this.player.bubble, this.player.container.x, this.player.container.y);
    for (const [key, agent] of this.agents) {
      agent.nameplate.setPosition(agent.container.x, agent.container.y).setScale(agent.container.scale);
      if (agent.bubble?.active) this.placeBubble(agent.bubble, agent.container.x, agent.container.y);
      // Walking up to someone lights up their name tag, and shows an idle teammate's name.
      const near = you !== undefined && Math.hypot(you.x - agent.container.x, you.y - agent.container.y) < NEAR;
      agent.nameplate.setVisible(!agent.resident || near).setAlpha(near ? 1 : 0.85);
      const focused = key === this.focusKey;
      agent.ring.setVisible(focused);
      if (focused) agent.ring.setScale(1 + Math.sin(time / 220) * 0.12);
    }
  }

  /** An uploaded picture behind the office in place of the drawn grounds; null brings the grounds back. */
  private setBackdrop(dataUrl: string | null): void {
    this.backdrop?.destroy();
    this.backdrop = null;
    this.hasPicture = dataUrl !== null;
    this.showSurroundings();
    if (!dataUrl) return;
    const key = `backdrop-${++this.backdropCount}`;
    this.textures.once(`addtexture-${key}`, () => {
      if (!this.alive || `backdrop-${this.backdropCount}` !== key) return;
      this.backdrop = this.add.image(0, 0, key).setDepth(-20);
      this.fitBackdrop();
    });
    this.textures.addBase64(key, dataUrl);
  }

  private showSurroundings(): void {
    const show = (objects: Phaser.GameObjects.GameObject[], visible: boolean): void => {
      for (const object of objects) (object as unknown as Phaser.GameObjects.Components.Visible).setVisible(visible);
    };
    show(this.gardenObjects, !this.hasPicture && this.theme === 'garden');
    show(this.officeObjects, !this.hasPicture && this.theme === 'office');
    this.cameras.main.setBackgroundColor(this.theme === 'garden' ? GRASS : CARPET);
  }

  /**
   * The rest of the office floor around the team's room: carpet, a walkway, other teams' desks,
   * plants and pools of ceiling light. Decoration only, from a fixed seed.
   */
  private buildOfficeFloor(): void {
    const floor = this.add.graphics().setDepth(-10);
    const diamond = (x0: number, y0: number, x1: number, y1: number): Phaser.Math.Vector2[] =>
      [isoPoint(x0, y0), isoPoint(x1, y0), isoPoint(x1, y1), isoPoint(x0, y1)].map((p) => new Phaser.Math.Vector2(p.x, p.y));
    floor.fillStyle(CARPET, 1);
    floor.fillPoints(diamond(-GROUNDS, -GROUNDS, MAP_WIDTH + GROUNDS, MAP_HEIGHT + GROUNDS), true);
    floor.lineStyle(1, 0x3f4757, 0.45);
    for (let t = -GROUNDS; t <= MAP_WIDTH + GROUNDS; t += 1) {
      const a = isoPoint(t, -GROUNDS);
      const b = isoPoint(t, MAP_HEIGHT + GROUNDS);
      floor.lineBetween(a.x, a.y, b.x, b.y);
    }
    for (let t = -GROUNDS; t <= MAP_HEIGHT + GROUNDS; t += 1) {
      const a = isoPoint(-GROUNDS, t);
      const b = isoPoint(MAP_WIDTH + GROUNDS, t);
      floor.lineBetween(a.x, a.y, b.x, b.y);
    }
    // A light walkway around the team's room, and the corridor to the lifts where the street was.
    floor.fillStyle(0x8f96a3, 1);
    floor.fillPoints(diamond(-2, -2, MAP_WIDTH + 2, MAP_HEIGHT + 2), true);
    floor.fillStyle(0x7d8492, 1);
    floor.fillPoints(diamond(STREET.from, -GROUNDS, STREET.to, MAP_HEIGHT + GROUNDS), true);

    const random = seeded(11);
    const desk = this.boxTexture('iso_desk', 1.6, 0.8, 14, shade(0xb98a5a));
    const monitor = this.boxTexture('iso_monitor', 0.5, 0.12, 14, { top: 0x2b2f3a, left: 0x5fa8e8, right: 0x1f232b });
    const chair = this.boxTexture('iso_chair', 0.5, 0.5, 10, shade(0x3b4252));
    const pot = this.boxTexture('iso_pot', 0.4, 0.4, 9, shade(0xb5653a));
    const onCorridor = (tx: number): boolean => tx > STREET.from - 1.5 && tx < STREET.to + 1.5;
    const nearOffice = (tx: number, ty: number): boolean => tx > -5 && tx < MAP_WIDTH + 4 && ty > -5 && ty < MAP_HEIGHT + 4;
    // Behind the back walls a piece must stay under them; in front it sorts by screen position.
    const depthAt = (tx: number, ty: number, y: number): number => (tx < 0 || ty < 0 ? 0.5 : y);

    let pods = 0;
    while (pods < 70) {
      const tx = Math.round(-GROUNDS + 3 + random() * (MAP_WIDTH + GROUNDS * 2 - 8));
      const ty = Math.round(-GROUNDS + 3 + random() * (MAP_HEIGHT + GROUNDS * 2 - 8));
      if (onCorridor(tx) || onCorridor(tx + 4) || nearOffice(tx, ty) || nearOffice(tx + 4, ty + 3)) continue;
      pods++;
      // Two facing pairs of desks with their monitors and chairs.
      for (const [dx, dy] of [[0, 0], [2, 0], [0, 2], [2, 2]] as const) {
        const x = tx + dx;
        const y = ty + dy;
        const deskImage = this.placeBox(x, y, 1.6, 0.8, desk);
        deskImage.setDepth(depthAt(x, y, deskImage.depth));
        const screen = this.placeBox(x + 0.5, y + 0.1, 0.5, 0.12, monitor, 14);
        screen.setDepth(depthAt(x, y, screen.depth));
        const seat = this.placeBox(x + 0.55, y + 1.05, 0.5, 0.5, chair);
        seat.setDepth(depthAt(x, y, seat.depth));
      }
    }
    for (let i = 0; i < 90; i++) {
      const tx = -GROUNDS + 2 + random() * (MAP_WIDTH + GROUNDS * 2 - 4);
      const ty = -GROUNDS + 2 + random() * (MAP_HEIGHT + GROUNDS * 2 - 4);
      if (nearOffice(tx, ty)) continue;
      const { x, y } = isoPoint(tx, ty);
      // Pools of ceiling light on the carpet.
      this.add.ellipse(x, y, 120, 60, 0xfff3d1, 0.07).setDepth(-9);
      if (i % 3 !== 0 || onCorridor(tx)) continue;
      const potImage = this.placeBox(tx, ty, 0.4, 0.4, pot);
      const depth = depthAt(tx, ty, potImage.depth);
      potImage.setDepth(depth);
      this.add.circle(x, y - 22, 11, 0x3e9b4f).setDepth(depth + 0.1);
      this.add.circle(x - 6, y - 16, 8, 0x4cb35e).setDepth(depth + 0.2);
      this.add.circle(x + 6, y - 15, 8, 0x45a856).setDepth(depth + 0.2);
    }
  }

  /** Makes the backdrop cover everything the camera shows. */
  private fitBackdrop(): void {
    if (!this.backdrop) return;
    const view = this.cameras.main.worldView;
    const rect = coverRect(this.backdrop.width, this.backdrop.height, view.width, view.height);
    this.backdrop.setPosition(view.x + rect.x, view.y + rect.y).setDisplaySize(rect.width, rect.height);
  }

  // ---- You ---------------------------------------------------------------------------------

  private spawnPlayer(): void {
    const at = { x: 24.4, y: 14.8 };
    const { x, y } = isoPoint(at.x, at.y);
    const sprite = this.add.sprite(0, 0, `char_${PLAYER_TYPE}`, 1).setOrigin(0.5, 1).setScale(SpriteGenerator.SCALE);
    sprite.play(`${PLAYER_TYPE}_idle`);
    const shadow = this.add.ellipse(0, 0, 30, 12, 0x000000, 0.22);
    const name = this.add.text(0, 8, 'You', {
      fontFamily: '-apple-system, "Segoe UI", sans-serif', fontSize: px(12), fontStyle: 'bold', color: '#1d2233',
      backgroundColor: '#FFD54F', padding: { x: 6, y: 2 }, resolution: 2,
    }).setOrigin(0.5, 0);
    const container = this.add.container(x, y, [shadow, sprite]).setDepth(y + 5);
    // Above all furniture, so the user never loses their own character behind a desk.
    name.setPosition(x, y + 8).setDepth(90001);
    this.player = { container, sprite, name, at, bubble: null, lastDust: 0 };
  }

  private movePlayer(seconds: number, time: number): void {
    if (!this.player) return;
    const { position, facing } = stepPlayer(this.player.at, this.keysDown, seconds);
    this.player.sprite.play(facing ? `${PLAYER_TYPE}_walk_${facing}` : `${PLAYER_TYPE}_idle`, true);
    if (!facing) return;
    this.player.at = position;
    const { x, y } = isoPoint(position.x, position.y);
    this.player.container.setPosition(x, y).setDepth(y + 5);
    this.player.name.setPosition(x, y + 8);
    if (time - this.player.lastDust > 120) {
      this.player.lastDust = time;
      this.dust(x, y);
    }
    this.enterZone(position);
  }

  /** On entering a room: its name as a banner, and the room's colour tone (warm desks, cool machine rooms). */
  private enterZone(at: { x: number; y: number }): void {
    const zone = this.zoneAt(at.x, at.y);
    if (zone === this.zoneHere) return;
    this.zoneHere = zone;
    this.tone?.reset();
    const [r, b] = ZONE_TONE[zone];
    this.tone?.set([r, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0]);
    if (zone === 'hall') return;
    const label = ZONES.find((z) => z.name === zone)!;
    this.banner?.destroy();
    const banner = this.add.text(0, 0, label.label, {
      fontFamily: '-apple-system, "Segoe UI", sans-serif', fontSize: px(18), fontStyle: 'bold', color: '#ffffff',
      backgroundColor: `${label.color}dd`, padding: { x: 14, y: 6 }, resolution: 2,
    }).setOrigin(0.5).setDepth(99000).setAlpha(0);
    this.banner = banner;
    this.tweens.add({ targets: banner, alpha: 1, duration: 200, hold: 1400, yoyo: true, onComplete: () => banner.destroy() });
  }

  /** Office life: flickering monitors, blinking server lights, breathing lamps, drifting dust, steam over your mug, a vignette. */
  private startAmbience(): void {
    for (const screen of this.monitors) {
      this.tweens.add({ targets: screen, alpha: 0.82, duration: Phaser.Math.Between(120, 260), yoyo: true, repeat: -1, repeatDelay: Phaser.Math.Between(2500, 7000), delay: Phaser.Math.Between(0, 4000) });
    }
    for (const rack of this.racks) {
      for (let i = 0; i < 3; i++) {
        const led = this.add.rectangle(rack.x - 4 + i * 4, rack.y - 30 + i * 6, 2.5, 2.5, i === 1 ? 0xff6b6b : 0x5dff9a).setDepth(rack.depth + 0.1);
        this.tweens.add({ targets: led, alpha: 0.15, duration: Phaser.Math.Between(300, 900), yoyo: true, repeat: -1, delay: Phaser.Math.Between(0, 900) });
      }
    }
    for (const glow of this.lampGlows) {
      this.tweens.add({ targets: glow, alpha: 0.6, scale: 1.08, duration: 2200, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: Phaser.Math.Between(0, 2000) });
    }
    this.time.addEvent({
      delay: 450, loop: true, callback: () => {
        const { x, y } = isoPoint(Phaser.Math.FloatBetween(1, MAP_WIDTH - 1), Phaser.Math.FloatBetween(1, MAP_HEIGHT - 1));
        const mote = this.add.circle(x, y - Phaser.Math.Between(10, 60), 1.5, 0xfff3d6, 0.5).setDepth(97000);
        this.tweens.add({ targets: mote, x: x + Phaser.Math.Between(-20, 20), y: mote.y - Phaser.Math.Between(20, 50), alpha: 0, duration: Phaser.Math.Between(2500, 4500), onComplete: () => mote.destroy() });
      },
    });
    if (this.mug) {
      const { x, y } = this.mug;
      this.add.rectangle(x, y - 16, 6, 7, 0xf5f5f5).setDepth(y + 2);
      this.time.addEvent({
        delay: 600, loop: true, callback: () => {
          const puff = this.add.circle(x + Phaser.Math.Between(-2, 2), y - 22, 2.5, 0xffffff, 0.45).setDepth(y + 3);
          this.tweens.add({ targets: puff, y: puff.y - 22, x: puff.x + Phaser.Math.Between(-5, 5), alpha: 0, scale: 2, duration: 1600, onComplete: () => puff.destroy() });
        },
      });
    }
    if (this.renderer.type === Phaser.WEBGL) {
      this.cameras.main.postFX.addVignette(0.5, 0.5, 0.95, 0.3);
      this.tone = this.cameras.main.postFX.addColorMatrix();
    }
  }

  private dust(x: number, y: number): void {
    for (let i = 0; i < Phaser.Math.Between(1, 3); i++) {
      const puff = this.add.circle(x + Phaser.Math.Between(-6, 6), y + Phaser.Math.Between(-2, 2), Phaser.Math.Between(1, 2) * 1.5, 0xccbbaa, 0.45).setDepth(y + 1);
      this.tweens.add({
        targets: puff, x: puff.x + Phaser.Math.Between(-8, 8), y: puff.y + Phaser.Math.Between(-10, -3), alpha: 0, scale: 0.3,
        duration: Phaser.Math.Between(250, 450), onComplete: () => puff.destroy(),
      });
    }
  }

  /**
   * Arrow keys and WASD walk the player unless the user is typing. `/` or Enter jumps to the prompt,
   * Escape leaves it. Window listeners, because the prompt input keeps keyboard focus most of the time.
   */
  private listenToKeys(): void {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (!isTyping()) this.keysDown.add(e.code);
      if ((e.key === '/' || e.key === 'Enter') && !isTyping()) {
        e.preventDefault();
        document.querySelector<HTMLTextAreaElement>('[aria-label="Prompt"]')?.focus();
      }
      if (e.key === 'Escape') (document.activeElement as HTMLElement | null)?.blur();
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      this.keysDown.delete(e.code);
    };
    // Typing must not leave a movement key held.
    const onFocusIn = (): void => {
      if (isTyping()) this.keysDown.clear();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('focusin', onFocusIn);
    this.events.once('shutdown', () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('focusin', onFocusIn);
    });
  }

  // ---- World -------------------------------------------------------------------------------

  private zoneAt(tx: number, ty: number): ZoneName | 'hall' {
    let found: ZoneName | 'hall' = 'hall';
    for (const zone of ZONES) {
      if (tx >= zone.x && tx < zone.x + zone.width && ty >= zone.y && ty < zone.y + zone.height) found = zone.name;
    }
    return found;
  }

  private floorTexture(zone: ZoneName | 'hall', alt: boolean): string {
    const key = `iso_floor_${zone}_${alt ? 1 : 0}`;
    if (this.textures.exists(key)) return key;
    const color = FLOOR[zone][alt ? 1 : 0];
    const g = this.add.graphics();
    g.fillStyle(color, 1);
    g.fillPoints([{ x: HW, y: 0 }, { x: TW, y: HH }, { x: HW, y: TH }, { x: 0, y: HH }], true);
    g.lineStyle(1, 0x000000, 0.06);
    g.strokePoints([{ x: HW, y: 0 }, { x: TW, y: HH }, { x: HW, y: TH }, { x: 0, y: HH }], true);
    g.generateTexture(key, TW, TH);
    g.destroy();
    return key;
  }

  /** Night grounds around the office: lawn, a pavement ring, a street, lamps and trees. Decoration only. */
  private buildSurroundings(): void {
    this.buildGround();
    this.buildLamps();
    this.buildTrees();
  }

  private buildGround(): void {
    const ground = this.add.graphics().setDepth(-10);
    const diamond = (x0: number, y0: number, x1: number, y1: number): Phaser.Math.Vector2[] =>
      [isoPoint(x0, y0), isoPoint(x1, y0), isoPoint(x1, y1), isoPoint(x0, y1)].map((p) => new Phaser.Math.Vector2(p.x, p.y));

    ground.fillStyle(GRASS, 1);
    ground.fillPoints(diamond(-GROUNDS, -GROUNDS, MAP_WIDTH + GROUNDS, MAP_HEIGHT + GROUNDS), true);
    ground.lineStyle(1, 0x2a4a38, 0.35);
    for (let t = -GROUNDS; t <= MAP_WIDTH + GROUNDS; t += 2) {
      const a = isoPoint(t, -GROUNDS);
      const b = isoPoint(t, MAP_HEIGHT + GROUNDS);
      ground.lineBetween(a.x, a.y, b.x, b.y);
    }
    for (let t = -GROUNDS; t <= MAP_HEIGHT + GROUNDS; t += 2) {
      const a = isoPoint(-GROUNDS, t);
      const b = isoPoint(MAP_WIDTH + GROUNDS, t);
      ground.lineBetween(a.x, a.y, b.x, b.y);
    }

    ground.fillStyle(0x3a4050, 1);
    ground.fillPoints(diamond(-2, -2, MAP_WIDTH + 2, MAP_HEIGHT + 2), true);
    ground.fillStyle(0x23262f, 1);
    ground.fillPoints(diamond(STREET.from, -GROUNDS, STREET.to, MAP_HEIGHT + GROUNDS), true);
    ground.lineStyle(2, 0xd9c46a, 0.6);
    const mid = (STREET.from + STREET.to) / 2;
    for (let ty = -GROUNDS; ty < MAP_HEIGHT + GROUNDS; ty += 3) {
      const a = isoPoint(mid, ty);
      const b = isoPoint(mid, ty + 1.5);
      ground.lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  /** Lamps along the pavement on the open (front) sides, each with a warm pool of light. */
  private buildLamps(): void {
    const lampSpots: Array<[number, number]> = [];
    for (let tx = 2; tx < MAP_WIDTH; tx += 6) lampSpots.push([tx, MAP_HEIGHT + 1]);
    for (let ty = 2; ty < MAP_HEIGHT; ty += 6) lampSpots.push([MAP_WIDTH + 1, ty]);
    for (const [lx, ly] of lampSpots) {
      const { x, y } = isoPoint(lx, ly);
      this.lampGlows.push(this.add.ellipse(x, y, 90, 45, 0xffd27a, 0.12).setDepth(-8));
      this.add.rectangle(x, y, 3, 34, 0x2b2f3a).setOrigin(0.5, 1).setDepth(y);
      this.add.circle(x, y - 36, 5, 0xffe3a3).setDepth(y + 0.1);
    }
  }

  /** Trees scattered over the lawn, clear of the pavement and the street. */
  private buildTrees(): void {
    const random = seeded(7);
    const onStreet = (tx: number): boolean => tx > STREET.from - 1.5 && tx < STREET.to + 1.5;
    const nearOffice = (tx: number, ty: number): boolean => tx > -4 && tx < MAP_WIDTH + 3 && ty > -4 && ty < MAP_HEIGHT + 3;
    let placed = 0;
    while (placed < 160) {
      const tx = -GROUNDS + 2 + random() * (MAP_WIDTH + GROUNDS * 2 - 4);
      const ty = -GROUNDS + 2 + random() * (MAP_HEIGHT + GROUNDS * 2 - 4);
      if (onStreet(tx) || nearOffice(tx, ty)) continue;
      placed++;
      const { x, y } = isoPoint(tx, ty);
      // Behind the back walls a tree must stay under them; in front it sorts by screen position.
      const depth = tx < 0 || ty < 0 ? 0.5 : y;
      const size = 0.8 + random() * 0.6;
      this.add.ellipse(x, y, 34 * size, 14 * size, 0x000000, 0.25).setDepth(depth);
      this.add.rectangle(x, y, 5 * size, 16 * size, 0x5a3b28).setOrigin(0.5, 1).setDepth(depth);
      this.add.circle(x, y - 26 * size, 15 * size, CANOPY[0]).setDepth(depth + 0.01);
      this.add.circle(x - 8 * size, y - 20 * size, 11 * size, CANOPY[1]).setDepth(depth + 0.02);
      this.add.circle(x + 7 * size, y - 31 * size, 10 * size, CANOPY[2]).setDepth(depth + 0.03);
    }
  }

  private buildFloor(): void {
    for (let ty = 0; ty < MAP_HEIGHT; ty++) {
      for (let tx = 0; tx < MAP_WIDTH; tx++) {
        const { x, y } = isoPoint(tx, ty);
        this.add.image(x, y, this.floorTexture(this.zoneAt(tx, ty), (tx + ty) % 2 === 1)).setOrigin(0.5, 0).setDepth(0);
      }
    }
  }

  /**
   * An isometric box texture: footprint `w` x `d` tiles, `h` pixels tall. Returns the key and the
   * origin that puts the footprint's north corner on the placement point.
   */
  private boxTexture(key: string, w: number, d: number, h: number, colors: Shade, decorate?: (g: Phaser.GameObjects.Graphics, ox: number, oy: number) => void): { key: string; origin: [number, number] } {
    const ox = d * HW;
    const oy = h;
    const width = Math.ceil((w + d) * HW);
    const height = Math.ceil((w + d) * HH + h);
    if (!this.textures.exists(key)) {
      const n = { x: ox, y: 0 };
      const e = { x: ox + w * HW, y: w * HH };
      const s = { x: ox + (w - d) * HW, y: (w + d) * HH };
      const wv = { x: 0, y: d * HH };
      const down = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x, y: p.y + h });
      const g = this.add.graphics();
      g.fillStyle(colors.left, 1);
      g.fillPoints([wv, s, down(s), down(wv)], true);
      g.fillStyle(colors.right, 1);
      g.fillPoints([s, e, down(e), down(s)], true);
      g.fillStyle(colors.top, 1);
      g.fillPoints([n, e, s, wv], true);
      g.lineStyle(1, 0x000000, 0.18);
      g.strokePoints([n, e, down(e), down(s), down(wv), wv], true);
      g.lineBetween(s.x, s.y, s.x, s.y + h);
      decorate?.(g, ox, oy);
      g.generateTexture(key, width, height);
      g.destroy();
    }
    return { key, origin: [ox / width, oy / height] };
  }

  /** Places a box with its footprint's north corner at tile point (tx, ty), lifted by `lift` pixels. */
  private placeBox(tx: number, ty: number, w: number, d: number, box: { key: string; origin: [number, number] }, lift = 0): Phaser.GameObjects.Image {
    const { x, y } = isoPoint(tx, ty);
    const front = isoPoint(tx + w, ty + d).y;
    return this.add.image(x, y - lift, box.key).setOrigin(...box.origin).setDepth(front + lift * 0.01);
  }

  private buildWalls(): void {
    const wall = shade(0xd8d2c6, 1.08, 0.8);
    const back = this.boxTexture('iso_wall_x', 1, 0.2, 46, wall);
    const side = this.boxTexture('iso_wall_y', 0.2, 1, 46, wall);
    for (let tx = 0; tx < MAP_WIDTH; tx++) this.placeBox(tx, -0.2, 1, 0.2, back).setDepth(1);
    for (let ty = 0; ty < MAP_HEIGHT; ty++) this.placeBox(-0.2, ty, 0.2, 1, side).setDepth(1);
    // A window strip on the back wall.
    for (let tx = 2; tx < MAP_WIDTH - 2; tx += 4) {
      const { x, y } = isoPoint(tx + 0.5, 0);
      const pane = this.add.graphics().setDepth(2);
      pane.fillStyle(0x9ad1f5, 0.9);
      pane.fillPoints([{ x, y: y - 34 }, { x: x + HW * 1.6, y: y - 34 + HH * 1.6 }, { x: x + HW * 1.6, y: y - 14 + HH * 1.6 }, { x, y: y - 14 }], true);
    }
  }

  private buildFurniture(): void {
    const wood = shade(0xb98a5a);
    const desk = this.boxTexture('iso_desk', 1.6, 0.8, 14, wood);
    const monitor = this.boxTexture('iso_monitor', 0.5, 0.12, 14, { top: 0x2b2f3a, left: 0x5fa8e8, right: 0x1f232b });
    for (const { seat: { x: sx, y: sy } } of PERSONAS) {
      this.placeBox(sx - 0.3, sy - 1.1, 1.6, 0.8, desk);
      this.monitors.push(this.placeBox(sx + 0.2, sy - 1.0, 0.5, 0.12, monitor, 14));
    }

    // Code workshop: a hot desk behind each spot where an editing agent stands.
    for (const [sx, sy] of ZONES.find((z) => z.name === 'code-workshop')?.spots ?? []) {
      this.placeBox(sx, sy - 1, 1.6, 0.8, desk);
      this.monitors.push(this.placeBox(sx + 0.5, sy - 0.9, 0.5, 0.12, monitor, 14));
    }

    // Planning: a meeting table and a whiteboard on the back wall.
    this.placeBox(23, 3, 3, 4, this.boxTexture('iso_table', 3, 4, 12, shade(0x7a4e2d)));
    const board = this.boxTexture('iso_board', 4, 0.15, 34, { top: 0xf5f5f0, left: 0xf2f2ec, right: 0xb9b9b0 }, (g, ox, oy) => {
      const colors = [0xf6d365, 0x8fd3f4, 0xf5a3a3, 0xa8e6a1];
      for (let i = 0; i < 6; i++) {
        g.fillStyle(colors[i % colors.length]!, 1);
        g.fillRect(ox + 4 + i * 13, oy - 26 + i * 6.5, 8, 8);
      }
    });
    this.placeBox(22.5, 1, 4, 0.15, board);

    // Research lab: bookshelves along the back wall, a reading table in the middle.
    const shelf = this.boxTexture('iso_shelf', 1.6, 0.45, 44, shade(0x8a5a33), (g) => {
      const books = [0xe74c3c, 0x3498db, 0xf1c40f, 0x2ecc71, 0x9b59b6];
      for (let row = 0; row < 3; row++) {
        for (let i = 0; i < 5; i++) {
          g.fillStyle(books[(i + row) % books.length]!, 1);
          const bx = 3 + i * 3.4;
          g.fillRect(bx, 0.45 * HH + 6 + row * 13 + bx * 0.5, 2.4, 9);
        }
      }
    });
    for (let tx = 1.3; tx < 9; tx += 2.2) this.placeBox(tx, 1.05, 1.6, 0.45, shelf);
    this.placeBox(4, 4, 2, 1, this.boxTexture('iso_readtable', 2, 1, 10, shade(0x9c7650)));

    // Tool forge: server racks with status lights along the back wall.
    const rack = this.boxTexture('iso_rack', 0.8, 0.8, 46, shade(0x3a3f4b), (g) => {
      for (let i = 0; i < 6; i++) {
        g.fillStyle(i % 3 === 0 ? 0xff6b6b : 0x5dff9a, 1);
        g.fillRect(6, 0.8 * HH + 8 + i * 6, 3, 2);
      }
    });
    for (let tx = 11.5; tx < 19.5; tx += 1.4) this.racks.push(this.placeBox(tx, 1.05, 0.8, 0.8, rack));

    // Your desk: two monitors, and a sofa where agents wait for your answer.
    this.placeBox(23.2, 12.6, 2.4, 1, this.boxTexture('iso_mydesk', 2.4, 1, 14, shade(0x8d5a3b)));
    this.monitors.push(this.placeBox(23.6, 12.7, 0.5, 0.12, monitor, 14), this.placeBox(24.6, 12.7, 0.5, 0.12, monitor, 14));
    this.mug = isoPoint(25.3, 13);
    this.placeBox(26.3, 14, 1, 3, this.boxTexture('iso_sofa', 1, 3, 12, shade(0xe07b39)));

    // Plants.
    const pot = this.boxTexture('iso_pot', 0.4, 0.4, 9, shade(0xb5653a));
    const plantSpots: Array<[number, number]> = [[9.4, 7.3], [20.3, 7.3], [20.3, 10.3], [9.4, 17.6], [27.3, 10], [27.3, 18.4], [1.3, 7.4], [20.3, 18.4]];
    for (const [px, py] of plantSpots) {
      const potImage = this.placeBox(px, py, 0.4, 0.4, pot);
      const { x, y } = isoPoint(px + 0.2, py + 0.2);
      this.add.circle(x, y - 22, 11, 0x3e9b4f).setDepth(potImage.depth + 0.1);
      this.add.circle(x - 6, y - 16, 8, 0x4cb35e).setDepth(potImage.depth + 0.2);
      this.add.circle(x + 6, y - 15, 8, 0x45a856).setDepth(potImage.depth + 0.2);
    }
  }

  private buildLabels(): void {
    // On each room's front edge, where nothing tall stands in front of it.
    for (const zone of ZONES) {
      const { x, y } = isoPoint(zone.x + zone.width / 2, zone.y + zone.height - 0.4);
      this.zoneLabel(x, y, zone.label, zone.color, 12);
    }
  }

  private zoneLabel(x: number, y: number, text: string, color: string, size: number): void {
    this.add.text(x, y, text, {
      fontFamily: '-apple-system, "Segoe UI", sans-serif', fontSize: px(size), fontStyle: 'bold',
      color: '#ffffff', backgroundColor: color, padding: { x: 6, y: 3 }, resolution: 2,
    }).setOrigin(0.5).setAlpha(0.92).setDepth(90000);
  }

  private setupCamera(): void {
    const fit = (): void => {
      const cam = this.cameras.main;
      const pad = 16;
      cam.setZoom(Math.min((this.scale.width - pad * 2) / WORLD_W, (this.scale.height - pad * 2) / WORLD_H));
      cam.centerOn(WORLD_W / 2, WORLD_H / 2);
      // worldView updates on the next frame; fit the backdrop to it then.
      this.time.delayedCall(0, () => this.fitBackdrop());
    };
    fit();
    this.scale.on('resize', fit);
    this.events.once('shutdown', () => this.scale.off('resize', fit));
  }

  // ---- Agents ------------------------------------------------------------------------------

  /** Screen position of a SceneModel point (2D map pixels). */
  private toScreen(agent: { x: number; y: number }): { x: number; y: number } {
    return isoPoint(agent.x / TILE_SIZE, agent.y / TILE_SIZE);
  }

  /** Plays the cues that take the screen from what it shows to `scene`. */
  private reconcile(scene: Scene): void {
    const cues = diffScene(this.shown, scene);
    const byKey = new Map(scene.agents.map((a) => [a.key, a]));
    // While past runs load, characters only take their places; the effects are for live events.
    const live = scene.live;
    for (const cue of cues) {
      switch (cue.kind) {
        case 'spawn': this.spawn(byKey.get(cue.key)!, live && cue.burst); break;
        case 'walk': this.walk(byKey.get(cue.key)!); break;
        case 'state': this.setState(cue.key, cue.state, live); break;
        case 'celebrate': if (live) this.celebrate(cue.key); break;
        case 'tool': if (live) this.toolCue(cue.key, cue.tool); break;
        case 'say': if (live) this.say(cue.key, cue.text); break;
        case 'despawn': this.despawn(cue.key, live); break;
        case 'mail': if (live) this.mail(cue.from, cue.to); break;
        case 'youSay': if (live) this.youSay(cue.text); break;
      }
    }
    this.shown = scene;
    this.focusKey = scene.agents.find((a) => a.focused)?.key ?? null;
  }

  private spawn(agent: SceneAgent, burst: boolean): void {
    const type = this.textures.exists(`char_${agent.spriteType}`) ? agent.spriteType : 'single';
    const { x, y } = this.toScreen(agent);
    const color = Phaser.Display.Color.HexStringToColor(agent.color).color;

    const ring = this.add.ellipse(0, 0, 40, 18).setStrokeStyle(3, 0xffd54f, 1).setVisible(false);
    const shadow = this.add.ellipse(0, 0, 30, 12, 0x000000, 0.22);
    const sprite = this.add.sprite(0, 0, `char_${type}`, 1).setOrigin(0.5, 1).setScale(SpriteGenerator.SCALE);
    sprite.play(`${type}_idle`);
    const name = this.add.text(0, 8, agent.label, {
      fontFamily: '-apple-system, "Segoe UI", sans-serif', fontSize: px(12), fontStyle: 'bold', color: '#ffffff',
      backgroundColor: '#1d2233', padding: { x: 5, y: 2 }, align: 'center', resolution: 2,
    }).setOrigin(0.5, 0);
    const tag = this.add.rectangle(0, 6, 26, 3, color).setOrigin(0.5, 0);
    const icon = this.add.text(18, -56, '', { fontSize: px(16), resolution: 2 }).setOrigin(0.5);

    const container = this.add.container(x, y, [ring, shadow, sprite, icon]).setDepth(y + 5);
    const nameplate = this.add.container(x, y, [tag, name]).setDepth(80000);
    // An idle teammate is decoration, not an agent: dimmed and unnamed so working agents stand out.
    if (agent.resident) {
      container.setAlpha(0.5);
      nameplate.setVisible(false);
    }
    // Breathing while standing still.
    const breathing = this.tweens.add({ targets: sprite, scaleY: SpriteGenerator.SCALE * 1.03, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: Math.random() * 1400 });
    container.setScale(0);
    this.tweens.add({ targets: container, scale: 1, duration: 350, ease: 'Back.easeOut' });
    if (burst) {
      this.sparkles(x, y - 20, color);
      this.ringPulse(x, y, color);
    }
    this.agents.set(agent.key, { container, sprite, icon, ring, nameplate, breathing, type, resident: agent.resident, bubble: null, walk: null });
  }

  private walk(agent: SceneAgent): void {
    const view = this.agents.get(agent.key);
    if (!view) return;
    const target = this.toScreen(agent);
    const dx = target.x - view.container.x;
    const dy = target.y - view.container.y;
    const dir = Math.abs(dx) > Math.abs(dy) * 1.2 ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    view.walk?.stop();
    view.sprite.play(`${view.type}_walk_${dir}`, true);
    view.walk = this.tweens.add({
      targets: view.container,
      x: target.x,
      y: target.y,
      duration: Phaser.Math.Clamp(Math.hypot(dx, dy) * 6, 300, 2600),
      ease: 'Sine.easeInOut',
      onUpdate: () => view.container.setDepth(view.container.y + 5),
      onComplete: () => {
        view.sprite.play(`${view.type}_idle`);
        view.walk = null;
      },
    });
  }

  /** New state: its icon (animated), a coloured ring pulse, and a dimmer sprite once finished. */
  private setState(key: string, state: SceneState, live: boolean): void {
    const view = this.agents.get(key);
    if (!view) return;
    view.icon.setText(STATE_ICON[state]);
    view.sprite.setAlpha(state === 'completed' || state === 'failed' ? 0.75 : 1);
    if (!live || view.resident) return;
    const ringColor = STATE_RING[state];
    if (ringColor !== undefined) this.ringPulse(view.container.x, view.container.y, ringColor);
    if (state === 'thinking' || state === 'communicating') {
      this.tweens.add({ targets: view.icon, y: -64, duration: 300, yoyo: true, repeat: 2, hold: 300 });
    } else if (state === 'acting') {
      this.tweens.add({ targets: view.sprite, alpha: 0.7, duration: 200, yoyo: true, repeat: 3 });
    }
  }

  /** Green sparkles and a soft green flash when an agent finishes its work. */
  private celebrate(key: string): void {
    const view = this.agents.get(key);
    if (!view) return;
    this.sparkles(view.container.x, view.container.y - 20, 0x2ecc71);
    this.cameras.main.flash(200, 46, 204, 113);
  }

  private toolCue(key: string, tool: string): void {
    const view = this.agents.get(key);
    if (!view) return;
    const cue = this.add.text(view.container.x, view.container.y - 70, `${TOOL_ICON[tool] ?? '🔧'} ${tool}`, {
      fontFamily: '-apple-system, "Segoe UI", sans-serif', fontSize: px(11), fontStyle: 'bold', color: '#ffffff',
      backgroundColor: '#1a1a2edd', padding: { x: 6, y: 3 }, resolution: 2,
    }).setOrigin(0.5).setDepth(100000).setScale(1.4);
    this.tweens.add({
      targets: cue, scale: 1, duration: 150, ease: 'Back.easeOut',
      onComplete: () => this.tweens.add({ targets: cue, y: cue.y - 28, alpha: 0, duration: 1500, ease: 'Power2', onComplete: () => cue.destroy() }),
    });
  }

  /**
   * A speech bubble above everything, held longer for longer text (3 to 12 seconds), kept inside the
   * visible map, and following its agent.
   */
  private bubble(text: string, border: number, fill: number): Phaser.GameObjects.Container {
    const body = this.add.text(0, 0, text, {
      fontFamily: '-apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Segoe UI", sans-serif', fontSize: px(13), color: '#1a1a1a',
      lineSpacing: 4, wordWrap: { width: 280 * TEXT, useAdvancedWrap: true }, resolution: 2,
    }).setOrigin(0.5, 1);
    const pad = 9;
    const bg = this.add.graphics();
    bg.fillStyle(fill, 0.97);
    bg.lineStyle(2, border, 1);
    bg.fillRoundedRect(-body.width / 2 - pad, -body.height - pad, body.width + pad * 2, body.height + pad * 2, 10);
    bg.strokeRoundedRect(-body.width / 2 - pad, -body.height - pad, body.width + pad * 2, body.height + pad * 2, 10);
    bg.fillStyle(fill, 0.97);
    bg.fillTriangle(-7, pad - 1, 7, pad - 1, 0, pad + 8);
    const bubble = this.add.container(0, 0, [bg, body]).setDepth(85000).setAlpha(0);
    bubble.setData('halfWidth', body.width / 2 + pad);
    this.tweens.add({ targets: bubble, alpha: 1, duration: 150 });
    const hold = Phaser.Math.Clamp(text.length * 80, 3000, 12000);
    this.tweens.add({ targets: bubble, alpha: 0, delay: hold, duration: 250, onComplete: () => bubble.destroy() });
    return bubble;
  }

  /** Puts a bubble above (x, y), shifted so it stays inside the visible map. */
  private placeBubble(bubble: Phaser.GameObjects.Container, x: number, y: number): void {
    const view = this.cameras.main.worldView;
    const half = (bubble.getData('halfWidth') as number | undefined) ?? 0;
    const clampedX = view.width > half * 2 ? Phaser.Math.Clamp(x, view.left + half, view.right - half) : x;
    bubble.setPosition(clampedX, y - 74);
  }

  private say(key: string, text: string): void {
    const view = this.agents.get(key);
    if (!view) return;
    view.bubble?.destroy();
    const border = Phaser.Display.Color.HexStringToColor(this.colorOf(key)).color;
    view.bubble = this.bubble(text, border, 0xffffff);
    this.placeBubble(view.bubble, view.container.x, view.container.y);
  }

  /** Your prompt, in a yellow bubble over your character. */
  private youSay(text: string): void {
    if (!this.player) return;
    this.player.bubble?.destroy();
    this.player.bubble = this.bubble(text, 0xf9a825, 0xfff9c4);
    this.placeBubble(this.player.bubble, this.player.container.x, this.player.container.y);
  }

  /** An envelope flying in an arc from one agent to another. */
  private mail(from: string, to: string): void {
    const a = this.agents.get(from)?.container;
    const b = this.agents.get(to)?.container;
    if (!a || !b) return;
    const envelope = this.add.text(a.x, a.y - 40, '✉️', { fontSize: px(16), resolution: 2 }).setOrigin(0.5).setDepth(95000);
    const startX = a.x;
    const startY = a.y - 40;
    const lift = Math.min(120, Math.hypot(b.x - a.x, b.y - a.y) / 2);
    this.tweens.addCounter({
      from: 0, to: 1, duration: 900, ease: 'Sine.easeInOut',
      onUpdate: (tween) => {
        const t = tween.getValue() ?? 0;
        envelope.setPosition(startX + (b.x - startX) * t, startY + (b.y - 40 - startY) * t - Math.sin(t * Math.PI) * lift);
      },
      onComplete: () => {
        this.sparkles(envelope.x, envelope.y, 0xffd700);
        envelope.destroy();
      },
    });
  }

  /** Leaving: three flashes, a sparkle burst in its colour, then it shrinks away upward. */
  private despawn(key: string, live: boolean): void {
    const view = this.agents.get(key);
    if (!view) return;
    this.agents.delete(key);
    view.walk?.stop();
    view.breathing.stop();
    view.nameplate.destroy();
    view.bubble?.destroy();
    if (!live || view.resident) {
      view.container.destroy();
      return;
    }
    this.tweens.add({ targets: view.sprite, alpha: 0.3, duration: 100, yoyo: true, repeat: 2 });
    this.time.delayedCall(300, () => {
      const color = Phaser.Display.Color.HexStringToColor(this.colorOf(key)).color;
      this.sparkles(view.container.x, view.container.y - 20, color);
      this.tweens.add({
        targets: view.container, scale: 0, alpha: 0, y: view.container.y - 15, duration: 350, ease: 'Back.easeIn',
        onComplete: () => view.container.destroy(),
      });
    });
  }

  private colorOf(key: string): string {
    return this.shown.agents.find((a) => a.key === key)?.color ?? '#ffffff';
  }

  private sparkles(x: number, y: number, color: number): void {
    for (let i = 0; i < 10; i++) {
      const px0 = x + Phaser.Math.Between(-18, 18);
      const py0 = y + Phaser.Math.Between(-18, 6);
      const particle = this.add.circle(px0, py0, Phaser.Math.Between(2, 4), color, 0.85).setDepth(96000);
      this.tweens.add({
        targets: particle, x: px0 + Phaser.Math.Between(-28, 28), y: py0 + Phaser.Math.Between(-40, -12),
        alpha: 0, scale: 0, duration: Phaser.Math.Between(400, 700), ease: 'Power2', onComplete: () => particle.destroy(),
      });
    }
  }

  private ringPulse(x: number, y: number, color: number): void {
    const ring = this.add.ellipse(x, y, 20, 10).setStrokeStyle(3, color, 0.9).setDepth(y + 4);
    this.tweens.add({ targets: ring, scale: 4, alpha: 0, duration: 600, ease: 'Power2', onComplete: () => ring.destroy() });
  }
}
