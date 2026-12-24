import * as THREE from 'three';
import {
  BALL_RADIUS,
  DEFAULT_THEME,
  NET_HALF_W,
  NET_HEIGHT,
  NET_THICKNESS,
  PADDLE_BLADE_H,
  PADDLE_BLADE_W,
  TABLE_HALF_L,
  TABLE_HALF_W,
  TABLE_HEIGHT_FROM_FLOOR,
  TABLE_LENGTH,
  TABLE_THICKNESS,
  TABLE_WIDTH,
} from './constants';
import { clamp, lerp } from './physics';
import type { BallState, GameMode, GamePhase, PaddleState, Side, Vec3, VisualTheme } from './types';

interface BounceRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface Spark {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface PaddleVisualRig {
  root: THREE.Group;
  realisticGroup: THREE.Group;
  arcadeGroup: THREE.Group;
  arcadeBladeMat: THREE.MeshStandardMaterial;
}

/**
 * Dual-theme Three.js renderer:
 * - Realistic club room (default): wood parquet floor, matte club walls, surround barriers,
 *   overhead LED panels, wood/rubber paddles, spinning logo ball, and articulated club table.
 * - Arcade neon court: vibrant dark-indigo synth grid with glowing paddles & cyber bot head.
 *
 * Also handles folding the far half of the table vertically for Practice Mode!
 */
export class PongScene {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private theme: VisualTheme = DEFAULT_THEME;
  private mode: GameMode = 'match';
  private foldAmount = 0; // 0 = flat match table, 1 = vertically folded playback wall

  private readonly realisticRoomGroup = new THREE.Group();
  private readonly arcadeRoomGroup = new THREE.Group();

  // Lights tuned dynamically per theme
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly mainDirLight: THREE.DirectionalLight;
  private readonly playerLight: THREE.PointLight;
  private readonly botLight: THREE.PointLight;

  // Table halves (far half folds up vertically in Practice Mode)
  private readonly farTablePivot = new THREE.Group();
  private readonly farTableTopMatRealistic: THREE.MeshStandardMaterial;
  private readonly farTableTopMatArcade: THREE.MeshStandardMaterial;
  private readonly nearTableTopMatRealistic: THREE.MeshStandardMaterial;
  private readonly nearTableTopMatArcade: THREE.MeshStandardMaterial;
  private readonly nearTableMesh: THREE.Mesh;
  private readonly farTableMesh: THREE.Mesh;
  private readonly tableSideMatRealistic: THREE.MeshStandardMaterial;
  private readonly tableSideMatArcade: THREE.MeshStandardMaterial;
  private readonly farTrimGroup = new THREE.Group();
  private readonly nearArcadeTrimGroup = new THREE.Group();
  private readonly farLegsGroup = new THREE.Group();

  // Net
  private readonly netMat: THREE.MeshStandardMaterial;
  private readonly netTapeMat: THREE.MeshStandardMaterial;

  // Ball, drop shadow, toss ring, target reticle, motion trail
  private readonly ballMesh: THREE.Mesh;
  private readonly ballMatRealistic: THREE.MeshStandardMaterial;
  private readonly ballMatArcade: THREE.MeshStandardMaterial;
  private readonly ballShadow: THREE.Mesh;
  private readonly ballShadowMat: THREE.MeshBasicMaterial;
  private readonly tossRing: THREE.Mesh;
  private readonly tossRingMat: THREE.MeshBasicMaterial;
  private readonly targetReticle: THREE.Mesh;
  private readonly targetReticleMat: THREE.MeshBasicMaterial;
  private readonly trailMeshes: THREE.Mesh[] = [];
  private readonly trailHistory: THREE.Vector3[] = [];
  private readonly trailMax = 14;

  // Paddles & Opponents
  private readonly playerPaddleRig: PaddleVisualRig;
  private readonly botPaddleRig: PaddleVisualRig;
  private readonly arcadeBotHead: THREE.Group;
  private readonly arcadeBotVisorMat: THREE.MeshStandardMaterial;
  private readonly realisticOpponentGroup: THREE.Group;
  private readonly ballMachine: THREE.Group;
  private readonly ballMachineMuzzle: THREE.Object3D;

  // FX
  private readonly bounceRings: BounceRing[] = [];
  private readonly sparks: Spark[] = [];

  private shakeIntensity = 0;
  private netFlash = 0;
  private scorePulseColor: number | null = null;
  private scorePulseTimer = 0;

  private readonly baseCamPos = new THREE.Vector3(0, 0.78, 2.54);
  private readonly camLookAt = new THREE.Vector3(0, 0.05, -0.35);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 50);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.camLookAt);

    // Core lights (intensities & colors updated by applyTheme)
    this.hemiLight = new THREE.HemisphereLight('#f6f8ff', '#5d4a3a', 1.1);
    this.scene.add(this.hemiLight);

    this.mainDirLight = new THREE.DirectionalLight('#fff8ed', 1.45);
    this.mainDirLight.position.set(1.4, 4.2, 2.0);
    this.mainDirLight.castShadow = true;
    this.mainDirLight.shadow.mapSize.set(1024, 1024);
    this.mainDirLight.shadow.camera.near = 0.5;
    this.mainDirLight.shadow.camera.far = 14;
    this.mainDirLight.shadow.camera.left = -3.0;
    this.mainDirLight.shadow.camera.right = 3.0;
    this.mainDirLight.shadow.camera.top = 3.0;
    this.mainDirLight.shadow.camera.bottom = -3.0;
    this.mainDirLight.shadow.bias = -0.0006;
    this.scene.add(this.mainDirLight);

    this.playerLight = new THREE.PointLight('#fff4e0', 1.6, 8);
    this.playerLight.position.set(0, 1.85, 2.0);
    this.scene.add(this.playerLight);

    this.botLight = new THREE.PointLight('#e8f2ff', 1.8, 9);
    this.botLight.position.set(0, 1.85, -2.0);
    this.scene.add(this.botLight);

    // Build both rooms
    this.buildRealisticRoom();
    this.buildArcadeRoom();
    this.scene.add(this.realisticRoomGroup);
    this.scene.add(this.arcadeRoomGroup);

    // Build articulated two-half competition table
    const tableAssets = this.buildTable();
    this.nearTableMesh = tableAssets.nearMesh;
    this.farTableMesh = tableAssets.farMesh;
    this.nearTableTopMatRealistic = tableAssets.nearTopRealistic;
    this.nearTableTopMatArcade = tableAssets.nearTopArcade;
    this.farTableTopMatRealistic = tableAssets.farTopRealistic;
    this.farTableTopMatArcade = tableAssets.farTopArcade;
    this.tableSideMatRealistic = tableAssets.sideRealistic;
    this.tableSideMatArcade = tableAssets.sideArcade;

    // Build net
    const netAssets = this.buildNet();
    this.netMat = netAssets.netMat;
    this.netTapeMat = netAssets.tapeMat;

    // Ball with painted star/seam texture so spin is visually readable
    this.ballMatRealistic = new THREE.MeshStandardMaterial({
      map: this.createBallTexture(),
      roughness: 0.36,
      metalness: 0.02,
      emissive: '#ffffff',
      emissiveIntensity: 0.08,
    });
    this.ballMatArcade = new THREE.MeshStandardMaterial({
      color: '#fff9ed',
      emissive: '#ffb84d',
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.05,
    });
    this.ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 24, 24), this.ballMatRealistic);
    // Single crisp vertical drop shadow gives the clearest FPS depth cue on the table.
    this.ballMesh.castShadow = false;
    this.scene.add(this.ballMesh);

    this.ballShadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_RADIUS * 1.55, 22), this.ballShadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.003;
    this.scene.add(this.ballShadow);

    // Pro serve toss sweet-spot ring
    this.tossRingMat = new THREE.MeshBasicMaterial({
      color: '#f5b700',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.tossRing = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.068, 32), this.tossRingMat);
    this.scene.add(this.tossRing);

    // Incoming return target reticle
    this.targetReticleMat = new THREE.MeshBasicMaterial({
      color: '#c92a2a',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetReticle = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.068, 28), this.targetReticleMat);
    this.scene.add(this.targetReticle);

    // Motion trail spheres
    const trailGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.68, 10, 10);
    for (let i = 0; i < this.trailMax; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(trailGeo, mat);
      m.visible = false;
      this.scene.add(m);
      this.trailMeshes.push(m);
    }

    // Dual-theme paddles
    this.playerPaddleRig = this.createPaddleRig(true);
    this.scene.add(this.playerPaddleRig.root);

    this.botPaddleRig = this.createPaddleRig(false);
    this.scene.add(this.botPaddleRig.root);

    // Realistic opponent figure (subtle club jersey torso + head behind far end)
    this.realisticOpponentGroup = this.createRealisticOpponent();
    this.realisticOpponentGroup.position.set(0, 0.05, -TABLE_HALF_L - 0.85);
    this.scene.add(this.realisticOpponentGroup);

    // Arcade floating cyber bot head
    const botHead = this.createArcadeBotHead();
    this.arcadeBotHead = botHead.group;
    this.arcadeBotVisorMat = botHead.visorMat;
    this.arcadeBotHead.position.set(0, 0.44, -TABLE_HALF_L - 0.72);
    this.scene.add(this.arcadeBotHead);

    const machineAssets = this.createBallMachine();
    this.ballMachine = machineAssets.group;
    this.ballMachineMuzzle = machineAssets.muzzle;
    this.scene.add(this.ballMachine);

    this.applyTheme(this.theme);
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  public setTheme(theme: VisualTheme): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.applyTheme(theme);
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
  }

  public getBallMachineLaunchPosition(): Vec3 {
    this.ballMachine.updateWorldMatrix(true, true);
    const world = new THREE.Vector3();
    this.ballMachineMuzzle.getWorldPosition(world);
    return { x: world.x, y: world.y, z: world.z };
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 1.1 ? 66 : 50;
    this.camera.updateProjectionMatrix();
  }

  public resetTrail(): void {
    this.trailHistory.length = 0;
    for (const m of this.trailMeshes) m.visible = false;
  }

  public spawnBounceRing(pos: Vec3, color?: string): void {
    const col = color ?? (this.theme === 'realistic' ? '#ffffff' : '#00e5ff');
    const mat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: this.theme === 'realistic' ? 0.55 : 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.024, 0.04, 24), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.004, pos.z);
    this.scene.add(mesh);
    this.bounceRings.push({ mesh, mat, age: 0, maxAge: 0.36 });
  }

  public spawnWallRipple(pos: Vec3): void {
    const col = this.theme === 'realistic' ? '#f8f9fa' : '#ffd166';
    const mat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.028, 0.048, 24), mat);
    mesh.position.set(pos.x, pos.y, pos.z + 0.008);
    this.scene.add(mesh);
    this.bounceRings.push({ mesh, mat, age: 0, maxAge: 0.34 });
  }

  public spawnHitSparks(pos: Vec3, color: string, count = 8): void {
    const geo = new THREE.SphereGeometry(this.theme === 'realistic' ? 0.0075 : 0.011, 6, 6);
    const actualCount = this.theme === 'realistic' ? Math.max(4, Math.floor(count * 0.55)) : count;
    for (let i = 0; i < actualCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.theme === 'realistic' ? '#fff4d6' : color,
        transparent: true,
        opacity: this.theme === 'realistic' ? 0.75 : 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos.x, pos.y, pos.z);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 2.4,
        Math.random() * 1.9 + 0.35,
        (Math.random() - 0.5) * 2.0,
      );
      this.scene.add(mesh);
      this.sparks.push({ mesh, vel, age: 0, maxAge: 0.24 + Math.random() * 0.12 });
    }
  }

  public triggerNetFlash(): void {
    this.netFlash = 1.0;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.015);
  }

  public triggerCameraShake(amount: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, amount);
  }

  public triggerScorePulse(winner: Side): void {
    if (this.theme === 'arcade') {
      this.scorePulseColor = winner === 'player' ? 0xff3b72 : 0x00e5ff;
      this.scorePulseTimer = 0.55;
    }
  }

  public update(
    ball: BallState,
    playerPaddle: PaddleState,
    botPaddle: PaddleState,
    incomingTarget: Vec3 | null,
    phase: GamePhase,
    dt: number,
    timeSec: number,
    machineX: number,
  ): void {
    const isPractice = this.mode !== 'match';
    const isWallPractice = this.mode === 'practice';
    const isRealistic = this.theme === 'realistic';

    // Smoothly fold the far half of the table upright in Practice Mode!
    const targetFold = isWallPractice ? 1 : 0;
    this.foldAmount = lerp(this.foldAmount, targetFold, Math.min(1, dt * 6.5));
    // Positive X rotation lifts the -Z half upward (+Y) right around z = -0.04 hinge!
    this.farTablePivot.rotation.x = this.foldAmount * (Math.PI / 2);
    this.farLegsGroup.visible = this.foldAmount < 0.25;

    // Hide opponents in Practice Mode
    this.botPaddleRig.root.visible = !isPractice;
    this.realisticOpponentGroup.visible = !isPractice && isRealistic;
    this.arcadeBotHead.visible = !isPractice && !isRealistic;
    this.ballMachine.visible = this.mode === 'machine';
    this.ballMachine.position.set(machineX, -TABLE_HEIGHT_FROM_FLOOR + 0.02, -TABLE_HALF_L - 0.35);

    // Ball position & spin visual rotation
    this.ballMesh.visible = true;
    this.ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);
    if (ball.active) {
      this.ballMesh.rotation.x += ball.spin.x * dt * 2.2;
      this.ballMesh.rotation.y += ball.spin.y * dt * 2.2;
      this.ballMesh.rotation.z += ball.vel.x * dt * 3.0;
    }
    const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
    const smashGlow = clamp((speed - 4.2) / 3.2, 0, 1);
    if (!isRealistic) {
      this.ballMatArcade.emissive.setHex(smashGlow > 0.45 ? 0xff6b4a : 0xffc857);
      this.ballMatArcade.emissiveIntensity = 0.35 + smashGlow * 1.1;
    }

    // Drop shadow directly below ball when over table surface
    const minShadowZ = isWallPractice ? -0.05 : -TABLE_HALF_L - 0.12;
    const overTable =
      Math.abs(ball.pos.x) <= TABLE_HALF_W + 0.12 &&
      ball.pos.z >= minShadowZ &&
      ball.pos.z <= TABLE_HALF_L + 0.14 &&
      ball.pos.y >= -0.05;
    this.ballShadow.visible = overTable;
    if (overTable) {
      this.ballShadow.position.set(ball.pos.x, 0.003, ball.pos.z);
      const h = Math.max(0, ball.pos.y);
      const scale = clamp(1.0 + h * 0.6, 0.75, 2.2);
      this.ballShadow.scale.set(scale, scale, 1);
      this.ballShadowMat.opacity = clamp((isRealistic ? 0.46 : 0.62) - h * 0.46, 0.1, 0.6);
    }

    // Pro serve toss sweet-spot ring
    const showTossRing = phase === 'serve_toss';
    if (showTossRing) {
      this.tossRing.position.set(ball.pos.x, ball.pos.y, ball.pos.z - 0.01);
      const ready = ball.vel.y <= 1.85;
      this.tossRingMat.color.setHex(ready ? 0x22c55e : 0xf5b700);
      this.tossRingMat.opacity = ready ? 0.78 : 0.45;
      const s = ready ? 0.96 + Math.sin(timeSec * 16) * 0.1 : 1.15;
      this.tossRing.scale.setScalar(s);
    } else {
      this.tossRingMat.opacity = lerp(this.tossRingMat.opacity, 0, Math.min(1, dt * 14));
    }

    // Motion trail (crisp subtle white streak in Realistic mode, neon trail in Arcade)
    if (ball.active) {
      this.trailHistory.unshift(new THREE.Vector3(ball.pos.x, ball.pos.y, ball.pos.z));
      if (this.trailHistory.length > this.trailMax) this.trailHistory.pop();
    } else if (this.trailHistory.length > 0) {
      this.trailHistory.pop();
    }

    for (let i = 0; i < this.trailMeshes.length; i++) {
      const mesh = this.trailMeshes[i];
      const pt = this.trailHistory[i];
      if (pt && i > 0) {
        mesh.visible = true;
        mesh.position.copy(pt);
        const frac = 1 - i / this.trailMax;
        mesh.scale.setScalar(frac * (isRealistic ? 0.62 : 0.95));
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (isRealistic) {
          mat.opacity = frac * (0.14 + smashGlow * 0.18);
          mat.color.setHex(0xffffff);
        } else {
          mat.opacity = frac * 0.38;
          mat.color.setHex(smashGlow > 0.45 ? 0xff6b4a : ball.vel.z < 0 ? 0xff3b72 : 0x00e5ff);
        }
      } else {
        mesh.visible = false;
      }
    }

    // Incoming return target reticle
    if (incomingTarget && ball.active && ball.vel.z > 0.5 && phase === 'rally') {
      this.targetReticle.position.set(incomingTarget.x, incomingTarget.y, incomingTarget.z - 0.02);
      const distNorm = clamp(1 - Math.abs(ball.pos.z - incomingTarget.z) / 2.8, 0.15, 1);
      this.targetReticleMat.color.setHex(isRealistic ? 0xe03131 : 0xff3b72);
      this.targetReticleMat.opacity = distNorm * (isRealistic ? 0.3 : 0.42);
      const pulse = 0.85 + Math.sin(timeSec * 12) * 0.08 + (1 - distNorm) * 0.4;
      this.targetReticle.scale.setScalar(pulse);
    } else {
      this.targetReticleMat.opacity = lerp(this.targetReticleMat.opacity, 0, Math.min(1, dt * 12));
    }

    // Sync paddles with realistic arm-lean rotations
    this.syncPaddle(this.playerPaddleRig, playerPaddle, dt);
    this.syncPaddle(this.botPaddleRig, botPaddle, dt);

    // Animate opponent body/head tracking the ball
    if (!isPractice) {
      if (isRealistic) {
        this.realisticOpponentGroup.position.x = lerp(
          this.realisticOpponentGroup.position.x,
          clamp(botPaddle.pos.x * 0.65, -0.78, 0.78),
          Math.min(1, dt * 5.5),
        );
        this.realisticOpponentGroup.position.y = 0.05 + Math.sin(timeSec * 2.2) * 0.01;
      } else {
        const targetHeadX = clamp(ball.pos.x * 0.45, -0.58, 0.58);
        const targetHeadY = 0.44 + Math.sin(timeSec * 2.4) * 0.03 + clamp(ball.pos.y * 0.12, 0, 0.1);
        this.arcadeBotHead.position.x = lerp(this.arcadeBotHead.position.x, targetHeadX, Math.min(1, dt * 5));
        this.arcadeBotHead.position.y = lerp(this.arcadeBotHead.position.y, targetHeadY, Math.min(1, dt * 5));
        this.arcadeBotHead.lookAt(ball.pos.x * 0.6, ball.pos.y * 0.6 + 0.15, ball.pos.z + 0.5);
        this.arcadeBotVisorMat.emissiveIntensity = 1.15 + botPaddle.hitFlash * 1.8;
      }
    }

    // Net flash decay
    if (this.netFlash > 0) {
      this.netFlash = Math.max(0, this.netFlash - dt * 3.5);
      if (isRealistic) {
        this.netTapeMat.emissive.setHex(this.netFlash > 0.25 ? 0xf5b700 : 0x000000);
        this.netTapeMat.emissiveIntensity = this.netFlash * 0.5;
      } else {
        this.netTapeMat.emissive.setHex(this.netFlash > 0.2 ? 0xffd166 : 0x00e5ff);
        this.netTapeMat.emissiveIntensity = 0.45 + this.netFlash * 2.0;
      }
    }

    // Score pulse lighting (arcade)
    if (!isRealistic && this.scorePulseTimer > 0 && this.scorePulseColor !== null) {
      this.scorePulseTimer = Math.max(0, this.scorePulseTimer - dt);
      const p = this.scorePulseTimer / 0.55;
      if (this.scorePulseColor === 0xff3b72) {
        this.playerLight.intensity = 3.2 + p * 6.5;
      } else {
        this.botLight.intensity = 3.6 + p * 6.5;
      }
    } else if (!isRealistic) {
      this.playerLight.intensity = lerp(this.playerLight.intensity, 3.2, Math.min(1, dt * 6));
      this.botLight.intensity = lerp(this.botLight.intensity, 3.6, Math.min(1, dt * 6));
    }

    // Update bounce rings & wall ripples
    for (let i = this.bounceRings.length - 1; i >= 0; i--) {
      const r = this.bounceRings[i];
      r.age += dt;
      if (r.age >= r.maxAge) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mat.dispose();
        this.bounceRings.splice(i, 1);
      } else {
        const t = r.age / r.maxAge;
        const scale = 1 + t * 3.4;
        r.mesh.scale.set(scale, scale, 1);
        r.mat.opacity = (1 - t) * (isRealistic ? 0.55 : 0.85);
      }
    }

    // Update hit sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.age += dt;
      if (s.age >= s.maxAge) {
        this.scene.remove(s.mesh);
        (s.mesh.material as THREE.Material).dispose();
        s.mesh.geometry.dispose();
        this.sparks.splice(i, 1);
      } else {
        s.vel.y -= 7.2 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        const t = s.age / s.maxAge;
        (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
        s.mesh.scale.setScalar(1 - t * 0.65);
      }
    }

    // Subtle first-person camera follow + hit shake
    const targetCamX = clamp(playerPaddle.pos.x * 0.24 + ball.pos.x * 0.08, -0.36, 0.36);
    const targetCamY = this.baseCamPos.y + clamp((playerPaddle.pos.y - 0.28) * 0.09, -0.05, 0.07);
    this.camera.position.x = lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 6.5));
    this.camera.position.y = lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 6.5));
    this.camera.position.z = this.baseCamPos.z;

    if (this.shakeIntensity > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 0.09);
    }

    this.camLookAt.x = lerp(this.camLookAt.x, ball.pos.x * 0.16, Math.min(1, dt * 5));
    this.camLookAt.y = lerp(
      this.camLookAt.y,
      (isPractice ? 0.18 : 0.05) + clamp(ball.pos.y * 0.09, -0.02, 0.12),
      Math.min(1, dt * 5),
    );
    this.camera.lookAt(this.camLookAt);

    this.renderer.render(this.scene, this.camera);
  }

  private applyTheme(theme: VisualTheme): void {
    const isReal = theme === 'realistic';

    this.realisticRoomGroup.visible = isReal;
    this.arcadeRoomGroup.visible = !isReal;
    this.nearArcadeTrimGroup.visible = !isReal;
    this.farTrimGroup.visible = !isReal;

    if (isReal) {
      this.scene.background = new THREE.Color('#2c3c4c');
      this.scene.fog = new THREE.Fog('#2c3c4c', 8.5, 21);
      this.renderer.toneMappingExposure = 1.08;

      this.hemiLight.color.setHex(0xf7f9fc);
      this.hemiLight.groundColor.setHex(0x6e543a);
      this.hemiLight.intensity = 1.15;

      this.mainDirLight.color.setHex(0xfff7e8);
      this.mainDirLight.intensity = 1.45;

      this.playerLight.color.setHex(0xfff4df);
      this.playerLight.intensity = 1.6;
      this.botLight.color.setHex(0xeef4ff);
      this.botLight.intensity = 1.7;

      this.setTableMaterials(
        this.nearTableTopMatRealistic,
        this.farTableTopMatRealistic,
        this.tableSideMatRealistic,
      );
      this.netMat.opacity = 0.86;
      this.netTapeMat.color.setHex(0xf5f7fa);
      this.netTapeMat.emissive.setHex(0x000000);
      this.netTapeMat.emissiveIntensity = 0;

      this.ballMesh.material = this.ballMatRealistic;
    } else {
      this.scene.background = new THREE.Color('#090d20');
      this.scene.fog = new THREE.FogExp2('#090d20', 0.09);
      this.renderer.toneMappingExposure = 1.18;

      this.hemiLight.color.setHex(0x8cb6ff);
      this.hemiLight.groundColor.setHex(0x161233);
      this.hemiLight.intensity = 0.9;

      this.mainDirLight.color.setHex(0xffffff);
      this.mainDirLight.intensity = 1.65;

      this.playerLight.color.setHex(0xff3b72);
      this.playerLight.intensity = 3.2;
      this.botLight.color.setHex(0x00e5ff);
      this.botLight.intensity = 3.6;

      this.setTableMaterials(
        this.nearTableTopMatArcade,
        this.farTableTopMatArcade,
        this.tableSideMatArcade,
      );
      this.netMat.opacity = 0.72;
      this.netTapeMat.color.setHex(0xeafaff);
      this.netTapeMat.emissive.setHex(0x00e5ff);
      this.netTapeMat.emissiveIntensity = 0.45;

      this.ballMesh.material = this.ballMatArcade;
    }

    // Swap paddle appearances
    this.playerPaddleRig.realisticGroup.visible = isReal;
    this.playerPaddleRig.arcadeGroup.visible = !isReal;
    this.botPaddleRig.realisticGroup.visible = isReal;
    this.botPaddleRig.arcadeGroup.visible = !isReal;
  }

  private setTableMaterials(
    nearTop: THREE.MeshStandardMaterial,
    farTop: THREE.MeshStandardMaterial,
    side: THREE.MeshStandardMaterial,
  ): void {
    this.nearTableMesh.material = [side, side, nearTop, side, side, side];
    this.farTableMesh.material = [side, side, farTop, side, side, side];
  }

  private createBallMachine(): { group: THREE.Group; muzzle: THREE.Object3D } {
    const machine = new THREE.Group();
    const shellMat = new THREE.MeshStandardMaterial({
      color: '#11151b',
      emissive: '#050607',
      emissiveIntensity: 0.12,
      metalness: 0.48,
      roughness: 0.38,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: '#30343a',
      emissive: '#111318',
      emissiveIntensity: 0.18,
      metalness: 0.42,
      roughness: 0.36,
    });
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#11151c', roughness: 0.84 });

    const base = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.1, 0.44), shellMat);
    base.position.y = 0.12;
    machine.add(base);

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.46, 0.38), shellMat);
    body.position.y = 0.52;
    machine.add(body);

    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.19, 0.018), accentMat);
    panel.position.set(0, 0.52, 0.21);
    machine.add(panel);

    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.7, 0.12), accentMat);
    stand.position.set(0, 0.31, 0.015);
    machine.add(stand);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.34, 16), shellMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.95, 0.21);
    machine.add(barrel);

    const muzzle = new THREE.Mesh(
      new THREE.TorusGeometry(0.082, 0.012, 8, 24),
      accentMat,
    );
    muzzle.position.set(0, 0.95, 0.39);
    machine.add(muzzle);

    const wheelGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.045, 16);
    for (const x of [-0.25, 0.25]) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(x, 0.08, 0);
      machine.add(wheel);
    }

    machine.scale.setScalar(0.82);
    return { group: machine, muzzle };
  }

  private syncPaddle(rig: PaddleVisualRig, state: PaddleState, dt: number): void {
    rig.root.position.set(state.pos.x, state.pos.y, state.pos.z);
    // Natural forearm order: yaw, pitch, then lean (roll) left/right
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.x = state.tiltX;
    rig.root.rotation.y = state.tiltY;
    rig.root.rotation.z = state.tiltZ;

    state.hitFlash = Math.max(0, state.hitFlash - dt * 5.2);
    rig.arcadeBladeMat.emissiveIntensity = 0.25 + state.hitFlash * 1.4;
    const scaleBoost = 1 + state.hitFlash * 0.08;
    rig.root.scale.set(scaleBoost, scaleBoost, 1);
  }

  private buildRealisticRoom(): void {
    const floorY = -TABLE_HEIGHT_FROM_FLOOR;

    // 1) Warm wood sports parquet floor
    const woodTex = this.createWoodFloorTexture();
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshStandardMaterial({
        map: woodTex,
        roughness: 0.46,
        metalness: 0.05,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = floorY;
    floor.receiveShadow = true;
    this.realisticRoomGroup.add(floor);

    // Subtle court boundary tape lines on the gymnasium floor
    const courtMat = new THREE.MeshBasicMaterial({ color: '#e9ecef', transparent: true, opacity: 0.45 });
    const lineW = 0.05;
    const courtW = 6.2;
    const courtL = 10.0;
    const backLine = new THREE.Mesh(new THREE.PlaneGeometry(courtW, lineW), courtMat);
    backLine.rotation.x = -Math.PI / 2;
    backLine.position.set(0, floorY + 0.002, -courtL / 2);
    this.realisticRoomGroup.add(backLine);

    const sideLineL = new THREE.Mesh(new THREE.PlaneGeometry(lineW, courtL), courtMat);
    sideLineL.rotation.x = -Math.PI / 2;
    sideLineL.position.set(-courtW / 2, floorY + 0.002, 0);
    this.realisticRoomGroup.add(sideLineL);
    const sideLineR = sideLineL.clone();
    sideLineR.position.x = courtW / 2;
    this.realisticRoomGroup.add(sideLineR);

    // 2) Painted matte club walls (slate blue-green upper wall + warm wood lower wainscoting)
    const wallMat = new THREE.MeshStandardMaterial({ color: '#39525e', roughness: 0.92, metalness: 0.0 });
    const wainscotMat = new THREE.MeshStandardMaterial({ color: '#5c4632', roughness: 0.72, metalness: 0.05 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#d7cfc2', roughness: 0.65 });

    const roomW = 11.4;
    const roomL = 13.6;
    const wallH = 3.85;
    const wainscotH = 1.05;

    const addWall = (w: number, x: number, z: number, rotY: number) => {
      const g = new THREE.Group();
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(w, wallH - wainscotH), wallMat);
      upper.position.y = floorY + wainscotH + (wallH - wainscotH) / 2;
      g.add(upper);

      const lower = new THREE.Mesh(new THREE.PlaneGeometry(w, wainscotH), wainscotMat);
      lower.position.y = floorY + wainscotH / 2;
      g.add(lower);

      const chairRail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, 0.05), trimMat);
      chairRail.position.set(0, floorY + wainscotH, 0.02);
      g.add(chairRail);

      const baseboard = new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, 0.04), new THREE.MeshStandardMaterial({ color: '#2b241d', roughness: 0.8 }));
      baseboard.position.set(0, floorY + 0.05, 0.02);
      g.add(baseboard);

      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      this.realisticRoomGroup.add(g);
    };

    addWall(roomW, 0, -roomL / 2 + 0.9, 0); // Back wall behind bot
    addWall(roomL, -roomW / 2, 0.9, Math.PI / 2); // Left wall
    addWall(roomL, roomW / 2, 0.9, -Math.PI / 2); // Right wall
    addWall(roomW, 0, roomL / 2 + 0.9, Math.PI); // Behind player

    // 3) Acoustic tile ceiling + recessed overhead LED lighting panels
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(roomW, roomL),
      new THREE.MeshStandardMaterial({ color: '#cfd4d9', roughness: 0.95 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, floorY + wallH, 0.9);
    this.realisticRoomGroup.add(ceiling);

    const panelGeo = new THREE.BoxGeometry(1.5, 0.05, 0.6);
    const panelMat = new THREE.MeshBasicMaterial({ color: '#fffdf7' });
    const frameMat = new THREE.MeshStandardMaterial({ color: '#7a838c', metalness: 0.5, roughness: 0.45 });
    for (const pz of [-2.4, 0, 2.4]) {
      for (const px of [-2.1, 0, 2.1]) {
        const panel = new THREE.Mesh(panelGeo, panelMat);
        panel.position.set(px, floorY + wallH - 0.04, pz);
        this.realisticRoomGroup.add(panel);

        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.03, 0.72), frameMat);
        frame.position.set(px, floorY + wallH - 0.02, pz);
        this.realisticRoomGroup.add(frame);
      }
    }

    // 4) Club banner & wall scoreboard on the back wall
    const bannerTex = this.createClubBannerTexture();
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(3.4, 0.85),
      new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.85 }),
    );
    banner.position.set(0, 1.38, -roomL / 2 + 0.94);
    this.realisticRoomGroup.add(banner);

    // Subtle framed windows on the upper left/right walls letting in cool daylight
    const windowMat = new THREE.MeshBasicMaterial({ color: '#d8e9f5' });
    const winFrameMat = new THREE.MeshStandardMaterial({ color: '#313842', roughness: 0.55 });
    for (const wz of [-2.6, 0.4, 3.2]) {
      const winR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.95, 1.55), winFrameMat);
      winR.position.set(roomW / 2 - 0.03, 1.45, wz);
      this.realisticRoomGroup.add(winR);
      const paneR = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.82), windowMat);
      paneR.position.set(roomW / 2 - 0.06, 1.45, wz);
      paneR.rotation.y = -Math.PI / 2;
      this.realisticRoomGroup.add(paneR);
    }

    // 5) Classic blue club surround barriers framing the court
    const barrierTex = this.createBarrierTexture();
    const barrierMat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.85 });
    const barLegMat = new THREE.MeshStandardMaterial({ color: '#1b1f26', metalness: 0.5, roughness: 0.45 });

    const addBarrier = (x: number, z: number, rotY: number, len = 2.0) => {
      const g = new THREE.Group();
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(len, 0.7, 0.045), barrierMat);
      cloth.position.y = floorY + 0.37;
      cloth.castShadow = true;
      g.add(cloth);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.74, 0.28), barLegMat);
      legL.position.set(-len / 2 + 0.14, floorY + 0.37, 0);
      g.add(legL);
      const legR = legL.clone();
      legR.position.x = len / 2 - 0.14;
      g.add(legR);
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      this.realisticRoomGroup.add(g);
    };

    for (const bx of [-2.2, 0, 2.2]) {
      addBarrier(bx, -4.3, 0, 2.05);
    }
    for (const bz of [-2.8, -0.6, 1.6]) {
      addBarrier(-3.2, bz, Math.PI / 2, 2.05);
      addBarrier(3.2, bz, -Math.PI / 2, 2.05);
    }

    // 6) Small club prop: ball bucket beside the court
    const bucket = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.12, 0.28, 16),
      new THREE.MeshStandardMaterial({ color: '#e67700', roughness: 0.5 }),
    );
    bucket.position.set(-2.25, floorY + 0.14, -2.1);
    this.realisticRoomGroup.add(bucket);
    const stool = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.48, 0.42),
      new THREE.MeshStandardMaterial({ color: '#3b4252', roughness: 0.75 }),
    );
    stool.position.set(2.3, floorY + 0.24, -1.75);
    this.realisticRoomGroup.add(stool);
  }

  private buildArcadeRoom(): void {
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 512;
    gridCanvas.height = 512;
    const ctx = gridCanvas.getContext('2d')!;
    ctx.fillStyle = '#090e22';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
    const gridTex = new THREE.CanvasTexture(gridCanvas);
    gridTex.wrapS = THREE.RepeatWrapping;
    gridTex.wrapT = THREE.RepeatWrapping;
    gridTex.repeat.set(14, 14);
    gridTex.anisotropy = 4;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ map: gridTex, roughness: 0.72, metalness: 0.25 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -TABLE_HEIGHT_FROM_FLOOR;
    floor.receiveShadow = true;
    this.arcadeRoomGroup.add(floor);

    const backStripTop = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 0.06, 0.06),
      new THREE.MeshBasicMaterial({ color: '#00e5ff' }),
    );
    backStripTop.position.set(0, 1.8, -5.8);
    this.arcadeRoomGroup.add(backStripTop);

    const sideStripGeo = new THREE.BoxGeometry(0.05, 2.6, 0.05);
    const leftStrip = new THREE.Mesh(sideStripGeo, new THREE.MeshBasicMaterial({ color: '#ff3b72' }));
    leftStrip.position.set(-3.4, 0.5, -5.8);
    this.arcadeRoomGroup.add(leftStrip);

    const rightStrip = new THREE.Mesh(sideStripGeo, new THREE.MeshBasicMaterial({ color: '#00e5ff' }));
    rightStrip.position.set(3.4, 0.5, -5.8);
    this.arcadeRoomGroup.add(rightStrip);

    const lightBar = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.04, 0.18),
      new THREE.MeshBasicMaterial({ color: '#dbeeff' }),
    );
    lightBar.position.set(0, 2.25, 0);
    this.arcadeRoomGroup.add(lightBar);

    const barrierMat = new THREE.MeshStandardMaterial({ color: '#111a3c', roughness: 0.8, metalness: 0.2 });
    const barrierGeo = new THREE.BoxGeometry(0.08, 0.65, 8.2);
    const leftBarrier = new THREE.Mesh(barrierGeo, barrierMat);
    leftBarrier.position.set(-2.9, -TABLE_HEIGHT_FROM_FLOOR + 0.32, 0);
    this.arcadeRoomGroup.add(leftBarrier);
    const rightBarrier = leftBarrier.clone();
    rightBarrier.position.x = 2.9;
    this.arcadeRoomGroup.add(rightBarrier);
  }

  private buildTable() {
    const nearTexReal = this.createTableHalfTexture(true, false);
    const farTexReal = this.createTableHalfTexture(false, false);
    const nearTexArc = this.createTableHalfTexture(true, true);
    const farTexArc = this.createTableHalfTexture(false, true);

    const nearTopRealistic = new THREE.MeshStandardMaterial({ map: nearTexReal, roughness: 0.62, metalness: 0.04 });
    const farTopRealistic = new THREE.MeshStandardMaterial({ map: farTexReal, roughness: 0.62, metalness: 0.04 });
    const nearTopArcade = new THREE.MeshStandardMaterial({ map: nearTexArc, roughness: 0.38, metalness: 0.12 });
    const farTopArcade = new THREE.MeshStandardMaterial({ map: farTexArc, roughness: 0.38, metalness: 0.12 });

    const sideRealistic = new THREE.MeshStandardMaterial({ color: '#18212e', roughness: 0.5, metalness: 0.35 });
    const sideArcade = new THREE.MeshStandardMaterial({ color: '#101830', roughness: 0.45, metalness: 0.55 });

    // Near half (z: 0 .. +TABLE_HALF_L)
    const halfGeo = new THREE.BoxGeometry(TABLE_WIDTH, TABLE_THICKNESS, TABLE_HALF_L);
    const nearMesh = new THREE.Mesh(halfGeo, [
      sideRealistic,
      sideRealistic,
      nearTopRealistic,
      sideRealistic,
      sideRealistic,
      sideRealistic,
    ]);
    nearMesh.position.set(0, -TABLE_THICKNESS / 2, TABLE_HALF_L / 2);
    nearMesh.receiveShadow = true;
    nearMesh.castShadow = true;
    this.scene.add(nearMesh);

    // Near arcade neon trim
    const trimLongGeo = new THREE.BoxGeometry(0.014, 0.014, TABLE_HALF_L + 0.005);
    const trimL = new THREE.Mesh(trimLongGeo, new THREE.MeshBasicMaterial({ color: '#00e5ff' }));
    trimL.position.set(-TABLE_HALF_W - 0.005, -TABLE_THICKNESS + 0.008, TABLE_HALF_L / 2);
    this.nearArcadeTrimGroup.add(trimL);
    const trimR = trimL.clone();
    trimR.position.x = TABLE_HALF_W + 0.005;
    this.nearArcadeTrimGroup.add(trimR);
    const endNear = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_WIDTH + 0.02, 0.016, 0.016),
      new THREE.MeshBasicMaterial({ color: '#ff3b72' }),
    );
    endNear.position.set(0, -TABLE_THICKNESS + 0.008, TABLE_HALF_L + 0.005);
    this.nearArcadeTrimGroup.add(endNear);
    this.scene.add(this.nearArcadeTrimGroup);

    // Far half hinged at (0, 0, -0.04) so Practice Mode folds it vertically!
    this.farTablePivot.position.set(0, 0, -0.04);
    const farMesh = new THREE.Mesh(halfGeo, [
      sideRealistic,
      sideRealistic,
      farTopRealistic,
      sideRealistic,
      sideRealistic,
      sideRealistic,
    ]);
    farMesh.position.set(0, -TABLE_THICKNESS / 2, -TABLE_HALF_L / 2 + 0.04);
    farMesh.receiveShadow = true;
    farMesh.castShadow = true;
    this.farTablePivot.add(farMesh);

    // Arcade trim on far half
    const fTrimL = trimL.clone();
    fTrimL.position.set(-TABLE_HALF_W - 0.005, -TABLE_THICKNESS + 0.008, -TABLE_HALF_L / 2 + 0.04);
    this.farTrimGroup.add(fTrimL);
    const fTrimR = fTrimL.clone();
    fTrimR.position.x = TABLE_HALF_W + 0.005;
    this.farTrimGroup.add(fTrimR);
    const endFar = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_WIDTH + 0.02, 0.016, 0.016),
      new THREE.MeshBasicMaterial({ color: '#00e5ff' }),
    );
    endFar.position.set(0, -TABLE_THICKNESS + 0.008, -TABLE_HALF_L + 0.035);
    this.farTrimGroup.add(endFar);
    this.farTablePivot.add(this.farTrimGroup);
    this.scene.add(this.farTablePivot);

    // Legs (near legs always visible; far legs hide when folded)
    const legH = TABLE_HEIGHT_FROM_FLOOR - TABLE_THICKNESS;
    const legGeo = new THREE.BoxGeometry(0.058, legH, 0.058);
    const legMat = new THREE.MeshStandardMaterial({ color: '#1a202c', roughness: 0.48, metalness: 0.55 });
    const footGeo = new THREE.CylinderGeometry(0.038, 0.042, 0.025, 10);
    const footMat = new THREE.MeshStandardMaterial({ color: '#111317', roughness: 0.9 });

    const addLeg = (parent: THREE.Object3D, x: number, z: number) => {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(x, -TABLE_THICKNESS - legH / 2, z);
      leg.castShadow = true;
      parent.add(leg);
      const foot = new THREE.Mesh(footGeo, footMat);
      foot.position.set(x, -TABLE_HEIGHT_FROM_FLOOR + 0.012, z);
      parent.add(foot);
    };

    // Near pair + center hinge support
    addLeg(this.scene, -TABLE_HALF_W + 0.16, TABLE_HALF_L - 0.24);
    addLeg(this.scene, TABLE_HALF_W - 0.16, TABLE_HALF_L - 0.24);
    addLeg(this.scene, -TABLE_HALF_W + 0.16, 0.06);
    addLeg(this.scene, TABLE_HALF_W - 0.16, 0.06);

    // Undercarriage center wheel/crossbar
    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(TABLE_WIDTH - 0.3, 0.05, 0.06), legMat);
    crossBar.position.set(0, -TABLE_HEIGHT_FROM_FLOOR + 0.24, 0.06);
    this.scene.add(crossBar);

    const nearBar = new THREE.Mesh(new THREE.BoxGeometry(TABLE_WIDTH - 0.3, 0.045, 0.045), legMat);
    nearBar.position.set(0, -TABLE_HEIGHT_FROM_FLOOR + 0.24, TABLE_HALF_L - 0.24);
    this.scene.add(nearBar);

    // Far pair
    addLeg(this.farLegsGroup, -TABLE_HALF_W + 0.16, -TABLE_HALF_L + 0.24);
    addLeg(this.farLegsGroup, TABLE_HALF_W - 0.16, -TABLE_HALF_L + 0.24);
    const farBar = new THREE.Mesh(new THREE.BoxGeometry(TABLE_WIDTH - 0.3, 0.045, 0.045), legMat);
    farBar.position.set(0, -TABLE_HEIGHT_FROM_FLOOR + 0.24, -TABLE_HALF_L + 0.24);
    this.farLegsGroup.add(farBar);
    this.scene.add(this.farLegsGroup);

    // Center undercarriage apron for crisp table mass
    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_WIDTH - 0.12, 0.045, TABLE_LENGTH * 0.42),
      new THREE.MeshStandardMaterial({ color: '#141923', roughness: 0.6, metalness: 0.35 }),
    );
    apron.position.set(0, -TABLE_THICKNESS - 0.025, TABLE_HALF_L * 0.48);
    this.scene.add(apron);

    return {
      nearMesh,
      farMesh,
      nearTopRealistic,
      nearTopArcade,
      farTopRealistic,
      farTopArcade,
      sideRealistic,
      sideArcade,
    };
  }

  private buildNet(): { netMat: THREE.MeshStandardMaterial; tapeMat: THREE.MeshStandardMaterial } {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.strokeStyle = 'rgba(235, 244, 250, 0.78)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 256; x += 8) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 64);
      ctx.stroke();
    }
    for (let y = 0; y <= 64; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }
    const netTex = new THREE.CanvasTexture(c);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.repeat.set(5, 1);

    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      roughness: 0.85,
      depthWrite: false,
    });
    const netMesh = new THREE.Mesh(new THREE.PlaneGeometry(NET_HALF_W * 2, NET_HEIGHT), netMat);
    netMesh.position.set(0, NET_HEIGHT / 2, 0);
    this.scene.add(netMesh);

    const tapeMat = new THREE.MeshStandardMaterial({
      color: '#f5f7fa',
      emissive: '#000000',
      emissiveIntensity: 0,
      roughness: 0.55,
    });
    const topTape = new THREE.Mesh(
      new THREE.BoxGeometry(NET_HALF_W * 2 + 0.02, 0.017, NET_THICKNESS),
      tapeMat,
    );
    topTape.position.set(0, NET_HEIGHT, 0);
    this.scene.add(topTape);

    const postGeo = new THREE.CylinderGeometry(0.012, 0.015, NET_HEIGHT + 0.04, 12);
    const postMat = new THREE.MeshStandardMaterial({ color: '#2b3240', metalness: 0.72, roughness: 0.35 });
    const leftPost = new THREE.Mesh(postGeo, postMat);
    leftPost.position.set(-NET_HALF_W, NET_HEIGHT / 2, 0);
    this.scene.add(leftPost);
    const rightPost = leftPost.clone();
    rightPost.position.x = NET_HALF_W;
    this.scene.add(rightPost);

    return { netMat, tapeMat };
  }

  private createPaddleRig(isPlayer: boolean): PaddleVisualRig {
    const root = new THREE.Group();

    // --- Realistic Wood + Red/Black ITTF Rubber Paddle ---
    const realisticGroup = new THREE.Group();
    const bladeScaleY = PADDLE_BLADE_H / PADDLE_BLADE_W;

    // Multi-ply wooden core edge
    const woodGeo = new THREE.CylinderGeometry(PADDLE_BLADE_W * 0.5, PADDLE_BLADE_W * 0.5, 0.008, 32);
    woodGeo.rotateX(Math.PI / 2);
    woodGeo.scale(1, bladeScaleY, 1);
    const woodMat = new THREE.MeshStandardMaterial({
      color: '#d4ab78',
      roughness: 0.62,
      metalness: 0.04,
      transparent: isPlayer,
      opacity: isPlayer ? 0.9 : 1,
    });
    realisticGroup.add(new THREE.Mesh(woodGeo, woodMat));

    // Red rubber sheet (front face) + Black rubber sheet (back face)
    const rubberGeo = new THREE.CircleGeometry(PADDLE_BLADE_W * 0.485, 32);
    rubberGeo.scale(1, bladeScaleY, 1);
    const redMat = new THREE.MeshStandardMaterial({
      color: '#c4242b',
      roughness: 0.48,
      metalness: 0.04,
      transparent: isPlayer,
      opacity: isPlayer ? 0.88 : 1,
    });
    const blackMat = new THREE.MeshStandardMaterial({
      color: '#1b1d24',
      roughness: 0.55,
      metalness: 0.06,
      transparent: isPlayer,
      opacity: isPlayer ? 0.88 : 1,
    });

    const frontFace = new THREE.Mesh(rubberGeo, isPlayer ? redMat : blackMat);
    frontFace.position.z = 0.0046;
    realisticGroup.add(frontFace);

    const backFace = new THREE.Mesh(rubberGeo, isPlayer ? blackMat : redMat);
    backFace.rotation.y = Math.PI;
    backFace.position.z = -0.0046;
    realisticGroup.add(backFace);

    // Classic protective edge tape around perimeter
    const tapeGeo = new THREE.TorusGeometry(PADDLE_BLADE_W * 0.498, 0.0042, 6, 36);
    tapeGeo.scale(1, bladeScaleY, 1);
    const edgeTape = new THREE.Mesh(
      tapeGeo,
      new THREE.MeshStandardMaterial({ color: isPlayer ? '#212529' : '#3a4252', roughness: 0.7 }),
    );
    realisticGroup.add(edgeTape);

    // Flared natural wood handle
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.022, 0.115, 14),
      new THREE.MeshStandardMaterial({ color: '#c4935e', roughness: 0.72 }),
    );
    handle.scale.set(1.1, 1, 0.65);
    handle.position.set(0, -PADDLE_BLADE_H * 0.5 - 0.04, 0);
    realisticGroup.add(handle);

    // Subtle handle accent stripe
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.008, 0.11, 0.024),
      new THREE.MeshStandardMaterial({ color: isPlayer ? '#9b2226' : '#1d4e89', roughness: 0.6 }),
    );
    stripe.position.set(0, -PADDLE_BLADE_H * 0.5 - 0.04, 0);
    realisticGroup.add(stripe);

    root.add(realisticGroup);

    // --- Arcade Neon Paddle ---
    const arcadeGroup = new THREE.Group();
    const rubberHex = isPlayer ? '#ff3b72' : '#00e5ff';
    const rimHex = isPlayer ? '#ff7aa2' : '#7df3ff';

    const aBladeGeo = new THREE.CylinderGeometry(PADDLE_BLADE_W * 0.54, PADDLE_BLADE_W * 0.54, 0.016, 28);
    aBladeGeo.rotateX(Math.PI / 2);
    aBladeGeo.scale(1, bladeScaleY, 1);
    const arcadeBladeMat = new THREE.MeshStandardMaterial({
      color: rubberHex,
      emissive: rubberHex,
      emissiveIntensity: 0.25,
      roughness: 0.45,
      metalness: 0.12,
      transparent: isPlayer,
      opacity: isPlayer ? 0.84 : 0.96,
    });
    arcadeGroup.add(new THREE.Mesh(aBladeGeo, arcadeBladeMat));

    const aRimGeo = new THREE.TorusGeometry(PADDLE_BLADE_W * 0.54, 0.0085, 8, 32);
    aRimGeo.scale(1, bladeScaleY, 1);
    arcadeGroup.add(new THREE.Mesh(aRimGeo, new THREE.MeshBasicMaterial({ color: rimHex })));

    const aHandle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.02, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: '#24293d', roughness: 0.7, metalness: 0.25 }),
    );
    aHandle.position.set(0, -PADDLE_BLADE_H * 0.5 - 0.04, 0);
    arcadeGroup.add(aHandle);
    root.add(arcadeGroup);

    return { root, realisticGroup, arcadeGroup, arcadeBladeMat };
  }

  private createRealisticOpponent(): THREE.Group {
    const g = new THREE.Group();
    // Subtle minimalist club player silhouette (navy jersey + matte head)
    const jerseyMat = new THREE.MeshStandardMaterial({ color: '#213a5c', roughness: 0.88 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#d8b498', roughness: 0.8 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#2c2623', roughness: 0.9 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.22), jerseyMat);
    torso.position.y = 0.18;
    torso.castShadow = true;
    g.add(torso);

    // Subtle jersey shoulder stripe
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.47, 0.05, 0.23),
      new THREE.MeshStandardMaterial({ color: '#e9ecef', roughness: 0.8 }),
    );
    stripe.position.y = 0.34;
    g.add(stripe);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 18), skinMat);
    head.position.set(0, 0.6, 0);
    head.castShadow = true;
    g.add(head);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat,
    );
    hair.position.set(0, 0.615, -0.01);
    g.add(hair);

    return g;
  }

  private createArcadeBotHead(): { group: THREE.Group; visorMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.24, 0.26),
      new THREE.MeshStandardMaterial({ color: '#141d3a', roughness: 0.35, metalness: 0.75 }),
    );
    group.add(head);

    const visorMat = new THREE.MeshStandardMaterial({
      color: '#00e5ff',
      emissive: '#00e5ff',
      emissiveIntensity: 1.2,
      roughness: 0.2,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.085, 0.03), visorMat);
    visor.position.set(0, 0.01, 0.13);
    group.add(visor);

    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.018, 10, 28),
      new THREE.MeshBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0.55 }),
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, -0.22, 0);
    group.add(collar);

    return { group, visorMat };
  }

  private createTableHalfTexture(isNear: boolean, arcade: boolean): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 896;
    const ctx = c.getContext('2d')!;

    if (arcade) {
      const grad = ctx.createLinearGradient(0, 0, 0, c.height);
      grad.addColorStop(0, isNear ? '#124e87' : '#0c3e70');
      grad.addColorStop(1, isNear ? '#0c3e70' : '#124e87');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = 'rgba(0, 229, 255, 0.045)';
      for (let y = -c.height; y < c.height * 2; y += 110) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(c.width, y - 200);
        ctx.lineTo(c.width, y - 160);
        ctx.lineTo(0, y + 40);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      // Authentic ITTF matte navy competition table surface
      const grad = ctx.createLinearGradient(0, 0, 0, c.height);
      grad.addColorStop(0, '#184276');
      grad.addColorStop(1, '#143866');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, c.width, c.height);

      // Subtle micro matte grain
      ctx.fillStyle = 'rgba(255,255,255,0.018)';
      for (let i = 0; i < 600; i++) {
        const rx = Math.random() * c.width;
        const ry = Math.random() * c.height;
        ctx.fillRect(rx, ry, 2, 2);
      }
    }

    // Crisp outer side lines
    ctx.fillStyle = arcade ? '#e8f7ff' : '#f4f6f9';
    ctx.fillRect(0, 0, 22, c.height);
    ctx.fillRect(c.width - 22, 0, 22, c.height);

    // Outer baseline (bottom edge for near half, top edge for far half)
    if (isNear) {
      ctx.fillRect(0, c.height - 22, c.width, 22);
    } else {
      ctx.fillRect(0, 0, c.width, 22);
    }

    // Center line
    ctx.fillStyle = arcade ? 'rgba(232,247,255,0.85)' : 'rgba(244,246,249,0.92)';
    ctx.fillRect(c.width / 2 - 5, 0, 10, c.height);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createWoodFloorTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#9c7246';
    ctx.fillRect(0, 0, 512, 512);

    const plankH = 32;
    const shades = ['#a87d4f', '#9b7043', '#b08657', '#8f663c', '#a3784a'];
    for (let y = 0; y < 512; y += plankH) {
      let x = (y / plankH) % 2 === 0 ? 0 : -64;
      while (x < 512) {
        const w = 128;
        ctx.fillStyle = shades[Math.floor(Math.random() * shades.length)];
        ctx.fillRect(x, y, w - 2, plankH - 2);
        // Fine wood grain lines
        ctx.fillStyle = 'rgba(65, 42, 20, 0.08)';
        for (let g = 0; g < 4; g++) {
          ctx.fillRect(x, y + Math.random() * (plankH - 4), w - 2, 1.5);
        }
        x += w;
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(9, 9);
    tex.anisotropy = 8;
    return tex;
  }

  private createClubBannerTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#18365b';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = '#d7e3f4';
    ctx.lineWidth = 8;
    ctx.strokeRect(14, 14, 996, 228);

    ctx.fillStyle = '#f8f9fa';
    ctx.font = 'bold 68px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TABLE TENNIS CLUB', 512, 108);

    ctx.fillStyle = '#f5b700';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('CHAMPIONSHIP COURT  •  EST. 2026', 512, 178);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBarrierTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 192;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#193b68';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = '#e9ecef';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 172);
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SPIN CLUB', 256, 98);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBallTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fffcf5';
    ctx.fillRect(0, 0, 256, 128);
    // Subtle molded equator seam
    ctx.fillStyle = 'rgba(180, 175, 165, 0.45)';
    ctx.fillRect(0, 63, 256, 2);
    // Classic red brand stamp dot so spin is visible!
    ctx.fillStyle = '#d62828';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★★★', 128, 38);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
