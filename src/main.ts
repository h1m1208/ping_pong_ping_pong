import './styles.css';
import { PingPongGame } from './game/Game';
import { HudController } from './ui/hud';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

let game: PingPongGame;

const hud = new HudController({
  onSelectDifficulty: (diff) => game.setDifficulty(diff),
  onSelectTheme: (theme) => game.setTheme(theme),
  onStartMatch: () => game.startMatch(),
  onStartPractice: () => game.startPractice(),
  onStartMachinePractice: () => game.startMachinePractice(),
  onTogglePause: () => game.togglePause(),
  onRestart: () => game.restartCurrent(),
  onReturnToMenu: () => game.returnToMenu(),
  onToggleMute: () => game.toggleMute(),
  onToggleTheme: () => game.toggleTheme(),
});

game = new PingPongGame(canvas, (snapshot) => hud.render(snapshot));
