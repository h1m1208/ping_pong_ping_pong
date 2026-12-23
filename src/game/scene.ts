import * as THREE from 'three';
import {
  BALL_RADIUS,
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
import type { BallState, PaddleState, Side, Vec3 } from './types';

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

/**
 * Three.js arcade 3D court renderer:
 * - High-contrast neon table tennis arena
 * - Crisp ball drop shadow, motion trail, and incoming target reticle for FPS depth perception
 * - Animated paddles, bot visor head, bounce rings, and impact sparks
 */
export class PongScene {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private readonly ballMesh: THREE.Mesh;
  private readonly ballMat: THREE.MeshStandardMaterial;
  private readonly ballShadow: THREE.Mesh;
  private readonly ballShadowMat: THREE.MeshBasicMaterial;
  private readonly targetReticle: THREE.Mesh;
  private readonly targetReticleMat: THREE.MeshBasicMaterial;
  private readonly trailMeshes: THREE.Mesh[] = [];
  private readonly trailHistory: THREE.Vector3[] = [];
  private readonly trailMax = 14;

  private readonly playerPaddleGroup: THREE.Group;
  private readonly playerBladeMat: THREE.MeshStandardMaterial;
  private readonly botPaddleGroup: THREE.Group;
  private readonly botBladeMat: THREE.MeshStandardMaterial;
  private readonly botHeadGroup: THREE.Group;
  private readonly botVisorMat: THREE.MeshStandardMaterial;

  private readonly netTapeMat: THREE.MeshStandardMaterial;
  private readonly playerLight: THREE.PointLight;
  private readonly botLight: THREE.PointLight;

  private readonly bounceRings: BounceRing[] = [];
  private readonly sparks: Spark[] = [];

  private shakeIntensity = 0;
  private netFlash = 0;
  private scorePulseColor: number | null = null;
  private scorePulseTimer = 0;

  private readonly baseCamPos = new THREE.Vector3(0, 0.78, 2.52);
  private readonly camLookAt = new THREE.Vector3(0, 0.04, -0.35);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#090d20');
    this.scene.fog = new THREE.FogExp2('#090d20', 0.095);

    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 45);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.camLookAt);

    // Lighting setup
    const hemi = new THREE.HemisphereLight('#8cb6ff', '#161233', 0.9);
    this.scene.add(hemi);

    const overhead = new THREE.DirectionalLight('#ffffff', 1.65);
    overhead.position.set(1.2, 4.4, 1.8);
    overhead.castShadow = true;
    overhead.shadow.mapSize.set(1024, 1024);
    overhead.shadow.camera.near = 0.5;
    overhead.shadow.camera.far = 12;
    overhead.shadow.camera.left = -2.2;
    overhead.shadow.camera.right = 2.2;
    overhead.shadow.camera.top = 2.4;
    overhead.shadow.camera.bottom = -2.4;
    overhead.shadow.bias = -0.0005;
    this.scene.add(overhead);

    this.playerLight = new THREE.PointLight('#ff3b72', 3.2, 7.5);
    this.playerLight.position.set(0, 1.35, 2.3);
    this.scene.add(this.playerLight);

    this.botLight = new THREE.PointLight('#00e5ff', 3.6, 8.5);
    this.botLight.position.set(0, 1.35, -2.5);
    this.scene.add(this.botLight);

    // Build court
    this.buildArena();
    this.buildTable();
    this.netTapeMat = this.buildNet();

    // Ball + crisp shadow + target reticle + trail
    this.ballMat = new THREE.MeshStandardMaterial({
      color: '#fff9ed',
      emissive: '#ffb84d',
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.05,
    });
    this.ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 24, 24), this.ballMat);
    // Use the crisp vertical drop shadow directly beneath the ball for clear FPS depth perception.
    this.ballMesh.castShadow = false;
    this.scene.add(this.ballMesh);

    this.ballShadowMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_RADIUS * 1.6, 20), this.ballShadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.003;
    this.scene.add(this.ballShadow);

    this.targetReticleMat = new THREE.MeshBasicMaterial({
      color: '#ff3b72',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetReticle = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.072, 28), this.targetReticleMat);
    this.scene.add(this.targetReticle);

    const trailGeo = new THREE.SphereGeometry(BALL_RADIUS * 0.72, 10, 10);
    for (let i = 0; i < this.trailMax; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#00e5ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(trailGeo, mat);
      m.visible = false;
      this.scene.add(m);
      this.trailMeshes.push(m);
    }

    // Paddles
    const playerRig = this.createPaddleMesh('#ff3b72', '#ff7aa2', true);
    this.playerPaddleGroup = playerRig.group;
    this.playerBladeMat = playerRig.bladeMat;
    this.scene.add(this.playerPaddleGroup);

    const botRig = this.createPaddleMesh('#00e5ff', '#7df3ff', false);
    this.botPaddleGroup = botRig.group;
    this.botBladeMat = botRig.bladeMat;
    this.scene.add(this.botPaddleGroup);

    // Stylized floating arcade bot head behind far end of table
    const botHead = this.createBotHead();
    this.botHeadGroup = botHead.group;
    this.botVisorMat = botHead.visorMat;
    this.botHeadGroup.position.set(0, 0.44, -TABLE_HALF_L - 0.72);
    this.scene.add(this.botHeadGroup);

    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Slightly widen FOV on narrow portrait viewports so the full table stays visible
    this.camera.fov = w / h < 1.1 ? 66 : 50;
    this.camera.updateProjectionMatrix();
  }

  public resetTrail(): void {
    this.trailHistory.length = 0;
    for (const m of this.trailMeshes) {
      m.visible = false;
    }
  }

  public spawnBounceRing(pos: Vec3, color = '#00e5ff'): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.025, 0.044, 24), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, 0.004, pos.z);
    this.scene.add(mesh);
    this.bounceRings.push({ mesh, mat, age: 0, maxAge: 0.42 });
  }

  public spawnHitSparks(pos: Vec3, color: string, count = 10): void {
    const geo = new THREE.SphereGeometry(0.011, 6, 6);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(pos.x, pos.y, pos.z);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 2.8,
        Math.random() * 2.2 + 0.4,
        (Math.random() - 0.5) * 2.2,
      );
      this.scene.add(mesh);
      this.sparks.push({ mesh, vel, age: 0, maxAge: 0.28 + Math.random() * 0.14 });
    }
  }

  public triggerNetFlash(): void {
    this.netFlash = 1.0;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.018);
  }

  public triggerCameraShake(amount: number): void {
    this.shakeIntensity = Math.max(this.shakeIntensity, amount);
  }

  public triggerScorePulse(winner: Side): void {
    this.scorePulseColor = winner === 'player' ? 0xff3b72 : 0x00e5ff;
    this.scorePulseTimer = 0.55;
  }

  public update(
    ball: BallState,
    playerPaddle: PaddleState,
    botPaddle: PaddleState,
    incomingTarget: Vec3 | null,
    dt: number,
    timeSec: number,
  ): void {
    // Ball transform & glow intensity by speed
    this.ballMesh.visible = true;
    this.ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);
    const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
    const smashGlow = clamp((speed - 4.2) / 3.2, 0, 1);
    this.ballMat.emissive.setHex(smashGlow > 0.45 ? 0xff6b4a : 0xffc857);
    this.ballMat.emissiveIntensity = 0.35 + smashGlow * 1.1;

    // Crisp drop shadow directly beneath ball when over table
    const overTable =
      Math.abs(ball.pos.x) <= TABLE_HALF_W + 0.12 &&
      Math.abs(ball.pos.z) <= TABLE_HALF_L + 0.12 &&
      ball.pos.y >= -0.05;
    this.ballShadow.visible = overTable;
    if (overTable) {
      this.ballShadow.position.set(ball.pos.x, 0.003, ball.pos.z);
      const h = Math.max(0, ball.pos.y);
      const scale = clamp(1.0 + h * 0.65, 0.75, 2.2);
      this.ballShadow.scale.set(scale, scale, 1);
      this.ballShadowMat.opacity = clamp(0.62 - h * 0.52, 0.12, 0.62);
    }

    // Motion trail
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
        mesh.scale.setScalar(frac * 0.95);
        const mat = mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = frac * 0.38;
        mat.color.setHex(smashGlow > 0.45 ? 0xff6b4a : ball.vel.z < 0 ? 0xff3b72 : 0x00e5ff);
      } else {
        mesh.visible = false;
      }
    }

    // Subtle reticle showing where an incoming ball will cross the player plane
    if (incomingTarget && ball.active && ball.vel.z > 0.5) {
      this.targetReticle.position.set(incomingTarget.x, incomingTarget.y, incomingTarget.z - 0.02);
      const distNorm = clamp(1 - Math.abs(ball.pos.z - incomingTarget.z) / 2.8, 0.15, 1);
      this.targetReticleMat.opacity = distNorm * 0.42;
      const pulse = 0.85 + Math.sin(timeSec * 12) * 0.08 + (1 - distNorm) * 0.45;
      this.targetReticle.scale.setScalar(pulse);
    } else {
      this.targetReticleMat.opacity = lerp(this.targetReticleMat.opacity, 0, Math.min(1, dt * 12));
    }

    // Update paddles
    this.syncPaddle(this.playerPaddleGroup, this.playerBladeMat, playerPaddle, true, dt);
    this.syncPaddle(this.botPaddleGroup, this.botBladeMat, botPaddle, false, dt);

    // Floating bot head tracks the ball
    const targetHeadX = clamp(ball.pos.x * 0.45, -0.58, 0.58);
    const targetHeadY = 0.44 + Math.sin(timeSec * 2.4) * 0.03 + clamp(ball.pos.y * 0.12, 0, 0.1);
    this.botHeadGroup.position.x = lerp(this.botHeadGroup.position.x, targetHeadX, Math.min(1, dt * 5));
    this.botHeadGroup.position.y = lerp(this.botHeadGroup.position.y, targetHeadY, Math.min(1, dt * 5));
    this.botHeadGroup.lookAt(ball.pos.x * 0.6, ball.pos.y * 0.6 + 0.15, ball.pos.z + 0.5);
    this.botVisorMat.emissiveIntensity = 1.15 + botPaddle.hitFlash * 1.8;

    // Net flash decay
    if (this.netFlash > 0) {
      this.netFlash = Math.max(0, this.netFlash - dt * 3.5);
      this.netTapeMat.emissive.setHex(this.netFlash > 0.2 ? 0xffd166 : 0x00e5ff);
      this.netTapeMat.emissiveIntensity = 0.45 + this.netFlash * 2.0;
    }

    // Score pulse accent lighting
    if (this.scorePulseTimer > 0 && this.scorePulseColor !== null) {
      this.scorePulseTimer = Math.max(0, this.scorePulseTimer - dt);
      const p = this.scorePulseTimer / 0.55;
      if (this.scorePulseColor === 0xff3b72) {
        this.playerLight.intensity = 3.2 + p * 6.5;
      } else {
        this.botLight.intensity = 3.6 + p * 6.5;
      }
    } else {
      this.playerLight.intensity = lerp(this.playerLight.intensity, 3.2, Math.min(1, dt * 6));
      this.botLight.intensity = lerp(this.botLight.intensity, 3.6, Math.min(1, dt * 6));
    }

    // Update bounce rings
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
        const scale = 1 + t * 3.6;
        r.mesh.scale.set(scale, scale, 1);
        r.mat.opacity = (1 - t) * 0.85;
      }
    }

    // Update sparks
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
    const targetCamX = clamp(playerPaddle.pos.x * 0.22 + ball.pos.x * 0.08, -0.34, 0.34);
    const targetCamY = this.baseCamPos.y + clamp((playerPaddle.pos.y - 0.28) * 0.08, -0.05, 0.06);
    this.camera.position.x = lerp(this.camera.position.x, targetCamX, Math.min(1, dt * 6.5));
    this.camera.position.y = lerp(this.camera.position.y, targetCamY, Math.min(1, dt * 6.5));
    this.camera.position.z = this.baseCamPos.z;

    if (this.shakeIntensity > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 0.09);
    }

    this.camLookAt.x = lerp(this.camLookAt.x, ball.pos.x * 0.16, Math.min(1, dt * 5));
    this.camLookAt.y = lerp(this.camLookAt.y, 0.04 + clamp(ball.pos.y * 0.08, -0.02, 0.08), Math.min(1, dt * 5));
    this.camera.lookAt(this.camLookAt);

    this.renderer.render(this.scene, this.camera);
  }

  private syncPaddle(
    group: THREE.Group,
    bladeMat: THREE.MeshStandardMaterial,
    state: PaddleState,
    isPlayer: boolean,
    dt: number,
  ): void {
    group.position.set(state.pos.x, state.pos.y, state.pos.z);
    group.rotation.x = state.tiltX;
    group.rotation.z = state.tiltZ;
    group.rotation.y = isPlayer ? clamp(-state.pos.x * 0.18, -0.22, 0.22) : Math.PI;

    state.hitFlash = Math.max(0, state.hitFlash - dt * 5.2);
    bladeMat.emissiveIntensity = 0.25 + state.hitFlash * 1.4;
    const scaleBoost = 1 + state.hitFlash * 0.12;
    group.scale.set(scaleBoost, scaleBoost, 1);
  }

  private buildArena(): void {
    // Glowing neon grid floor texture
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
      new THREE.MeshStandardMaterial({
        map: gridTex,
        roughness: 0.72,
        metalness: 0.25,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -TABLE_HEIGHT_FROM_FLOOR;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle glowing arena backdrop arch / light strips
    const stripGeo = new THREE.BoxGeometry(6.8, 0.06, 0.06);
    const backStripMat = new THREE.MeshBasicMaterial({ color: '#00e5ff' });
    const backStripTop = new THREE.Mesh(stripGeo, backStripMat);
    backStripTop.position.set(0, 1.8, -5.8);
    this.scene.add(backStripTop);

    const sideStripGeo = new THREE.BoxGeometry(0.05, 2.6, 0.05);
    const leftStrip = new THREE.Mesh(sideStripGeo, new THREE.MeshBasicMaterial({ color: '#ff3b72' }));
    leftStrip.position.set(-3.4, 0.5, -5.8);
    this.scene.add(leftStrip);

    const rightStrip = new THREE.Mesh(sideStripGeo, new THREE.MeshBasicMaterial({ color: '#00e5ff' }));
    rightStrip.position.set(3.4, 0.5, -5.8);
    this.scene.add(rightStrip);

    // Overhead arcade light bar frame
    const barGeo = new THREE.BoxGeometry(2.6, 0.04, 0.18);
    const barMat = new THREE.MeshBasicMaterial({ color: '#dbeeff' });
    const lightBar = new THREE.Mesh(barGeo, barMat);
    lightBar.position.set(0, 2.25, 0);
    this.scene.add(lightBar);

    // Subtle floating side barriers for depth framing
    const barrierMat = new THREE.MeshStandardMaterial({
      color: '#111a3c',
      roughness: 0.8,
      metalness: 0.2,
    });
    const barrierGeo = new THREE.BoxGeometry(0.08, 0.65, 8.2);
    const leftBarrier = new THREE.Mesh(barrierGeo, barrierMat);
    leftBarrier.position.set(-2.9, -TABLE_HEIGHT_FROM_FLOOR + 0.32, 0);
    this.scene.add(leftBarrier);
    const rightBarrier = leftBarrier.clone();
    rightBarrier.position.x = 2.9;
    this.scene.add(rightBarrier);
  }

  private buildTable(): void {
    // High-contrast procedural arcade table top texture
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1792;
    const ctx = c.getContext('2d')!;

    // Deep crisp teal-blue gradient surface
    const grad = ctx.createLinearGradient(0, 0, 0, c.height);
    grad.addColorStop(0, '#0c3e70');
    grad.addColorStop(0.5, '#124e87');
    grad.addColorStop(1, '#0c3e70');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, c.width, c.height);

    // Subtle arcade diagonal stripe sheen
    ctx.fillStyle = 'rgba(0, 229, 255, 0.045)';
    for (let y = -c.height; y < c.height * 2; y += 110) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(c.width, y - 220);
      ctx.lineTo(c.width, y - 180);
      ctx.lineTo(0, y + 40);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp outer boundary lines
    ctx.strokeStyle = '#e8f7ff';
    ctx.lineWidth = 22;
    ctx.strokeRect(11, 11, c.width - 22, c.height - 22);

    // Center doubles line
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(232, 247, 255, 0.85)';
    ctx.beginPath();
    ctx.moveTo(c.width / 2, 0);
    ctx.lineTo(c.width / 2, c.height);
    ctx.stroke();

    // Subtle net line across middle
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, c.height / 2);
    ctx.lineTo(c.width, c.height / 2);
    ctx.stroke();

    const tableTex = new THREE.CanvasTexture(c);
    tableTex.colorSpace = THREE.SRGBColorSpace;
    tableTex.anisotropy = 8;

    const sideMat = new THREE.MeshStandardMaterial({
      color: '#101830',
      roughness: 0.45,
      metalness: 0.55,
    });
    const topMat = new THREE.MeshStandardMaterial({
      map: tableTex,
      roughness: 0.38,
      metalness: 0.12,
    });

    const table = new THREE.Mesh(
      new THREE.BoxGeometry(TABLE_WIDTH, TABLE_THICKNESS, TABLE_LENGTH),
      [sideMat, sideMat, topMat, sideMat, sideMat, sideMat],
    );
    table.position.y = -TABLE_THICKNESS / 2;
    table.receiveShadow = true;
    table.castShadow = true;
    this.scene.add(table);

    // Glowing trim rails along long sides
    const trimGeo = new THREE.BoxGeometry(0.014, 0.014, TABLE_LENGTH + 0.01);
    const trimLeft = new THREE.Mesh(trimGeo, new THREE.MeshBasicMaterial({ color: '#00e5ff' }));
    trimLeft.position.set(-TABLE_HALF_W - 0.004, -TABLE_THICKNESS + 0.008, 0);
    this.scene.add(trimLeft);
    const trimRight = trimLeft.clone();
    trimRight.position.x = TABLE_HALF_W + 0.004;
    this.scene.add(trimRight);

    // Player end accent strip (coral) & Bot end accent strip (cyan)
    const endTrimGeo = new THREE.BoxGeometry(TABLE_WIDTH + 0.02, 0.016, 0.016);
    const playerEndTrim = new THREE.Mesh(endTrimGeo, new THREE.MeshBasicMaterial({ color: '#ff3b72' }));
    playerEndTrim.position.set(0, -TABLE_THICKNESS + 0.008, TABLE_HALF_L + 0.005);
    this.scene.add(playerEndTrim);

    const botEndTrim = new THREE.Mesh(endTrimGeo, new THREE.MeshBasicMaterial({ color: '#00e5ff' }));
    botEndTrim.position.set(0, -TABLE_THICKNESS + 0.008, -TABLE_HALF_L - 0.005);
    this.scene.add(botEndTrim);

    // Sturdy angled legs
    const legGeo = new THREE.BoxGeometry(0.075, TABLE_HEIGHT_FROM_FLOOR - TABLE_THICKNESS, 0.075);
    const legMat = new THREE.MeshStandardMaterial({ color: '#141c38', roughness: 0.55, metalness: 0.5 });
    const legOffsets: Array<[number, number]> = [
      [-TABLE_HALF_W + 0.16, -TABLE_HALF_L + 0.28],
      [TABLE_HALF_W - 0.16, -TABLE_HALF_L + 0.28],
      [-TABLE_HALF_W + 0.16, TABLE_HALF_L - 0.28],
      [TABLE_HALF_W - 0.16, TABLE_HALF_L - 0.28],
    ];
    for (const [lx, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, -TABLE_THICKNESS - (TABLE_HEIGHT_FROM_FLOOR - TABLE_THICKNESS) / 2, lz);
      this.scene.add(leg);
    }

    // Center support crossbeam
    const beam = new THREE.Mesh(new THREE.BoxGeometry(TABLE_WIDTH - 0.32, 0.08, 0.08), legMat);
    beam.position.set(0, -TABLE_HEIGHT_FROM_FLOOR + 0.26, 0);
    this.scene.add(beam);
  }

  private buildNet(): THREE.MeshStandardMaterial {
    // Semi-transparent mesh grid texture for net
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.strokeStyle = 'rgba(200, 240, 255, 0.72)';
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
    netTex.repeat.set(4, 1);

    const netMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(NET_HALF_W * 2, NET_HEIGHT),
      new THREE.MeshStandardMaterial({
        map: netTex,
        transparent: true,
        side: THREE.DoubleSide,
        roughness: 0.7,
        depthWrite: false,
      }),
    );
    netMesh.position.set(0, NET_HEIGHT / 2, 0);
    this.scene.add(netMesh);

    // Glowing top tape
    const tapeMat = new THREE.MeshStandardMaterial({
      color: '#eafaff',
      emissive: '#00e5ff',
      emissiveIntensity: 0.45,
      roughness: 0.3,
    });
    const topTape = new THREE.Mesh(
      new THREE.BoxGeometry(NET_HALF_W * 2 + 0.02, 0.018, NET_THICKNESS),
      tapeMat,
    );
    topTape.position.set(0, NET_HEIGHT, 0);
    this.scene.add(topTape);

    // Net posts
    const postGeo = new THREE.CylinderGeometry(0.013, 0.016, NET_HEIGHT + 0.04, 12);
    const postMat = new THREE.MeshStandardMaterial({ color: '#1f294d', metalness: 0.7, roughness: 0.35 });
    const leftPost = new THREE.Mesh(postGeo, postMat);
    leftPost.position.set(-NET_HALF_W, NET_HEIGHT / 2, 0);
    this.scene.add(leftPost);
    const rightPost = leftPost.clone();
    rightPost.position.x = NET_HALF_W;
    this.scene.add(rightPost);

    return tapeMat;
  }

  private createPaddleMesh(
    rubberHex: string,
    rimHex: string,
    translucent: boolean,
  ): { group: THREE.Group; bladeMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();

    const bladeGeo = new THREE.CylinderGeometry(PADDLE_BLADE_W * 0.5, PADDLE_BLADE_W * 0.5, 0.016, 28);
    bladeGeo.rotateX(Math.PI / 2);
    bladeGeo.scale(1, PADDLE_BLADE_H / PADDLE_BLADE_W, 1);

    const bladeMat = new THREE.MeshStandardMaterial({
      color: rubberHex,
      emissive: rubberHex,
      emissiveIntensity: 0.25,
      roughness: 0.45,
      metalness: 0.12,
      transparent: translucent,
      opacity: translucent ? 0.84 : 0.96,
    });

    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.castShadow = !translucent;
    group.add(blade);

    // Glowing outer edge ring for crisp arcade readability
    const rimGeo = new THREE.TorusGeometry(PADDLE_BLADE_W * 0.5, 0.0085, 8, 32);
    rimGeo.scale(1, PADDLE_BLADE_H / PADDLE_BLADE_W, 1);
    const rim = new THREE.Mesh(rimGeo, new THREE.MeshBasicMaterial({ color: rimHex }));
    group.add(rim);

    // Handle extending downward
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.02, 0.12, 12),
      new THREE.MeshStandardMaterial({ color: '#24293d', roughness: 0.7, metalness: 0.25 }),
    );
    handle.position.set(0, -PADDLE_BLADE_H * 0.5 - 0.04, 0);
    group.add(handle);

    return { group, bladeMat };
  }

  private createBotHead(): { group: THREE.Group; visorMat: THREE.MeshStandardMaterial } {
    const group = new THREE.Group();

    // Sleek dark chassis shell
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.24, 0.26),
      new THREE.MeshStandardMaterial({ color: '#141d3a', roughness: 0.35, metalness: 0.75 }),
    );
    group.add(head);

    // Glowing neon cyan visor
    const visorMat = new THREE.MeshStandardMaterial({
      color: '#00e5ff',
      emissive: '#00e5ff',
      emissiveIntensity: 1.2,
      roughness: 0.2,
    });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.085, 0.03), visorMat);
    visor.position.set(0, 0.01, 0.13);
    group.add(visor);

    // Subtle floating shoulder ring
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.018, 10, 28),
      new THREE.MeshBasicMaterial({ color: '#00e5ff', transparent: true, opacity: 0.55 }),
    );
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, -0.22, 0);
    group.add(collar);

    return { group, visorMat };
  }
}
