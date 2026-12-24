import { DIFFICULTY_PRESETS } from '../game/constants';
import type { Difficulty, HudSnapshot, VisualTheme } from '../game/types';

export interface HudCallbacks {
  onSelectDifficulty: (diff: Difficulty) => void;
  onSelectTheme: (theme: VisualTheme) => void;
  onStartMatch: () => void;
  onStartPractice: () => void;
  onStartMachinePractice: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onReturnToMenu: () => void;
  onToggleMute: () => void;
  onToggleTheme: () => void;
}

/**
 * Binds DOM overlays and scoreboard cleanly to immutable game HUD snapshots.
 */
export class HudController {
  private readonly app = document.getElementById('app')!;
  private readonly scoreboard = document.getElementById('scoreboard')!;
  private readonly practiceScoreboard = document.getElementById('practice-scoreboard')!;
  private readonly hudControls = document.getElementById('hud-controls')!;
  private readonly controlsHint = document.getElementById('controls-hint')!;
  private readonly servePrompt = document.getElementById('serve-prompt')!;
  private readonly servePromptText = document.getElementById('serve-prompt-text')!;
  private readonly banner = document.getElementById('banner')!;
  private readonly bannerMain = document.getElementById('banner-main')!;
  private readonly bannerSub = document.getElementById('banner-sub')!;

  private readonly scorePlayer = document.getElementById('score-player-val')!;
  private readonly scoreBot = document.getElementById('score-bot-val')!;
  private readonly serveDotPlayer = document.getElementById('serve-dot-player')!;
  private readonly serveDotBot = document.getElementById('serve-dot-bot')!;
  private readonly rallyBadge = document.getElementById('rally-badge')!;
  private readonly difficultyTag = document.getElementById('difficulty-tag')!;
  private readonly botNameLabel = document.getElementById('bot-name-label')!;

  private readonly practiceStreakVal = document.getElementById('practice-streak-val')!;
  private readonly practiceBestVal = document.getElementById('practice-best-val')!;
  private readonly practiceSpeedVal = document.getElementById('practice-speed-val')!;
  private readonly practiceModeLabel = document.getElementById('practice-mode-label')!;

  private readonly menuOverlay = document.getElementById('menu-overlay')!;
  private readonly practiceMenuOverlay = document.getElementById('practice-menu-overlay')!;
  private readonly pauseOverlay = document.getElementById('pause-overlay')!;
  private readonly gameoverOverlay = document.getElementById('gameover-overlay')!;
  private readonly gameoverTitle = document.getElementById('gameover-title')!;
  private readonly gameoverScore = document.getElementById('gameover-score')!;
  private readonly gameoverStats = document.getElementById('gameover-stats')!;
  private readonly gameoverEyebrow = document.getElementById('gameover-eyebrow')!;

  private readonly muteBtn = document.getElementById('btn-mute')!;
  private readonly themeBtn = document.getElementById('btn-theme')!;
  private readonly diffBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.diff-btn'));
  private readonly themeBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.theme-btn'));

  private lastBannerKey = '';
  private practiceMenuOpen = false;

  constructor(callbacks: HudCallbacks) {
    this.diffBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const diff = btn.dataset.difficulty as Difficulty;
        if (diff) callbacks.onSelectDifficulty(diff);
      });
    });

    this.themeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const theme = btn.dataset.theme as VisualTheme;
        if (theme) callbacks.onSelectTheme(theme);
      });
    });

    document.getElementById('btn-play')!.addEventListener('click', () => {
      this.practiceMenuOpen = false;
      callbacks.onStartMatch();
    });
    document.getElementById('btn-practice')!.addEventListener('click', () => {
      this.setPracticeMenuOpen(true);
    });
    document.getElementById('btn-practice-wall')!.addEventListener('click', () => {
      this.practiceMenuOpen = false;
      callbacks.onStartPractice();
    });
    document.getElementById('btn-practice-machine')!.addEventListener('click', () => {
      this.practiceMenuOpen = false;
      callbacks.onStartMachinePractice();
    });
    document.getElementById('btn-practice-back')!.addEventListener('click', () => {
      this.setPracticeMenuOpen(false);
    });
    document.getElementById('btn-pause')!.addEventListener('click', callbacks.onTogglePause);
    document.getElementById('btn-resume')!.addEventListener('click', callbacks.onTogglePause);
    document.getElementById('btn-restart')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-pause-menu')!.addEventListener('click', callbacks.onReturnToMenu);
    document.getElementById('btn-rematch')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-gameover-menu')!.addEventListener('click', callbacks.onReturnToMenu);
    this.muteBtn.addEventListener('click', callbacks.onToggleMute);
    this.themeBtn.addEventListener('click', callbacks.onToggleTheme);
  }

  public render(snap: HudSnapshot): void {
    const cfg = DIFFICULTY_PRESETS[snap.difficulty];
    const inMenu = snap.phase === 'menu';
    const inPause = snap.phase === 'paused';
    const inGameOver = snap.phase === 'gameover';
    const showHud = !inMenu;
    const isPractice = snap.mode !== 'match';

    this.app.classList.toggle('theme-realistic', snap.theme === 'realistic');
    this.app.classList.toggle('theme-arcade', snap.theme === 'arcade');
    this.app.classList.toggle('cursor-visible', inMenu || inPause || inGameOver);

    this.menuOverlay.classList.toggle('hidden', !inMenu || this.practiceMenuOpen);
    this.practiceMenuOverlay.classList.toggle('hidden', !inMenu || !this.practiceMenuOpen);
    this.pauseOverlay.classList.toggle('hidden', !inPause);
    this.gameoverOverlay.classList.toggle('hidden', !inGameOver);

    this.scoreboard.classList.toggle('hidden', !showHud || isPractice);
    this.practiceScoreboard.classList.toggle('hidden', !showHud || !isPractice);
    this.hudControls.classList.toggle('hidden', !showHud);
    this.controlsHint.classList.toggle('hidden', !showHud || inGameOver);

    this.scorePlayer.textContent = String(snap.playerScore);
    this.scoreBot.textContent = String(snap.botScore);
    this.serveDotPlayer.classList.toggle('active', snap.server === 'player');
    this.serveDotBot.classList.toggle('active', snap.server === 'bot');
    this.rallyBadge.textContent = `RALLY ${snap.rally}`;
    this.difficultyTag.textContent = cfg.shortTag;
    this.botNameLabel.textContent = 'BOT';

    this.practiceStreakVal.textContent = String(snap.practiceStreak);
    this.practiceBestVal.textContent = String(snap.practiceBest);
    this.practiceSpeedVal.textContent = `${snap.lastHitKmh} KM/H`;
    this.practiceModeLabel.textContent = snap.mode === 'machine' ? 'BALL MACHINE' : 'SOLO WALL';

    this.muteBtn.textContent = snap.muted ? 'SFX OFF' : 'SFX ON';
    this.themeBtn.textContent = snap.theme === 'realistic' ? 'ARCADE' : 'REALISTIC';

    this.diffBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.difficulty === snap.difficulty);
    });
    this.themeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.theme === snap.theme);
    });

    const showTossPrompt =
      snap.phase === 'serve_wait' &&
      (snap.mode === 'practice' || (snap.mode === 'match' && snap.server === 'player'));
    const showStrikePrompt = snap.phase === 'serve_toss';
    this.servePrompt.classList.toggle('hidden', !showTossPrompt && !showStrikePrompt);
    if (showTossPrompt) {
      this.servePromptText.innerHTML = 'PRESS <kbd>SPACE</kbd> OR CLICK TO TOSS';
    } else if (showStrikePrompt) {
      this.servePromptText.innerHTML = 'WAIT FOR THE BALL TO FALL &bull; THEN SWING';
    }

    if (snap.banner && showHud && !inPause && !inGameOver) {
      const key = `${snap.banner.main}|${snap.banner.sub}|${snap.banner.tone}`;
      if (key !== this.lastBannerKey) {
        this.lastBannerKey = key;
        this.banner.className = `banner ${snap.banner.tone}`;
        void this.banner.offsetWidth;
      }
      this.bannerMain.textContent = snap.banner.main;
      this.bannerSub.textContent = snap.banner.sub;
      this.banner.classList.remove('hidden');
    } else {
      this.lastBannerKey = '';
      this.banner.classList.add('hidden');
    }

    if (inGameOver && snap.winner) {
      const won = snap.winner === 'player';
      this.gameoverEyebrow.textContent = won ? 'VICTORY' : 'DEFEAT';
      this.gameoverTitle.textContent = won ? 'YOU WIN!' : 'BOT WINS';
      this.gameoverTitle.style.color = won ? 'var(--accent-player)' : 'var(--accent-bot)';
      this.gameoverScore.textContent = `${snap.playerScore} — ${snap.botScore}`;
      this.gameoverStats.textContent = `Longest rally: ${snap.longestRally} • Opponent: ${cfg.label}`;
    }
  }

  private setPracticeMenuOpen(isOpen: boolean): void {
    this.practiceMenuOpen = isOpen;
    this.menuOverlay.classList.toggle('hidden', isOpen);
    this.practiceMenuOverlay.classList.toggle('hidden', !isOpen);
  }
}
