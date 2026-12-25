import { DIFFICULTIES, MAP_SIZES, MAX_SIDES, PLAYER_COLORS, type Difficulty, type MapSize } from '../core/constants';
import { getLang, setLang, t, tArr, type Lang } from './i18n';
import type { GameAd, LobbyRoom } from '../net/session';
import packageInfo from '../../package.json';

export interface MenuCallbacks {
  startSkirmish(humans: number, bots: number, size: MapSize, difficulty: Difficulty, fog: boolean, color: number, dip: boolean): void;
  hostPublic(
    name: string,
    players: number,
    bots: number,
    size: MapSize,
    difficulty: Difficulty,
    fog: boolean,
    color: number,
    dip: boolean,
  ): void;
  joinPublic(ad: GameAd): void;
  hostPrivate(
    code: string,
    players: number,
    bots: number,
    size: MapSize,
    difficulty: Difficulty,
    fog: boolean,
    color: number,
    dip: boolean,
  ): void;
  joinPrivate(code: string): void;
  /** Lobby color pick (R.E.P.O.-style); the app routes host/client paths. */
  lobbyColor?(c: number): void;
  refreshLobby(): void;
  /** The public-games list screen opened: make sure a lobby listener exists. */
  enterPublicLobby(): void;
  startMpGame(): void;
  leaveMp(): void;
}

export type Screen = 'main' | 'skirmish' | 'mp' | 'mp-host' | 'mp-join' | 'mp-lan' | 'lobby' | 'howto';

export class Menu {
  private root: HTMLElement;
  private cb: MenuCallbacks;
  screen: Screen = 'main';
  private prefillCode: string | null = null;
  private lobbyRoom: LobbyRoom | null = null;
  private lobbyNet: {
    seats: Array<string | null>;
    names: string[];
    mySeat: number;
    started: boolean;
    code: string;
    isHost: boolean;
    botSeats: boolean[];
    colors: number[];
  } | null = null;

  constructor(cb: MenuCallbacks) {
    this.cb = cb;
    this.root = document.getElementById('overlay') as HTMLElement;
  }

  setLobbySource(room: LobbyRoom | null, info: Menu['lobbyNet']): void {
    this.lobbyRoom = room;
    this.lobbyNet = info;
  }

  open(screen: Screen, prefillCode?: string): void {
    this.screen = screen;
    if (prefillCode !== undefined) this.prefillCode = prefillCode;
    this.render();
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  ensureVisible(): void {
    this.root.classList.remove('hidden');
  }

  private langToggle(container: HTMLElement): void {
    const btn = document.createElement('button');
    btn.className = 'menu-btn ghost small';
    btn.textContent = getLang() === 'ru' ? 'RU → EN' : 'EN → RU';
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setLang(getLang() === 'ru' ? 'en' : 'ru');
      this.render();
    });
    container.append(btn);
  }

  private row(label: string, control: HTMLElement): HTMLElement {
    const e = document.createElement('div');
    e.className = 'menu-row';
    const l = document.createElement('label');
    l.textContent = label;
    e.append(l, control);
    return e;
  }

  private select<T extends string>(options: Array<{ v: T; label: string }>, value: T, onChange: (v: T) => void): HTMLSelectElement {
    const s = document.createElement('select');
    s.className = 'menu-select';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.label;
      if (o.v === value) opt.selected = true;
      s.append(opt);
    }
    s.addEventListener('change', () => onChange(s.value as T));
    return s;
  }

  private settingsForm(
    initial: { players: number; bots?: number; humans?: number; size: MapSize; difficulty: Difficulty; fog: boolean; color?: number; dip?: boolean },
    mode: 'mp' | 'skirmish',
  ): {
    box: HTMLElement;
    get: () => { players: number; bots: number; humans: number; size: MapSize; difficulty: Difficulty; fog: boolean; color: number; dip: boolean };
  } {
    const box = document.createElement('div');
    box.className = 'menu-form';
    const get = {
      players: initial.humans ?? 1,
      bots: Math.max(mode === 'skirmish' ? 1 : 0, Math.min(initial.bots ?? 1, MAX_SIDES - 1)),
      size: initial.size,
      difficulty: initial.difficulty,
      fog: initial.fog,
      color: initial.color ?? 0,
      dip: initial.dip === true,
    };
    const totalInfo = document.createElement('div');
    totalInfo.className = 'menu-info';
    const syncTotal = (): void => {
      const sides = get.players + get.bots;
      totalInfo.textContent = `${t('sides')}: ${sides}`;
    };
    // Humans and bots are independent knobs in both modes; the only limit is
    // the maximum number of sides on the map (original skirmish semantics).
    const playersSel = this.select(
      Array.from({ length: MAX_SIDES }, (_, i) => ({ v: String(i + 1), label: String(i + 1) })),
      String(get.players),
      (v) => {
        get.players = Number(v);
        if (get.players + get.bots > MAX_SIDES) {
          get.bots = Math.max(0, MAX_SIDES - get.players);
          botsSel.value = String(get.bots);
        }
        syncTotal();
      },
    );
    const botsSel = this.select(
      Array.from({ length: MAX_SIDES }, (_, i) => ({ v: String(i), label: String(i) })),
      String(get.bots),
      (v) => {
        get.bots = Number(v);
        if (get.players + get.bots > MAX_SIDES) {
          get.players = Math.max(1, MAX_SIDES - get.bots);
          playersSel.value = String(get.players);
        }
        syncTotal();
      },
    );
    syncTotal();
    box.append(
      this.row(mode === 'mp' ? t('playersHuman') : t('playersLocal'), playersSel),
      this.row(t('bots'), botsSel),
      totalInfo,
    );
    const sizeSel = this.select(
      (Object.keys(MAP_SIZES) as MapSize[]).map((k) => ({ v: k, label: t(k) })),
      initial.size,
      (v) => (get.size = v),
    );
    const diffSel = this.select(
      DIFFICULTIES.map((d) => ({ v: d, label: t(d) })),
      initial.difficulty,
      (v) => (get.difficulty = v),
    );
    const fogSel = this.select(
      [
        { v: 'off', label: t('off') },
        { v: 'on', label: t('on') },
      ],
      initial.fog ? 'on' : 'off',
      (v) => (get.fog = v === 'on'),
    );
    const dipSel = this.select(
      [
        { v: 'off', label: t('off') },
        { v: 'on', label: t('on') },
      ],
      get.dip ? 'on' : 'off',
      (v) => (get.dip = v === 'on'),
    );
    box.append(
      this.row(t('mapSize'), sizeSel),
      this.row(t('difficulty'), diffSel),
      this.row(t('fog'), fogSel),
      this.row(t('dip'), dipSel),
    );
    box.append(this.row(t('yourColor'), this.colorPicker(get)));
    return {
      box,
      get: () => ({ ...get, humans: get.players, players: get.players + get.bots }),
    };
  }

  /** A row of palette swatches; the pick is the local player's color. */
  private colorPicker(get: { color: number }): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'menu-colors';
    const redraw = (): void => {
      wrap.textContent = '';
      for (let i = 0; i < PLAYER_COLORS.length; i++) {
        const b = document.createElement('button');
        b.className = 'menu-swatch' + (i === get.color ? ' active' : '');
        b.style.background = PLAYER_COLORS[i].base;
        b.title = PLAYER_COLORS[i].base;
        b.addEventListener('click', () => {
          get.color = i;
          redraw();
        });
        wrap.append(b);
      }
    };
    redraw();
    return wrap;
  }

  private input(placeholder: string, value: string): HTMLInputElement {
    const i = document.createElement('input');
    i.className = 'menu-input';
    i.placeholder = placeholder;
    i.value = value;
    return i;
  }

  render(): void {
    this.ensureVisible();
    this.root.textContent = '';
    const card = document.createElement('div');
    card.className = 'menu-card';
    this.root.append(card);

    const switcher = document.createElement('div');
    switcher.className = 'menu-lang';
    this.langToggle(switcher);
    card.append(switcher);

    switch (this.screen) {
      case 'main':
        this.renderMain(card);
        break;
      case 'skirmish':
        this.renderSkirmish(card);
        break;
      case 'mp':
        this.renderMp(card);
        break;
      case 'mp-host':
        this.renderMpHost(card);
        break;
      case 'mp-join':
        this.cb.enterPublicLobby();
        this.renderMpJoin(card);
        break;
      case 'mp-lan':
        this.renderLan(card);
        break;
      case 'lobby':
        this.renderLobby(card);
        break;
      case 'howto':
        this.renderHowto(card);
        break;
    }
  }

  private title(text: string): HTMLElement {
    const h = document.createElement('h1');
    h.className = 'menu-title';
    h.textContent = text;
    return h;
  }

  private subTitle(text: string): HTMLElement {
    const h = document.createElement('div');
    h.className = 'menu-sub';
    h.textContent = text;
    return h;
  }

  private btn(text: string, onClick: () => void, cls = 'menu-btn'): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  private backBtn(): HTMLButtonElement {
    return this.btn(t('back'), () => {
      if (this.screen === 'lobby' || this.screen === 'mp-host' || this.screen === 'mp-join' || this.screen === 'mp-lan') {
        this.cb.leaveMp();
      }
      this.open(this.screen === 'howto' || this.screen === 'skirmish' || this.screen === 'mp' ? 'main' : 'mp');
    });
  }

  hostMode: 'public' | 'private' = 'public';

  openHost(mode: 'public' | 'private', prefillCode?: string): void {
    this.hostMode = mode;
    this.open('mp-host', prefillCode);
  }

  hostLanCreate: ((s: { players: number; bots: number; size: MapSize; difficulty: Difficulty; fog: boolean; color: number; dip: boolean }) => void) | null = null;
  hostLanAccept: ((answer: string) => void) | null = null;

  private renderMain(card: HTMLElement): void {
    card.append(this.title(t('title')), this.subTitle(t('subtitle')));
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(
      this.btn(t('skirmish'), () => this.open('skirmish'), 'menu-btn primary'),
      this.btn(t('multiplayer'), () => this.open('mp')),
      this.btn(t('howto'), () => this.open('howto')),
    );
    card.append(stack);
    const ver = document.createElement('div');
    ver.className = 'menu-footer';
    ver.textContent = `v${packageInfo.version} — Apache-2.0 © 2026 RVMXL`;
    card.append(ver);
  }

  private renderSkirmish(card: HTMLElement): void {
    card.append(this.title(t('skirmish')));
    const saved = loadSettings();
    const { box, get } = this.settingsForm(saved, 'skirmish');
    card.append(box);
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(
      this.btn(
        t('start'),
        () => {
          const s = get();
          saveSettings({ ...s, humans: Math.max(1, s.players - s.bots) });
          this.cb.startSkirmish(Math.max(1, s.players - s.bots), s.bots, s.size, s.difficulty, s.fog, s.color, s.dip);
        },
        'menu-btn primary',
      ),
      this.backBtn(),
    );
    card.append(stack);
  }

  private renderMp(card: HTMLElement): void {
    card.append(this.title(t('multiplayer')));
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(
      this.btn(t('mpCreateGame'), () => this.openHost('public'), 'menu-btn primary'),
      this.btn(t('mpJoinBtn'), () => this.open('mp-join')),
      this.btn(t('mpLan'), () => this.open('mp-lan')),
      this.backBtn(),
    );
    card.append(stack);
    if (this.prefillCode) {
      const note = document.createElement('div');
      note.className = 'menu-note';
      note.textContent = `${t('mpCode')}: ${this.prefillCode}`;
      card.append(note);
    }
  }

  private renderMpHost(card: HTMLElement): void {
    card.append(this.title(t('mpCreateGame')));
    const rtcNote = this.rtcWarn();
    if (rtcNote) card.append(rtcNote);
    const saved = loadSettings();
    // One creation screen: switch between a public listing and a private code room.
    const modeRow = document.createElement('div');
    modeRow.className = 'menu-row';
    const pubBtn = this.btn(t('mpModePublic'), () => this.openHost('public'), 'menu-btn small');
    const privBtn = this.btn(t('mpModePrivate'), () => this.openHost('private'), 'menu-btn small');
    pubBtn.classList.toggle('primary', this.hostMode === 'public');
    privBtn.classList.toggle('primary', this.hostMode === 'private');
    modeRow.append(pubBtn, privBtn);
    const nickInput = this.input(t('nickPlaceholder'), saved.nick ?? '');
    const nameInput = this.input(t('mpName'), 'Antiyeah');
    const codeInput = this.input(t('mpCode'), this.prefillCode ?? randomCode());
    const { box, get } = this.settingsForm(saved, 'mp');
    card.append(modeRow, this.row(t('nick'), nickInput), box);
    if (this.hostMode === 'public') {
      card.append(this.row(t('mpName'), nameInput));
    } else {
      card.append(this.row(t('mpCode'), codeInput));
    }
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(
      this.btn(
        t('mpCreate'),
        () => {
          const s = get();
          saveSettings({ ...s, nick: nickInput.value.trim().slice(0, 20), humans: Math.max(1, s.players - s.bots) });
          if (this.hostMode === 'private') {
            this.cb.hostPrivate(codeInput.value.trim().toUpperCase() || randomCode(), s.players, s.bots, s.size, s.difficulty, s.fog, s.color, s.dip);
          } else {
            this.cb.hostPublic(nameInput.value.trim() || 'Antiyeah', s.players, s.bots, s.size, s.difficulty, s.fog, s.color, s.dip);
          }
        },
        'menu-btn primary',
      ),
      this.backBtn(),
    );
    card.append(stack);
  }

  private renderMpJoin(card: HTMLElement): void {
    card.append(this.title(t('mpFindGame')));
    const rtcNote = this.rtcWarn();
    if (rtcNote) card.append(rtcNote);
    const saved = loadSettings();
    // Own nickname first, then a private room by code, then the public list.
    const nickInput = this.input(t('nickPlaceholder'), saved.nick ?? '');
    const codeInput = this.input(t('mpCode'), this.prefillCode ?? '');
    const joinBtn = this.btn(t('mpJoinCode'), () => {
      const code = codeInput.value.trim().toUpperCase();
      if (!code) return;
      saveSettings({ ...loadSettings(), nick: nickInput.value.trim().slice(0, 20) });
      this.cb.joinPrivate(code);
    }, 'menu-btn primary');
    const syncJoin = (): void => {
      joinBtn.classList.toggle('disabled', codeInput.value.trim().length === 0);
    };
    codeInput.addEventListener('input', syncJoin);
    syncJoin();
    card.append(this.row(t('nick'), nickInput), this.row(t('mpCode'), codeInput), joinBtn);
    const list = document.createElement('div');
    list.className = 'menu-ads';
    const refresh = this.btn(t('mpRefresh'), () => this.cb.refreshLobby());
    card.append(list, refresh);
    const renderAds = (): void => {
      list.textContent = '';
      const ads = this.adsProvider?.() ?? [];
      if (ads.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'menu-note';
        empty.textContent = t('mpNoGames');
        list.append(empty);
      }
      for (const ad of ads) {
        const b = this.btn(`${ad.name} — ${ad.taken}/${ad.players}`, () => {
          saveSettings({ ...loadSettings(), nick: nickInput.value.trim().slice(0, 20) });
          this.cb.joinPublic(ad);
        });
        b.className = 'menu-btn wide';
        list.append(b);
      }
    };
    this.adsRenderer = renderAds;
    renderAds();
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(this.backBtn());
    card.append(stack);
  }

  adsProvider: (() => GameAd[]) | null = null;
  adsRenderer: (() => void) | null = null;

  refreshAds(): void {
    this.adsRenderer?.();
  }

  wsHostCreate: ((s: { players: number; bots: number; size: MapSize; difficulty: Difficulty; fog: boolean; color: number; dip: boolean }) => void) | null = null;
  lobbyColor: ((c: number) => void) | null = null;
  wsJoinSubmit: (() => void) | null = null;

  /**
   * LAN / Radmin screen. When the page is served by the python helper
   * (antiyeah-host.py) the buttons start the star-topology transport
   * directly; on the HTTPS site it explains the helper and offers the
   * download, because a browser page cannot listen on a socket itself.
   */
  private renderLan(card: HTMLElement): void {
    card.append(this.title(t('mpLan')));
    const body = document.createElement('div');
    card.append(body);
    fetch('antiyeah-lan-marker.txt', { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((marker) => {
        body.textContent = '';
        if (marker.trim() === 'antiyeah-lan') {
          const saved = loadSettings();
          const { box, get } = this.settingsForm(saved, 'mp');
          const nickInput = this.input(t('nickPlaceholder'), saved.nick ?? '');
          const stack = document.createElement('div');
          stack.className = 'menu-stack';
          stack.append(
            this.btn(t('lanHostBtn'), () => {
              saveSettings({ ...loadSettings(), nick: nickInput.value.trim().slice(0, 20) });
              this.wsHostCreate?.(get());
            }, 'menu-btn primary'),
            this.btn(t('lanJoinBtn'), () => {
              saveSettings({ ...loadSettings(), nick: nickInput.value.trim().slice(0, 20) });
              this.wsJoinSubmit?.();
            }),
            this.backBtn(),
          );
          body.append(this.row(t('nick'), nickInput), box, stack);
        } else {
          const help = document.createElement('div');
          help.className = 'menu-note';
          help.textContent = t('lanHelperHelp');
          const steps = document.createElement('ol');
          steps.className = 'menu-steps';
          for (const step of tArr('lanHelperSteps')) {
            const li = document.createElement('li');
            li.textContent = step;
            steps.append(li);
          }
          const dl = this.btn(t('lanDownload'), () => {
            window.open('antiyeah-host.py', '_blank');
          }, 'menu-btn');
          const stack = document.createElement('div');
          stack.className = 'menu-stack';
          stack.append(dl, this.backBtn());
          body.append(help, steps, stack);
        }
      })
      .catch(() => {
        body.textContent = '';
        const note = document.createElement('div');
        note.className = 'menu-note';
        note.textContent = t('lanHelperHelp');
        body.append(note, this.backBtn());
      });
  }


  /** Warns when the browser cannot build peer connections at all (extension,
      hardened browser build, or a proxy stripping WebRTC). */
  private rtcWarn(): HTMLElement | null {
    if (typeof RTCPeerConnection !== 'undefined') return null;
    const note = document.createElement('div');
    note.className = 'menu-note';
    note.textContent = t('rtcBlocked');
    return note;
  }

  private renderLobby(card: HTMLElement): void {
    card.append(this.title(t('lobby')));
    const rtcNote = this.rtcWarn();
    if (rtcNote) card.append(rtcNote);
    const list = document.createElement('div');
    list.className = 'menu-lobby';
    const info = this.lobbyNet;
    if (info) {
      for (let i = 0; i < info.seats.length; i++) {
        const rowEl = document.createElement('div');
        rowEl.className = 'menu-seat';
        const chip = document.createElement('span');
        chip.className = 'menu-seat-color';
        const colorIdx = info.colors[i] ?? -1;
        if (colorIdx >= 0 && colorIdx < PLAYER_COLORS.length) {
          chip.style.background = PLAYER_COLORS[colorIdx].base;
        }
        rowEl.append(chip);
        let who = t('openSeat');
        if (info.botSeats[i]) {
          who = t('bots');
        } else if (info.seats[i] !== null || info.names[i]) {
          who = info.names[i] || `P${i + 1}`;
        }
        const marks: string[] = [];
        if (i === info.mySeat && !info.botSeats[i]) marks.push(`(${t('you')})`);
        if (i === 0 && info.isHost) marks.push(t('host'));
        const label = document.createElement('span');
        label.textContent = `${t('seat')} ${i + 1}: ${who} ${marks.join(' ')}`;
        rowEl.append(label);
        list.append(rowEl);
      }
      if (info.code) {
        const share = document.createElement('div');
        share.className = 'menu-note';
        share.textContent = `${t('mpShareCode')}: ${info.code}`;
        const copyCode = this.btn(t('copy'), () => {
          copyText(`${location.origin}${location.pathname}?room=${info.code}`);
        }, 'menu-btn small');
        share.append(copyCode);
        card.append(share);
      }
      if (!info.isHost) {
        const wait = document.createElement('div');
        wait.className = 'menu-note';
        wait.textContent = t('mpWaitingHost');
        card.append(wait);
      }
    }
    // R.E.P.O.-style: everyone picks their own color right in the lobby.
    if (info && !info.started) {
      const pick = document.createElement('div');
      pick.className = 'menu-colors lobby-colors';
      const myColor = info.colors[info.mySeat] ?? -1;
      for (let i = 0; i < PLAYER_COLORS.length; i++) {
        const b = document.createElement('button');
        b.className = 'menu-swatch' + (i === myColor ? ' active' : '');
        b.style.background = PLAYER_COLORS[i].base;
        const takenByOther = info.colors.some((c, idx) => c === i && idx !== info.mySeat && info.seats[idx] !== null);
        if (takenByOther) {
          b.classList.add('taken');
          b.title = t('colorTaken');
        } else {
          b.addEventListener('click', () => this.cb.lobbyColor?.(i));
        }
        pick.append(b);
      }
      card.append(this.row(t('yourColor'), pick));
    }
    card.append(list);
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    if (info?.isHost && !info.started) {
      stack.append(this.btn(t('start'), () => this.cb.startMpGame(), 'menu-btn primary'));
    }
    stack.append(this.btn(t('leave'), () => this.cb.leaveMp()));
    card.append(stack);
  }

  private renderHowto(card: HTMLElement): void {
    card.append(this.title(t('howto')));
    const text = document.createElement('div');
    text.className = 'menu-howto';
    for (const p of tArr('howtoText')) {
      const par = document.createElement('p');
      par.textContent = p;
      text.append(par);
    }
    card.append(text);
    const stack = document.createElement('div');
    stack.className = 'menu-stack';
    stack.append(this.backBtn());
    card.append(stack);
  }
}

export function randomCode(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

export function copyText(text: string): void {
  if (navigator.clipboard && window.isSecureContext) {
    void navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text: string): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    /* ignore */
  }
  ta.remove();
}

export function loadSettings(): {
  players: number;
  bots: number;
  humans: number;
  size: MapSize;
  difficulty: Difficulty;
  fog: boolean;
  color: number;
  dip: boolean;
  nick: string;
} {
  try {
    const raw = localStorage.getItem('antiyeah.settings');
    if (raw) {
      const s = JSON.parse(raw) as { players: number; bots?: number; humans?: number; size: MapSize; difficulty: Difficulty; fog: boolean; color?: number; dip?: boolean; nick?: string };
      return {
        players: s.players,
        bots: s.bots ?? s.players - 1,
        humans: s.humans ?? 1,
        size: s.size,
        difficulty: s.difficulty,
        fog: s.fog,
        color: s.color ?? 0,
        dip: s.dip === true,
        nick: typeof s.nick === 'string' ? s.nick : '',
      };
    }
  } catch {
    /* ignore */
  }
  return { players: 2, bots: 1, humans: 1, size: 'medium', difficulty: 'normal', fog: false, color: 0, dip: false, nick: '' };
}

export function saveSettings(s: { players: number; bots: number; humans: number; size: MapSize; difficulty: Difficulty; fog: boolean; color: number; dip: boolean; nick?: string }): void {
  localStorage.setItem('antiyeah.settings', JSON.stringify(s));
}

export type { Lang };
