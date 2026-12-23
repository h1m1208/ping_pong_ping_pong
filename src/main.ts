import './styles.css';
import { PingPongGame } from './game/Game';
import { HudController } from './ui/hud';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

let game: PingPongGame;

const hud = new HudController({
  onSelectDifficulty: (diff) => game.setDifficulty(diff),
  onStartMatch: () => game.startMatch(),
  onTogglePause: () => game.togglePause(),
  onRestart: () => game.startMatch(),
  onReturnToMenu: () => game.returnToMenu(),
  onToggleMute: () => game.toggleMute(),
});

game = new PingPongGame(canvas, (snapshot) => hud.render(snapshot));
