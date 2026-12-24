import { BUILDING_STATS, UNIT_STATS, PLAYER_COLORS, type Relation } from '../core/constants';
import { dipReady, farmPrice, provinceIncome, provinceHexes, relationBetween } from '../core/rules';
import { buildingName, t, unitName } from './i18n';
import type { GameState, UnitType } from '../core/types';
import type { DipOffer } from '../net/session';

/** What the player is about to place after picking a row in the panel. */
export type Placement =
  | { kind: 'unit'; unit: UnitType }
  | { kind: 'build'; bld: 'farm' | 'tower' | 'strong' };

export interface HudActions {
  undo(): void;
  endTurn(): void;
  arm(p: Placement | null): void;
  openMenu(): void;
  /** Diplomatic action of the local player towards another player. */
  dipAct(act: 'war' | 'peace' | 'friend', to: number): void;
  /** Answer an incoming peace/alliance proposal listed in the panel. */
  answerDip(id: number, accept: boolean): void;
}

export class Hud {
  private root: HTMLElement;
  private topBar: HTMLElement;
  private chip: HTMLElement;
  private money: HTMLElement;
  private round: HTMLElement;
  private turnLabel: HTMLElement;
  private panel: HTMLElement;
  private panelTitle: HTMLElement;
  private panelBody: HTMLElement;
  private dipBtn: HTMLButtonElement;
  private dipPanel: HTMLElement;
  private dipBody: HTMLElement;
  private offers: DipOffer[] = [];
  private toastArea: HTMLElement;
  private overlay: HTMLElement;
  private overlayText: HTMLElement;
  private overlayButtons: HTMLElement;
  private actions: HudActions;
  private selected: number | null = null;
  private armed: Placement | null = null;

  constructor(actions: HudActions) {
    this.actions = actions;
    this.root = document.getElementById('hud') as HTMLElement;
    this.topBar = this.el('div', 'hud-top');
    this.chip = this.el('div', 'hud-chip');
    this.money = this.el('div', 'hud-money');
    this.round = this.el('div', 'hud-round');
    this.turnLabel = this.el('div', 'hud-turn-label');
    const spacer = this.el('div', 'hud-spacer');
    this.dipBtn = this.button(t('dipTitle'), () => this.toggleDipPanel(), 'hud-btn small');
    this.dipBtn.classList.add('hidden');
    const menuBtn = this.button(t('menu'), () => this.actions.openMenu(), 'hud-btn small');
    this.topBar.append(this.chip, this.money, this.round, this.turnLabel, spacer, this.dipBtn, menuBtn);

    this.panel = this.el('div', 'hud-panel hidden');
    this.panelTitle = this.el('div', 'hud-panel-title');
    this.panelBody = this.el('div', 'hud-panel-body');
    this.panel.append(this.panelTitle, this.panelBody);

    this.dipPanel = this.el('div', 'hud-panel hud-dip hidden');
    this.dipBody = this.el('div', 'hud-panel-body');
    this.dipPanel.append(this.el('div', 'hud-panel-title'), this.dipBody);
    this.dipPanel.querySelector('.hud-panel-title')!.textContent = t('dipTitle');

    this.toastArea = this.el('div', 'hud-toast-area');

    const bottom = this.el('div', 'hud-bottom');
    const undoBtn = this.button(t('undo'), () => this.actions.undo(), 'hud-btn');
    const endBtn = this.button(t('endTurn'), () => this.actions.endTurn(), 'hud-btn primary');
    bottom.append(undoBtn, endBtn);

    this.overlay = this.el('div', 'hud-overlay hidden');
    this.overlayText = this.el('div', 'hud-overlay-text');
    this.overlayButtons = this.el('div', 'hud-overlay-buttons');
    this.overlay.append(this.overlayText, this.overlayButtons);

    this.root.append(this.topBar, bottom, this.panel, this.dipPanel, this.toastArea, this.overlay);
  }

  private el(tag: string, cls: string): HTMLElement {
    const e = document.createElement(tag);
    e.className = cls;
    return e;
  }

  private button(text: string, onClick: () => void, cls: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onClick();
    });
    return b;
  }

  show(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  setSelected(idx: number | null): void {
    this.selected = idx;
    this.refreshPanel(null);
  }

  setArmed(p: Placement | null): void {
    this.armed = p;
  }

  /** Latest pending proposals from the session (see BaseSession.dipOffers). */
  setDipOffers(offers: DipOffer[]): void {
    this.offers = offers;
  }

  update(state: GameState, myPlayer: number | null, hotseat = false): void {
    const cur = state.players[state.cur];
    const color = cur ? PLAYER_COLORS[cur.color % PLAYER_COLORS.length] : null;
    this.chip.style.background = color ? color.base : '#888';
    const isMyTurn = myPlayer !== null && state.cur === myPlayer;

    let money: number;
    let income: number;
    if (this.selected !== null && state.hexes[this.selected]?.owner === state.cur && state.hexes[this.selected].prov >= 0) {
      const prov = state.hexes[this.selected].prov;
      money = state.treasury[prov] ?? 0;
      income = provinceIncome(state, prov).total;
    } else {
      const provs = new Set<number>();
      for (const h of state.hexes) if (h.owner === state.cur) provs.add(h.prov);
      money = 0;
      income = 0;
      for (const p of provs) {
        money += state.treasury[p] ?? 0;
        income += provinceIncome(state, p).total;
      }
    }
    const sign = income >= 0 ? '+' : '';
    this.money.textContent = `${money} (${sign}${income})`;
    this.round.textContent = `${t('round')} ${state.turn + 1}`;
    this.dipBtn.classList.toggle('hidden', !state.dipOn);
    if (!state.dipOn) this.dipPanel.classList.add('hidden');
    // Badge: how many proposals wait for this seat's answer.
    const myOffers = this.offers.filter((o) => o.to === (myPlayer ?? -1));
    this.dipBtn.textContent = `${t('dipTitle')}${myOffers.length > 0 ? ` (${myOffers.length})` : ''}`;
    if (state.winner !== null) {
      this.turnLabel.textContent = '';
    } else if (hotseat) {
      // Hot seat: it is always someone's turn on this device.
      this.turnLabel.textContent = `${t('turnOf')}: ${cur?.name ?? ''}`;
      this.turnLabel.classList.remove('dim');
    } else if (myPlayer !== null && myPlayer >= 0) {
      this.turnLabel.textContent = isMyTurn ? t('yourTurn') : `${t('turnOf')}: ${cur?.name ?? ''}`;
      this.turnLabel.classList.toggle('dim', !isMyTurn);
    } else {
      this.turnLabel.textContent = `${t('turnOf')}: ${cur?.name ?? ''}`;
    }
    this.renderDipPanel(state, myPlayer);
  }

  refreshPanel(state: GameState | null): void {
    if (!state || this.selected === null || this.selected < 0) {
      this.panel.classList.add('hidden');
      return;
    }
    const hex = state.hexes[this.selected];
    const isMine = hex.owner === state.cur;
    if (!isMine) {
      // Foreign hex: in diplomacy mode show the relation and the war button.
      if (hex.owner >= 0 && state.dipOn && state.winner === null) {
        this.renderForeignPanel(state, hex.owner);
        return;
      }
      this.panel.classList.add('hidden');
      return;
    }
    this.panel.classList.remove('hidden');
    this.panelBody.textContent = '';

    const price = (n: number): string => ` — ${n}`;
    const prov = hex.prov;
    const budget = state.treasury[prov] ?? 0;

    // Standing unit info comes first.
    if (hex.unit) {
      const u = hex.unit;
      const s = UNIT_STATS[u.type];
      this.panelTitle.textContent = unitName(u.type);
      this.panelBody.append(
        this.infoRow(`${t('power')}: ${s.power}`),
        this.infoRow(`${t('defense')}: ${s.defense}`),
        this.infoRow(`${t('upkeep')}: ${s.upkeep}`),
        this.el('div', 'hud-sep'),
      );
    } else {
      this.panelTitle.textContent = `${t('build')} / ${t('recruit')}`;
    }

    // Province-level build rows: pick one, then click a highlighted hex.
    const farm = farmPrice(provFarms(state, prov));
    const buildRows: Array<{ label: string; cost: number; p: Placement; disabled: boolean }> = [
      { label: buildingName('farm') + price(farm), cost: farm, p: { kind: 'build', bld: 'farm' }, disabled: budget < farm },
      { label: buildingName('tower') + price(BUILDING_STATS.tower.cost), cost: BUILDING_STATS.tower.cost, p: { kind: 'build', bld: 'tower' }, disabled: budget < BUILDING_STATS.tower.cost },
      { label: buildingName('strong') + price(BUILDING_STATS.strong.cost), cost: BUILDING_STATS.strong.cost, p: { kind: 'build', bld: 'strong' }, disabled: budget < BUILDING_STATS.strong.cost },
    ];
    for (const r of buildRows) {
      this.panelBody.append(this.actionRow(r, this.armedActive(r.p), () => this.actions.arm(r.p)));
    }
    this.panelBody.append(this.el('div', 'hud-sep'));

    const units: UnitType[] = ['peasant', 'spearman', 'baron', 'knight'];
    for (const u of units) {
      const cost = UNIT_STATS[u].cost;
      this.panelBody.append(
        this.actionRow(
          { label: `${unitName(u)}${price(cost)}`, cost, disabled: budget < cost },
          this.armedActive({ kind: 'unit', unit: u }),
          () => this.actions.arm({ kind: 'unit', unit: u }),
        ),
      );
    }
    this.panelBody.append(this.infoRow(t('buildHint')));
  }

  private armedActive(p: Placement): boolean {
    if (!this.armed) return false;
    if (p.kind !== this.armed.kind) return false;
    if (p.kind === 'build' && this.armed.kind === 'build') return p.bld === this.armed.bld;
    if (p.kind === 'unit' && this.armed.kind === 'unit') return p.unit === this.armed.unit;
    return false;
  }

  /** Relation info + declare-war row for a foreign province under diplomacy. */
  private renderForeignPanel(state: GameState, owner: number): void {
    const rel = relationBetween(state, state.cur, owner);
    this.panel.classList.remove('hidden');
    this.panelBody.textContent = '';
    const player = state.players[owner];
    const color = PLAYER_COLORS[player.color % PLAYER_COLORS.length];
    this.panelTitle.textContent = `${player.name} — ${this.relLabel(rel)}`;
    const chip = this.el('span', 'hud-dip-chip');
    chip.style.background = color.base;
    this.panelTitle.prepend(chip);
    if (rel !== 'enemy') {
      const ready = dipReady(state, state.cur, owner);
      const war = this.el('button', 'hud-row');
      war.textContent = t('dipDeclareWar');
      if (!ready) {
        war.classList.add('disabled');
        war.setAttribute('disabled', 'true');
      }
      war.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.actions.dipAct('war', owner);
        this.panelBody.textContent = '';
      });
      this.panelBody.append(war, this.infoRow(ready ? t('dipHint') : t('dipCooldown')));
    } else {
      this.panelBody.append(this.infoRow(t('dipHint')));
    }
  }

  private relLabel(rel: Relation): string {
    return rel === 'enemy' ? t('relEnemy') : rel === 'friend' ? t('relFriend') : t('relNeutral');
  }

  /** Toggle the diplomacy side panel listing every alive player. */
  toggleDipPanel(): void {
    this.dipPanel.classList.toggle('hidden');
  }

  private renderDipPanel(state: GameState, myPlayer: number | null): void {
    // Render the body even while hidden: after toggleDipPanel the content
    // must be there immediately, not on the next state change.
    this.dipBody.textContent = '';
    if (!state.dipOn) {
      this.dipBody.append(this.infoRow(t('dipNone')));
      return;
    }
    // Like in the original, incoming proposals and player actions live apart:
    // offers are message cards on top, the player list follows below.
    const myOffers = this.offers.filter((o) => o.to === (myPlayer ?? -1));
    if (myOffers.length > 0) {
      this.dipBody.append(this.headRow(t('dipIncoming')));
      for (const o of myOffers) {
        const from = state.players[o.from];
        if (!from) continue;
        const color = PLAYER_COLORS[from.color % PLAYER_COLORS.length];
        const card = this.el('div', 'hud-dip-msg');
        const line = this.el('div', 'hud-dip-msg-line');
        const chip = this.el('span', 'hud-dip-chip');
        chip.style.background = color.base;
        const nameEl = this.el('span', 'hud-dip-name');
        nameEl.textContent = `${from.name} ${t(o.act === 'peace' ? 'dipOfferPeace' : 'dipOfferFriend')}`;
        line.append(chip, nameEl);
        const btns = this.el('div', 'hud-dip-msg-btns');
        btns.append(
          this.button(t('accept'), () => this.actions.answerDip(o.id, true), 'hud-btn small'),
          this.button(t('decline'), () => this.actions.answerDip(o.id, false), 'hud-btn small'),
        );
        card.append(line, btns);
        this.dipBody.append(card);
      }
    }
    this.dipBody.append(this.headRow(t('dipPlayers')));
    const canAct = myPlayer !== null && state.cur === myPlayer && state.winner === null;
    for (let p = 0; p < state.players.length; p++) {
      if (p === myPlayer || state.players[p].dead) continue;
      const rel = myPlayer !== null ? relationBetween(state, myPlayer, p) : 'neutral';
      const player = state.players[p];
      const color = PLAYER_COLORS[player.color % PLAYER_COLORS.length];
      const rowEl = this.el('div', 'hud-dip-row');
      const chip = this.el('span', 'hud-dip-chip');
      chip.style.background = color.base;
      const nameEl = this.el('span', 'hud-dip-name');
      nameEl.textContent = `${player.name} — ${this.relLabel(rel)}`;
      rowEl.append(chip, nameEl);
      if (canAct) {
        const ready = dipReady(state, myPlayer as number, p);
        const mk = (label: string, act: 'war' | 'peace' | 'friend'): HTMLButtonElement => {
          const b = this.button(label, () => this.actions.dipAct(act, p), 'hud-btn small');
          if (!ready) b.setAttribute('disabled', 'true');
          return b;
        };
        if (rel === 'enemy') rowEl.append(mk(t('dipProposePeace'), 'peace'));
        if (rel === 'neutral') rowEl.append(mk(t('dipDeclareWar'), 'war'), mk(t('dipProposeFriend'), 'friend'));
        if (rel === 'friend') rowEl.append(mk(t('dipDeclareWar'), 'war'));
      }
      this.dipBody.append(rowEl);
    }
    if (!canAct) this.dipBody.append(this.infoRow(t('notYourTurn')));
  }

  private headRow(text: string): HTMLElement {
    const h = this.el('div', 'hud-dip-head');
    h.textContent = text;
    return h;
  }

  private actionRow(
    r: { label: string; cost: number; disabled: boolean; p?: Placement },
    active: boolean,
    onClick?: () => void,
  ): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'hud-row' + (r.disabled ? ' disabled' : '') + (active ? ' active' : '');
    b.textContent = r.label;
    b.disabled = r.disabled;
    b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (onClick) onClick();
    });
    return b;
  }

  private infoRow(text: string): HTMLElement {
    const e = this.el('div', 'hud-info');
    e.textContent = text;
    return e;
  }

  toast(text: string): void {
    const e = this.el('div', 'hud-toast');
    e.textContent = text;
    this.toastArea.append(e);
    window.setTimeout(() => e.remove(), 2600);
  }

  showGameOver(state: GameState, myPlayer: number | null, showRematch: boolean, rematch: () => void, toMenu: () => void): void {
    const winner = state.winner;
    const player = winner !== null ? state.players[winner] : null;
    const isMe = winner !== null && winner === myPlayer;
    this.overlayText.textContent = player
      ? isMe
        ? t('victory')
        : `${player.name} ${t('playerWins')} — ${t('defeat')}`
      : '';
    this.overlayButtons.textContent = '';
    if (showRematch) {
      const rm = this.button(t('rematch'), () => {
        this.hideGameOver();
        rematch();
      }, 'hud-btn primary');
      this.overlayButtons.append(rm);
    }
    const menu = this.button(t('toMenu'), () => {
      this.hideGameOver();
      toMenu();
    }, 'hud-btn');
    this.overlayButtons.append(menu);
    this.overlay.classList.remove('hidden');
  }

  hideGameOver(): void {
    this.overlay.classList.add('hidden');
  }
}

function provFarms(state: GameState, prov: number): number {
  let n = 0;
  for (const h of provinceHexes(state, prov)) if (state.hexes[h].bld === 'farm') n++;
  return n;
}
