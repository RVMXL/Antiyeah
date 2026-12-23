import { BUILDING_STATS, PLANT_TREE_COST, UNIT_STATS, PLAYER_COLORS } from '../core/constants';
import { farmPrice, provinceIncome, provinceHexes } from '../core/rules';
import { buildingName, t, unitName } from './i18n';
import type { GameState, UnitType } from '../core/types';

/** What the player is about to place after picking a row in the panel. */
export type Placement =
  | { kind: 'unit'; unit: UnitType }
  | { kind: 'build'; bld: 'farm' | 'tower' | 'strong' | 'tree' };

export interface HudActions {
  undo(): void;
  endTurn(): void;
  arm(p: Placement | null): void;
  openMenu(): void;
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
    const menuBtn = this.button(t('menu'), () => this.actions.openMenu(), 'hud-btn small');
    this.topBar.append(this.chip, this.money, this.round, this.turnLabel, spacer, menuBtn);

    this.panel = this.el('div', 'hud-panel hidden');
    this.panelTitle = this.el('div', 'hud-panel-title');
    this.panelBody = this.el('div', 'hud-panel-body');
    this.panel.append(this.panelTitle, this.panelBody);

    this.toastArea = this.el('div', 'hud-toast-area');

    const bottom = this.el('div', 'hud-bottom');
    const undoBtn = this.button(t('undo'), () => this.actions.undo(), 'hud-btn');
    const endBtn = this.button(t('endTurn'), () => this.actions.endTurn(), 'hud-btn primary');
    bottom.append(undoBtn, endBtn);

    this.overlay = this.el('div', 'hud-overlay hidden');
    this.overlayText = this.el('div', 'hud-overlay-text');
    this.overlayButtons = this.el('div', 'hud-overlay-buttons');
    this.overlay.append(this.overlayText, this.overlayButtons);

    this.root.append(this.topBar, bottom, this.panel, this.toastArea, this.overlay);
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

  update(state: GameState, myPlayer: number | null): void {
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
    if (state.winner !== null) {
      this.turnLabel.textContent = '';
    } else if (myPlayer !== null && myPlayer >= 0) {
      this.turnLabel.textContent = isMyTurn ? t('yourTurn') : `${t('turnOf')}: ${cur?.name ?? ''}`;
      this.turnLabel.classList.toggle('dim', !isMyTurn);
    } else {
      this.turnLabel.textContent = `${t('turnOf')}: ${cur?.name ?? ''}`;
    }
  }

  refreshPanel(state: GameState | null): void {
    if (!state || this.selected === null || this.selected < 0) {
      this.panel.classList.add('hidden');
      return;
    }
    const hex = state.hexes[this.selected];
    const isMine = hex.owner === state.cur;
    if (!isMine) {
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
      { label: buildingName('tree') + price(PLANT_TREE_COST), cost: PLANT_TREE_COST, p: { kind: 'build', bld: 'tree' }, disabled: budget < PLANT_TREE_COST },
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
