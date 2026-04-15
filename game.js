/**
 * STELLAR DRIFT — game.js
 * Motor 3D completo con Three.js
 * Nave espacial procedural | Meteoritos | Efectos de partículas | HUD
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ─────────────────────────────────────────────────────────────────────────────
//  CONSTANTES & CONFIG
// ─────────────────────────────────────────────────────────────────────────────
const CFG = {
  LANE_WIDTH:      8,       // mitad del ancho del carril
  LANE_HEIGHT:     5,       // mitad del alto del carril
  SHIP_SPEED:      6,       // velocidad lateral max (unidades/s)
  SHIP_SMOOTH:     8,       // suavizado de movimiento
  METEOR_SPEED_BASE: 22,    // velocidad inicial meteoritos (más rápido)
  METEOR_SPEED_MAX:  60,    // velocidad máxima
  METEOR_INTERVAL: 1.0,     // segundos entre oleadas (más frecuente)
  METEOR_INTERVAL_MIN: 0.25,// intervalo mínimo
  BOOST_MAX:       100,
  BOOST_DRAIN:     40,      // drain/s mientras activo
  BOOST_REGEN:     20,      // regen/s cuando inactivo
  BOOST_MULTIPLIER: 1.8,
  SCORE_PER_SEC:   10,      // score por segundo sobrevivido
  CAMERA_Z:        14,      // distancia de cámara
  CAMERA_Y:        3.5,
  STARS_COUNT:     1500,
  NEBULA_PARTICLES: 400,
  LASER_INTERVAL:  3.5,     // segundos entre disparos laser
  LASER_SPEED:     80,      // velocidad proyectiles laser
  STORM_INTERVAL:  15,      // segundos entre tormentas (15s, visible rápido)
  STORM_DURATION:  5,       // duración de tormenta (s)
};

// ─────────────────────────────────────────────────────────────────────────────
//  ESTADO DE JUEGO
// ─────────────────────────────────────────────────────────────────────────────
let state = {
  phase: 'menu',        // 'menu' | 'playing' | 'paused' | 'gameover'
  score: 0,
  hiscore: +localStorage.getItem('sd_hi') || 0,
  gamesPlayed: +localStorage.getItem('sd_games') || 0,
  lives: 3,
  level: 1,
  dodged: 0,
  boost: CFG.BOOST_MAX,
  boostActive: false,
  speed: CFG.METEOR_SPEED_BASE,
  meteorTimer: 0,
  meteorInterval: CFG.METEOR_INTERVAL,
  invincible: false,
  invincibleTimer: 0,
  // nuevas mecánicas de dificultad
  laserTimer: 0,
  stormTimer: 0,
  stormActive: false,
  stormElapsed: 0,
  laneWidth: CFG.LANE_WIDTH,
  laneHeight: CFG.LANE_HEIGHT,
  formationIndex: 0,  // rota entre patrones de formación
};

// ─────────────────────────────────────────────────────────────────────────────
//  AUDIO ENGINE (Web Audio API - Sintetizado)
// ─────────────────────────────────────────────────────────────────────────────
const audio = {
  ctx: null, stormNoise: null, stormGain: null,
  bgAudio: new Audio('soundfondo.ogg'), // Se recomienda usar OGG
  
  init() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
    
    this.bgAudio.loop = true;
    this.bgAudio.volume = 0.4;
    this.startBGMusic();
  },
  startBGMusic() {
    this.bgAudio.play().catch(e => console.warn('BGM no pudo iniciar (autoplay bloqueado)', e));
  },
  stopBGMusic() {
    this.bgAudio.pause();
  },
  playLaser() {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(800, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.15);
    gain.gain.setValueAtTime(0.05, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.15);
  },
  playCollision() {
    if (!this.ctx) return;
    const bufferSize = this.ctx.sampleRate * 0.4;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(800, this.ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(100, this.ctx.currentTime + 0.4);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.4, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.4);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    noise.start();
  },
  startStorm() {
    if (!this.ctx || this.stormNoise) return;
    const bufferSize = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
    this.stormNoise = this.ctx.createBufferSource();
    this.stormNoise.buffer = buffer;
    this.stormNoise.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 350;
    this.stormGain = this.ctx.createGain();
    this.stormGain.gain.setValueAtTime(0.001, this.ctx.currentTime);
    this.stormGain.gain.linearRampToValueAtTime(0.4, this.ctx.currentTime + 2);
    this.stormNoise.connect(filter);
    filter.connect(this.stormGain);
    this.stormGain.connect(this.ctx.destination);
    this.stormNoise.start();
  },
  stopStorm() {
    if (this.stormGain && this.stormNoise) {
      this.stormGain.gain.linearRampToValueAtTime(0.001, this.ctx.currentTime + 1);
      setTimeout(() => { if(this.stormNoise) { this.stormNoise.stop(); this.stormNoise = null; } }, 1000);
    }
  }
};

// ─────────────────────────────────────────────────────────────────────────────
//  THREE.JS SETUP
// ─────────────────────────────────────────────────────────────────────────────
const canvas   = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1); // fijo a 1 para máximo rendimiento
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false; // deshabilitado: no visible en el espacio oscuro
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;

const scene  = new THREE.Scene();
scene.fog    = new THREE.FogExp2(0x03050f, 0.007);

const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 500);
camera.position.set(0, CFG.CAMERA_Y, CFG.CAMERA_Z);
camera.lookAt(0, 0, 0);

// ─────────────────────────────────────────────────────────────────────────────
//  HELPERS DE COLOR
// ─────────────────────────────────────────────────────────────────────────────
const C = {
  primary:  0x00d4ff,
  accent:   0x7b2fff,
  danger:   0xff3060,
  gold:     0xffd700,
  hull:     0x1a2540,
  hullDark: 0x0d1628,
  engine1:  0x00d4ff,
  engine2:  0x7b2fff,
  cockpit:  0x80ffff,
};

// ─────────────────────────────────────────────────────────────────────────────
//  ILUMINACIÓN
// ─────────────────────────────────────────────────────────────────────────────
function setupLights() {
  // Luz ambiente — más brillante para ver la nave
  const ambient = new THREE.AmbientLight(0x223355, 1.8);
  scene.add(ambient);

  // Luz principal desde adelante (simula el sol distante)
  const sun = new THREE.DirectionalLight(0xaaddff, 2.5);
  sun.position.set(5, 10, -30);
  sun.castShadow = false;
  scene.add(sun);

  // Luz de relleno desde la cámara (ilumina la parte trasera de la nave)
  const camFill = new THREE.DirectionalLight(0x5599ff, 2.0);
  camFill.position.set(0, 2, 20);
  scene.add(camFill);

  // Rim light lateral izquierdo
  const rimL = new THREE.DirectionalLight(0x7b2fff, 1.2);
  rimL.position.set(-8, 3, 5);
  scene.add(rimL);

  // Rim light lateral derecho
  const rimR = new THREE.DirectionalLight(0x00d4ff, 1.2);
  rimR.position.set(8, 3, 5);
  scene.add(rimR);

  // Point light de motor (se actualiza con la nave)
  const engineLight = new THREE.PointLight(C.engine1, 5, 12);
  engineLight.position.set(0, 0, 2);
  scene.add(engineLight);

  return { engineLight };
}
const lights = setupLights();

// ─────────────────────────────────────────────────────────────────────────────
//  FONDO ESTELAR
// ─────────────────────────────────────────────────────────────────────────────
function createStarfield() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(CFG.STARS_COUNT * 3);
  const col = new Float32Array(CFG.STARS_COUNT * 3);

  for (let i = 0; i < CFG.STARS_COUNT; i++) {
    const r = 180 + Math.random() * 80;
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.acos(2 * Math.random() - 1);
    pos[i*3]   = r * Math.sin(phi) * Math.cos(theta);
    pos[i*3+1] = r * Math.sin(phi) * Math.sin(theta);
    pos[i*3+2] = r * Math.cos(phi);
    // Colores variados: azul frío, blanco, lila
    const t = Math.random();
    if (t < 0.5)       { col[i*3]=0.75; col[i*3+1]=0.88; col[i*3+2]=1.0; }
    else if (t < 0.75) { col[i*3]=1.0;  col[i*3+1]=1.0;  col[i*3+2]=1.0; }
    else                { col[i*3]=0.75; col[i*3+1]=0.65; col[i*3+2]=1.0; }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));

  // sizeAttenuation:false → tamaño fijo en píxeles, no cuadrados enormes
  const mat = new THREE.PointsMaterial({
    size: 1.5, vertexColors: true, transparent: true,
    opacity: 0.95, sizeAttenuation: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const stars = new THREE.Points(geo, mat);
  scene.add(stars);
  return stars;
}
const stars = createStarfield();

// ─────────────────────────────────────────────────────────────────────────────
//  PARTÍCULAS DE NEBULOSA
// ─────────────────────────────────────────────────────────────────────────────
function createNebula() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(CFG.NEBULA_PARTICLES * 3);
  const col = new Float32Array(CFG.NEBULA_PARTICLES * 3);
  for (let i = 0; i < CFG.NEBULA_PARTICLES; i++) {
    pos[i*3]   = (Math.random() - .5) * 120;
    pos[i*3+1] = (Math.random() - .5) * 60;
    pos[i*3+2] = -50 - Math.random() * 100;
    const t = Math.random();
    if (t < .5) { col[i*3]=0.1; col[i*3+1]=0.05; col[i*3+2]=0.4; }
    else         { col[i*3]=0.0; col[i*3+1]=0.2;  col[i*3+2]=0.5; }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  // sizeAttenuation:false evita los cuadrados gigantes en pantalla
  const mat = new THREE.PointsMaterial({
    size: 2.5, vertexColors: true, transparent: true,
    opacity: 0.18, sizeAttenuation: false,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const nebula = new THREE.Points(geo, mat);
  scene.add(nebula);
  return nebula;
}
createNebula();

// ─────────────────────────────────────────────────────────────────────────────
//  CONSTRUCCIÓN DE LA NAVE (con modelo GLB)
// ─────────────────────────────────────────────────────────────────────────────
const ship = new THREE.Group();
ship.position.set(0, 0, 2);
// ship.rotation.y = Math.PI; // Ajustar rotación inicial si el GLB no mira al frente (-Z)
scene.add(ship);

const loader = new GLTFLoader();
loader.load('nave.glb', (gltf) => {
  const model = gltf.scene;
  
  // Calcular caja delimitadora
  const box = new THREE.Box3().setFromObject(model);
  const center = new THREE.Vector3();
  box.getCenter(center);
  
  // Centrar el pivote del modelo
  model.position.sub(center);
  
  const wrapper = new THREE.Group();
  wrapper.add(model);
  
  // Rotación base. Giramos -90 grados en Y para mirar al frente
  // y 180 grados en X para que no esté de cabeza
  wrapper.rotation.set(Math.PI, -Math.PI / 2, 0);

  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z);
  
  // Escalar para que mida el triple de la procedural original (10.5 unidades aprox)
  if (maxDim > 0) {
    const scale = (3.5 * 3) / maxDim;
    wrapper.scale.setScalar(scale);
  }

  model.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
  
  ship.add(wrapper);
}, undefined, (error) => {
  console.error('Error cargando la nave:', error);
});

ship.userData = {
  engineLight: lights.engineLight,
  boostParticles: null,
};

// ─────────────────────────────────────────────────────────────────────────────
//  SISTEMA DE PARTÍCULAS DE MOTOR (exhaust trail)
// ─────────────────────────────────────────────────────────────────────────────
class ExhaustSystem {
  constructor(position, color) {
    this.position = position; // offset relativo a la nave
    this.color = color;
    this.maxParticles = 40; // reducido para rendimiento
    this._nextIdx = 0;      // índice circular O(1) — evita .find() en cada frame
    this.particles = [];
    this.geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(this.maxParticles * 3);
    this.alphas = new Float32Array(this.maxParticles);
    this.sizes  = new Float32Array(this.maxParticles);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('alpha',    new THREE.BufferAttribute(this.alphas, 1));
    this.geo.setAttribute('size',     new THREE.BufferAttribute(this.sizes, 1));

    this.mat = new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: `
        attribute float alpha;
        attribute float size;
        varying float vAlpha;
        void main() {
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * (300.0 / -mv.z);
        }
      `,
      fragmentShader: `
        uniform vec3 color;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(.5));
          if (d > .5) discard;
          float a = (1.0 - d*2.0) * vAlpha;
          gl_FragColor = vec4(color, a);
        }
      `,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.geo, this.mat);
    scene.add(this.points);
    for (let i = 0; i < this.maxParticles; i++)
      this.particles.push({ alive: false, life: 0, maxLife: 0, vx: 0, vy: 0, vz: 0, x: 0, y: 0, z: 0 });
  }

  emit(shipX, shipY, shipZ, boostActive) {
    const count = boostActive ? 3 : 2;
    for (let c = 0; c < count; c++) {
      // Índice circular: sobrescribe la partícula más antigua — O(1)
      const p = this.particles[this._nextIdx];
      this._nextIdx = (this._nextIdx + 1) % this.maxParticles;
      if (!p) return;
      p.alive = true;
      p.maxLife = p.life = 0.3 + Math.random() * 0.3;
      p.x = shipX + this.position.x + (Math.random() - .5) * 0.15;
      p.y = shipY + this.position.y + (Math.random() - .5) * 0.15;
      p.z = shipZ + this.position.z;
      const spread = boostActive ? 0.6 : 0.3; // Más amplio
      p.vx = (Math.random() - .5) * spread;
      p.vy = (Math.random() - .5) * spread;
      p.vz = boostActive ? 8 + Math.random() * 4 : 4.5 + Math.random() * 3; // Más fuerza hacia atrás
    }
  }

  update(dt) {
    let idx = 0;
    for (const p of this.particles) {
      if (p.alive) {
        p.life -= dt;
        if (p.life <= 0) { p.alive = false; continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const t = p.life / p.maxLife;
        this.positions[idx*3]   = p.x;
        this.positions[idx*3+1] = p.y;
        this.positions[idx*3+2] = p.z;
        this.alphas[idx] = t;
        // Escalar tamaño de partícula para que se vea bien con la nave gigante
        this.sizes[idx]  = (1.5 + (1 - t) * 3) * 2.0;
        idx++;
      }
    }
    // Clear rest
    for (let i = idx; i < this.maxParticles; i++) {
      this.positions[i*3] = this.positions[i*3+1] = this.positions[i*3+2] = 9999;
      this.alphas[i] = 0; this.sizes[i] = 0;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate    = true;
    this.geo.attributes.size.needsUpdate     = true;
  }

  dispose() { scene.remove(this.points); }
}

// Sistema de partículas de explosión
class ExplosionSystem {
  constructor() {
    this.active = false;
    this.particles = [];
    this.t = 0;
    this.maxT = 1.2;
    const N = 120;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3);
    this.sz  = new Float32Array(N);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color',    new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('size',     new THREE.BufferAttribute(this.sz, 1));
    this.N = N;
    this.mat = new THREE.PointsMaterial({
      vertexColors: true, size: 2, transparent: true,
      opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false,
      sizeAttenuation: true,
    });
    this.pts = new THREE.Points(this.geo, this.mat);
    this.pts.visible = false;
    scene.add(this.pts);
  }

  explode(x, y, z) {
    this.active = true; this.t = 0;
    this.pts.visible = true;
    this.particles = [];
    for (let i = 0; i < this.N; i++) {
      const r   = Math.random() * 8;
      const th  = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      this.particles.push({
        x, y, z,
        vx: r * Math.sin(phi) * Math.cos(th),
        vy: r * Math.sin(phi) * Math.sin(th),
        vz: r * Math.cos(phi),
        r: Math.random() < .5 ? 1.0 : 0.8,
        g: Math.random() * 0.5,
        b: Math.random() < .5 ? 0.8 : 0.0,
      });
    }
  }

  update(dt) {
    if (!this.active) return;
    this.t += dt;
    const progress = this.t / this.maxT;
    this.mat.opacity = Math.max(0, 1 - progress * 1.5);
    if (this.t >= this.maxT) { this.active = false; this.pts.visible = false; return; }
    for (let i = 0; i < this.N; i++) {
      const p = this.particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.vy -= 1 * dt; // leve gravedad
      this.pos[i*3]   = p.x; this.pos[i*3+1] = p.y; this.pos[i*3+2] = p.z;
      this.col[i*3]   = p.r; this.col[i*3+1] = p.g; this.col[i*3+2] = p.b;
      this.sz[i] = 1.5 + progress * 2;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate    = true;
    this.geo.attributes.size.needsUpdate     = true;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  METEORITOS
// ─────────────────────────────────────────────────────────────────────────────
const meteorPool = [];
const METEOR_POOL_SIZE = 40;

function createMeteorMesh(isShard = false) {
  const radius = isShard
    ? 0.2 + Math.random() * 0.25
    : 0.4 + Math.random() * 0.8;
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const posAttr = geo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    posAttr.setX(i, posAttr.getX(i) + (Math.random() - .5) * radius * 0.20);
    posAttr.setY(i, posAttr.getY(i) + (Math.random() - .5) * radius * 0.20);
    posAttr.setZ(i, posAttr.getZ(i) + (Math.random() - .5) * radius * 0.20);
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();

  const rnd = Math.random();
  let col;
  if (rnd < 0.4)      col = new THREE.Color(0.45, 0.38, 0.30);
  else if (rnd < 0.7) col = new THREE.Color(0.35, 0.35, 0.42);
  else                col = new THREE.Color(0.52, 0.42, 0.32);

  const mat = new THREE.MeshStandardMaterial({
    color: col,
    metalness: 0.15 + Math.random() * 0.25,
    roughness: 0.75 + Math.random() * 0.2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;

  if (Math.random() < 0.25) {
    mesh.material.emissive = new THREE.Color(0.6, 0.15, 0.0);
    mesh.material.emissiveIntensity = 0.5;
  }

  mesh.userData = {
    active: false,
    radius,
    isShard,
    isBig: false,   // los grandes fragmentan
    vx: 0, vy: 0,
    spinX: (Math.random() - .5) * 2,
    spinY: (Math.random() - .5) * 2,
    spinZ: (Math.random() - .5) * 2,
  };
  mesh.visible = false;
  scene.add(mesh);
  return mesh;
}

// Pre-crear pool (incluye 12 fragmentos)
for (let i = 0; i < METEOR_POOL_SIZE - 12; i++) meteorPool.push(createMeteorMesh(false));
for (let i = 0; i < 12; i++)                   meteorPool.push(createMeteorMesh(true));

// ── Proyectiles Laser ────────────────────────────────────────────────────────
const laserPool = [];
const LASER_POOL_SIZE = 12;

function createLaserMesh() {
  // Cuerpo principal del laser — cilindro largo y brillante
  const geo = new THREE.CylinderGeometry(0.14, 0.14, 4.5, 10);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xff1a6e, emissive: 0xff1a6e, emissiveIntensity: 8,
    transparent: true, opacity: 1.0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  // halo exterior translúcido
  const haloGeo = new THREE.CylinderGeometry(0.35, 0.35, 4.5, 10);
  const haloMat = new THREE.MeshStandardMaterial({
    color: 0xff1a6e, emissive: 0xff1a6e, emissiveIntensity: 3,
    transparent: true, opacity: 0.35, side: THREE.DoubleSide,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.rotation.x = Math.PI / 2;
  const g = new THREE.Group();
  g.add(mesh);
  g.add(halo);
  g.userData = { active: false, vx: 0, vy: 0 };
  g.visible = false;
  scene.add(g);
  return g;
}
for (let i = 0; i < LASER_POOL_SIZE; i++) laserPool.push(createLaserMesh());

function spawnLaser() {
  const L = laserPool.find(l => !l.userData.active);
  if (!L) return;
  audio.playLaser();
  L.userData.active = true;
  L.visible = true;
  // Spawn lejos enfrente, apunta directo a la nave (con pequeña variación)
  const aimX = ship.position.x + (Math.random() - .5) * 3;
  const aimY = ship.position.y + (Math.random() - .5) * 2;
  const spawnX = aimX + (Math.random() - .5) * 5;
  const spawnY = aimY + (Math.random() - .5) * 3;
  L.position.set(spawnX, spawnY, -55);
  // Velocidad lateral proporcional a la dirección hacia el aim
  const dist = 55 + ship.position.z;
  L.userData.vx = (aimX - spawnX) / dist * CFG.LASER_SPEED;
  L.userData.vy = (aimY - spawnY) / dist * CFG.LASER_SPEED;
}

function spawnMeteorAt(x, y, big = false) {
  const m = meteorPool.find(m => !m.userData.active && !m.userData.isShard);
  if (!m) return;
  m.userData.active = true;
  m.userData.isBig = big;
  m.visible = true;
  m.position.set(x, y, -60);
  const targetX = (Math.random() - .5) * state.laneWidth * 1.2;
  const targetY = (Math.random() - .5) * state.laneHeight * 1.0;
  const dz = 60 + CFG.CAMERA_Z;
  m.userData.vx = (targetX - x) / (dz / state.speed) * state.speed * 0.15;
  m.userData.vy = (targetY - y) / (dz / state.speed) * state.speed * 0.15;
  const levelScale = big ? 1.6 + (state.level - 1) * 0.04 : 1 + (state.level - 1) * 0.05;
  m.scale.setScalar(levelScale);
}

function spawnMeteor() {
  const x = (Math.random() - .5) * state.laneWidth * 2;
  const y = (Math.random() - .5) * state.laneHeight * 2;
  const big = state.level >= 4 && Math.random() < 0.20; // 20% grandes desde nivel 4
  spawnMeteorAt(x, y, big);
}

// ── Fragmentación de meteorito grande ────────────────────────────────────────
function fragmentMeteor(m) {
  for (let i = 0; i < 3; i++) {
    const s = meteorPool.find(p => !p.userData.active && p.userData.isShard);
    if (!s) continue;
    s.userData.active = true;
    s.visible = true;
    s.position.copy(m.position);
    const angle = (i / 3) * Math.PI * 2;
    s.userData.vx = Math.cos(angle) * 1.5;
    s.userData.vy = Math.sin(angle) * 1.5;
    s.scale.setScalar(1);
  }
}

// ── Patrones de formación ─────────────────────────────────────────────────────
const FORMATIONS = [
  // Línea horizontal
  () => {
    const cols = Math.min(3 + Math.floor(state.level / 2), 6);
    const step = (state.laneWidth * 1.8) / (cols - 1);
    for (let i = 0; i < cols; i++) {
      const x = -state.laneWidth * 0.9 + i * step;
      setTimeout(() => spawnMeteorAt(x, (Math.random() - .5) * 2), i * 60);
    }
  },
  // Formación en V
  () => {
    const arms = 3;
    for (let i = 0; i < arms; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const xOff = side * (i + 1) * 2.2;
      const yOff = (i + 1) * 1.2;
      setTimeout(() => spawnMeteorAt(xOff, yOff), i * 90);
      setTimeout(() => spawnMeteorAt(-xOff, yOff), i * 90 + 30);
    }
  },
  // Espiral (puntos en arco)
  () => {
    const count = 5;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI;
      const r = 5;
      const x = Math.cos(angle) * r;
      const y = Math.sin(angle) * r * 0.5;
      setTimeout(() => spawnMeteorAt(x, y), i * 110);
    }
  },
  // Centro bloqueado (cuatro esquinas)
  () => {
    [[-5, 3], [5, 3], [-5, -3], [5, -3]].forEach(([x, y], i) => {
      setTimeout(() => spawnMeteorAt(x, y), i * 80);
    });
  },
];

function spawnWave() {
  // Desde nivel 3 alterna entre oleada normal y formación
  if (state.level >= 3 && state.dodged % 3 === 0) {
    const fi = state.formationIndex % FORMATIONS.length;
    state.formationIndex++;
    FORMATIONS[fi]();
    return;
  }
  const count = Math.floor(1 + state.level * 0.7 + Math.random() * 2);
  for (let i = 0; i < Math.min(count, 5); i++) {
    setTimeout(() => spawnMeteor(), i * 110);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  CONTROLES DE ENTRADA
// ─────────────────────────────────────────────────────────────────────────────
const keys = {};
let mouseX = 0, mouseY = 0;
let touchX = 0, touchY = 0, touching = false;

window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Escape') onEscape();
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') state.boostActive = true;
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') state.boostActive = false;
});

canvas.addEventListener('mousemove', e => {
  mouseX = (e.clientX / window.innerWidth  - 0.5) * 2;
  mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
});

canvas.addEventListener('touchstart', e => {
  touching = true;
  touchX = (e.touches[0].clientX / window.innerWidth  - 0.5) * 2;
  touchY = (e.touches[0].clientY / window.innerHeight - 0.5) * 2;
}, { passive: true });
canvas.addEventListener('touchmove', e => {
  touchX = (e.touches[0].clientX / window.innerWidth  - 0.5) * 2;
  touchY = (e.touches[0].clientY / window.innerHeight - 0.5) * 2;
}, { passive: true });
canvas.addEventListener('touchend', () => { touching = false; touchX = touchY = 0; });

function getInputVector() {
  // Prioridad: teclado > mouse/touch
  let dx = 0, dy = 0;
  if (keys['ArrowLeft']  || keys['KeyA']) dx -= 1;
  if (keys['ArrowRight'] || keys['KeyD']) dx += 1;
  if (keys['ArrowUp']    || keys['KeyW']) dy -= 1;
  if (keys['ArrowDown']  || keys['KeyS']) dy += 1;
  if (dx !== 0 || dy !== 0) return { dx, dy };
  // Mouse / touch
  const ax = touching ? touchX : mouseX;
  const ay = touching ? touchY : mouseY;
  if (Math.abs(ax) > 0.05 || Math.abs(ay) > 0.05) {
    return { dx: ax, dy: ay };
  }
  return { dx: 0, dy: 0 };
}

// ─────────────────────────────────────────────────────────────────────────────
//  HUD UPDATES
// ─────────────────────────────────────────────────────────────────────────────
const elScore    = document.getElementById('hud-score');
const elHiscore  = document.getElementById('hud-hiscore');
const elLevel    = document.getElementById('hud-level');
const elBoostFill= document.getElementById('boost-bar-fill');
const elSpeedFill= document.getElementById('speed-bar-fill');
const elLives    = document.getElementById('hud-lives-icons');
const elPauseScr = document.getElementById('pause-score');

// ── Storm overlay (visual feedback de tormenta — dramático) ─────────────────
const stormOverlay = document.createElement('div');
stormOverlay.id = 'storm-overlay';
Object.assign(stormOverlay.style, {
  position: 'fixed', inset: '0', pointerEvents: 'none',
  zIndex: '998',
  opacity: '0',
  transition: 'opacity 0.5s ease',
  background: 'radial-gradient(ellipse at center, transparent 30%, rgba(255,80,0,0.25) 70%, rgba(200,0,0,0.55) 100%)',
});
document.body.appendChild(stormOverlay);

// Lightning flashes durante tormenta
const lightningEl = document.createElement('div');
lightningEl.id = 'lightning';
Object.assign(lightningEl.style, {
  position: 'fixed', inset: '0', pointerEvents: 'none',
  zIndex: '997', opacity: '0', background: 'rgba(255,200,50,0.18)',
  transition: 'opacity 0.04s',
});
document.body.appendChild(lightningEl);

const stormStyle = document.createElement('style');
stormStyle.textContent = `
  @keyframes stormPulse {
    0%,100% { opacity: 0.55; }
    50%      { opacity: 0.90; }
  }
  #storm-overlay.active { animation: stormPulse 0.9s ease-in-out infinite; }
`;
document.head.appendChild(stormStyle);

// Temporizador de relámpagos
let lightningTimer = 0;
const stormBorder = stormOverlay; // alias para compat con código existente

function updateHUD() {
  elScore.textContent   = Math.floor(state.score);
  elHiscore.textContent = Math.floor(state.hiscore);
  elLevel.textContent   = state.level;
  elBoostFill.style.width = (state.boost / CFG.BOOST_MAX * 100) + '%';
  const speedPct = Math.min(100, ((state.speed - CFG.METEOR_SPEED_BASE) / (CFG.METEOR_SPEED_MAX - CFG.METEOR_SPEED_BASE)) * 100);
  elSpeedFill.style.width = (20 + speedPct * 0.8) + '%';
  // Lives
  const icons = elLives.querySelectorAll('.life-icon');
  icons.forEach((ic, i) => ic.classList.toggle('lost', i >= state.lives));
}

function showFlash(msg, color = '#00d4ff') {
  const el = document.getElementById('flash-msg');
  el.textContent = msg;
  el.style.color = color;
  el.style.textShadow = `0 0 20px ${color}`;
  el.classList.remove('hidden', 'show');
  void el.offsetWidth;
  el.classList.add('show');
  setTimeout(() => { el.classList.remove('show'); el.classList.add('hidden'); }, 950);
}

// ─────────────────────────────────────────────────────────────────────────────
//  GESTIÓN DE PANTALLAS
// ─────────────────────────────────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => { s.classList.remove('active'); s.classList.add('hidden'); });
  if (id) {
    const el = document.getElementById(id);
    el.classList.remove('hidden');
    requestAnimationFrame(() => el.classList.add('active'));
  }
}

function showHUD(visible) {
  const hud = document.getElementById('hud');
  hud.classList.toggle('hidden', !visible);
}

// ─────────────────────────────────────────────────────────────────────────────
//  SISTEMA DE EXHAUSTS GLOBALES
// ─────────────────────────────────────────────────────────────────────────────
let exhausts = [];

function initExhausts() {
  exhausts.forEach(e => e.dispose());
  exhausts = [
    // Reposicionamos los centros multiplicando aprox por 3 y ajustando visualmente
    new ExhaustSystem({ x: 0,    y: -0.2, z: 6.5 }, C.engine1),
    new ExhaustSystem({ x: -2.0, y: -0.4, z: 5.5 }, C.accent),
    new ExhaustSystem({ x:  2.0, y: -0.4, z: 5.5 }, C.accent),
  ];
}

const explosion = new ExplosionSystem();

// ─────────────────────────────────────────────────────────────────────────────
//  COLLISION DETECTION
// ─────────────────────────────────────────────────────────────────────────────
function checkCollisions() {
  if (state.invincible) return;
  const sx = ship.position.x, sy = ship.position.y, sz = ship.position.z;
  const hitRadius = 0.55;

  for (const m of meteorPool) {
    if (!m.userData.active) continue;
    const dx = m.position.x - sx;
    const dy = m.position.y - sy;
    const dz = m.position.z - sz;
    const dist = Math.sqrt(dx*dx + dy*dy + dz*dz);
    const minDist = hitRadius + m.userData.radius * 0.8 * m.scale.x;
    if (dist < minDist) {
      onHit(m);
      return;
    }
  }

  // Colisión con lasers
  for (const L of laserPool) {
    if (!L.userData.active) continue;
    const dx = L.position.x - sx;
    const dy = L.position.y - sy;
    const dz = L.position.z - sz;
    if (Math.sqrt(dx*dx + dy*dy + dz*dz) < 0.65) {
      audio.playCollision();
      // usar explosion sin meteorito
      explosion.explode(L.position.x, L.position.y, L.position.z);
      L.userData.active = false; L.visible = false;
      state.lives--;
      if (state.lives <= 0) { state.lives = 0; updateHUD(); setTimeout(triggerGameOver, 600); }
      else { state.invincible = true; state.invincibleTimer = 2.2; showFlash('⚡ LASER!', '#ff1a6e'); updateHUD(); }
      return;
    }
  }
}

function onHit(meteorMesh) {
  audio.playCollision();
  explosion.explode(meteorMesh.position.x, meteorMesh.position.y, meteorMesh.position.z);
  meteorMesh.userData.active = false;
  meteorMesh.visible = false;

  state.lives--;
  if (state.lives <= 0) {
    state.lives = 0;
    updateHUD();
    setTimeout(triggerGameOver, 600);
  } else {
    state.invincible = true;
    state.invincibleTimer = 2.2;
    showFlash('¡IMPACTO!', '#ff3060');
    updateHUD();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  GAME FLOW
// ─────────────────────────────────────────────────────────────────────────────
let targetX = 0, targetY = 0;
let currentX = 0, currentY = 0;
let clock;

function startGame() {
  // Reset state
  state.score = 0;
  state.lives = 3;
  state.level = 1;
  state.dodged = 0;
  state.boost = CFG.BOOST_MAX;
  state.boostActive = false;
  state.speed = CFG.METEOR_SPEED_BASE;
  state.meteorTimer = 0;
  state.meteorInterval = CFG.METEOR_INTERVAL;
  state.invincible = false;
  state.laserTimer = 0;
  state.stormTimer = 0;
  state.stormActive = false;
  state.stormElapsed = 0;
  state.laneWidth = CFG.LANE_WIDTH;
  state.laneHeight = CFG.LANE_HEIGHT;
  state.formationIndex = 0;
  stormBorder.classList.remove('active');
  state.phase = 'playing';

  // Resetear nave
  ship.position.set(0, 0, 2);
  ship.rotation.set(0, Math.PI, 0);
  ship.visible = true;
  currentX = targetX = 0;
  currentY = targetY = 0;
  mouseX = mouseY = 0;

  // Resetear meteoritos y lasers
  meteorPool.forEach(m => { m.userData.active = false; m.visible = false; });
  laserPool.forEach(l => { l.userData.active = false; l.visible = false; });

  initExhausts();
  updateHUD();

  showScreen(null);
  showHUD(true);

  if (!clock) clock = new THREE.Clock();
  clock.start();

  audio.init();

  showFlash('¡ESQUIVA!', '#00d4ff');
}

function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  elPauseScr.textContent = Math.floor(state.score);
  showScreen('screen-pause');
}

function resumeGame() {
  state.phase = 'playing';
  showScreen(null);
  showHUD(true);
  clock.start();
}

function onEscape() {
  if (state.phase === 'playing') pauseGame();
  else if (state.phase === 'paused') resumeGame();
}

function triggerGameOver() {
  state.phase = 'gameover';
  ship.visible = false;
  audio.stopBGMusic();
  audio.stopStorm();

  if (state.score > state.hiscore) {
    state.hiscore = Math.floor(state.score);
    localStorage.setItem('sd_hi', state.hiscore);
    showFlash('🏆 NUEVO RECORD!', '#ffd700');
  }
  state.gamesPlayed++;
  localStorage.setItem('sd_games', state.gamesPlayed);

  document.getElementById('go-score').textContent  = Math.floor(state.score);
  document.getElementById('go-hiscore').textContent = Math.floor(state.hiscore);
  document.getElementById('go-level').textContent   = state.level;
  document.getElementById('go-dodged').textContent  = state.dodged;

  showHUD(false);
  showScreen('screen-gameover');
}

function goToMenu() {
  state.phase = 'menu';
  ship.visible = false;
  audio.stopBGMusic();
  audio.stopStorm();
  meteorPool.forEach(m => { m.userData.active = false; m.visible = false; });
  exhausts.forEach(e => e.dispose());
  exhausts = [];
  document.getElementById('menu-hiscore').textContent = state.hiscore;
  document.getElementById('menu-games').textContent   = state.gamesPlayed;
  showHUD(false);
  showScreen('screen-menu');
}

// ─────────────────────────────────────────────────────────────────────────────
//  GAME LOOP
// ─────────────────────────────────────────────────────────────────────────────
let lastTime = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock ? clock.getDelta() : 0.016, 0.05);

  // Rotar estrellas lentamente
  stars.rotation.y += 0.00005;
  stars.rotation.x += 0.00002;

  explosion.update(dt);

  if (state.phase !== 'playing') {
    renderer.render(scene, camera);
    return;
  }

  // ── BOOST
  if (state.boostActive && state.boost > 0) {
    state.boost = Math.max(0, state.boost - CFG.BOOST_DRAIN * dt);
    if (state.boost === 0) state.boostActive = false;
  } else if (!state.boostActive) {
    state.boost = Math.min(CFG.BOOST_MAX, state.boost + CFG.BOOST_REGEN * dt);
  }
  const speedMult = (state.boostActive && state.boost > 0) ? CFG.BOOST_MULTIPLIER : 1;

  // ── INPUT → MOVIMIENTO NAVE
  const { dx, dy } = getInputVector();
  targetX = THREE.MathUtils.clamp(dx * CFG.LANE_WIDTH,  -CFG.LANE_WIDTH,  CFG.LANE_WIDTH);
  targetY = THREE.MathUtils.clamp(-dy * CFG.LANE_HEIGHT, -CFG.LANE_HEIGHT, CFG.LANE_HEIGHT);
  currentX += (targetX - currentX) * CFG.SHIP_SMOOTH * dt;
  currentY += (targetY - currentY) * CFG.SHIP_SMOOTH * dt;
  ship.position.x = currentX;
  ship.position.y = currentY;

  // Inclinación de la nave al virar
  ship.rotation.z =  (currentX - targetX) * 0.06 + dx * -0.22;
  ship.rotation.x =  Math.PI + dy *  0.08;

  // Pequeña oscilación idle
  ship.position.y += Math.sin(Date.now() * 0.0015) * 0.04;

  // ── CÁMARA: sigue la nave suavemente
  camera.position.x += (currentX * 0.15 - camera.position.x) * 3 * dt;
  camera.position.y += (currentY * 0.1 + CFG.CAMERA_Y - camera.position.y) * 3 * dt;
  camera.lookAt(ship.position.x * 0.3, ship.position.y * 0.2, 0);

  // ── ENGINE LIGHT
  lights.engineLight.position.set(ship.position.x, ship.position.y, ship.position.z + 0.5);
  lights.engineLight.intensity = state.boostActive ? 6 : 3;
  lights.engineLight.color.setHex(state.boostActive ? C.accent : C.engine1);

  // ── EXHAUST PARTICLES
  for (const ex of exhausts) {
    ex.emit(ship.position.x, ship.position.y, ship.position.z, state.boostActive);
    ex.update(dt);
  }

  // ── METEORITOS
  state.meteorTimer += dt;
  if (state.meteorTimer >= state.meteorInterval) {
    state.meteorTimer = 0;
    spawnWave();
    state.dodged++;
  }

  // Actualizar meteoritos (el bucle se mueve más abajo con stormMult aplicado)
  const effectiveSpeed = state.speed * speedMult;

  // ── COLISIONES (blink de nave cuando invencible)
  if (state.invincible) {
    state.invincibleTimer -= dt;
    ship.visible = Math.floor(Date.now() / 120) % 2 === 0;
    if (state.invincibleTimer <= 0) { state.invincible = false; ship.visible = true; }
  } else {
    checkCollisions();
  }

  // ── LASERS (desde el inicio, nivel 1+)
  {
    state.laserTimer += dt;
    const laserCooldown = Math.max(1.2, CFG.LASER_INTERVAL - state.level * 0.3);
    if (state.laserTimer >= laserCooldown) {
      state.laserTimer = 0;
      const salvo = state.level >= 4 ? 2 : 1;
      for (let i = 0; i < salvo; i++) setTimeout(() => spawnLaser(), i * 350);
    }
  }

  // Actualizar lasers — vx/vy correctamente escalados por dt
  for (const L of laserPool) {
    if (!L.userData.active) continue;
    L.position.z += CFG.LASER_SPEED * dt;
    L.position.x += L.userData.vx * dt;
    L.position.y += L.userData.vy * dt;
    if (L.position.z > CFG.CAMERA_Z) { L.userData.active = false; L.visible = false; }
  }

  // ── TORMENTA (nivel 2+) — overlay visual + camera shake + extra spawns
  if (state.level >= 2) {
    if (!state.stormActive) {
      state.stormTimer += dt;
      if (state.stormTimer >= CFG.STORM_INTERVAL) {
        state.stormTimer = 0;
        state.stormActive = true;
        state.stormElapsed = 0;
        state.stormSpawnTimer = 0;
        audio.startStorm();
        showFlash('🌪⚡ TORMENTA ESTELAR!', '#ff6600');
        stormOverlay.style.opacity = '0.7';
        stormOverlay.classList.add('active');
      }
    } else {
      state.stormElapsed += dt;
      const progress = state.stormElapsed / CFG.STORM_DURATION;

      // —— Camera shake escalado con intensidad
      const shakeAmt = 0.18 * Math.sin(progress * Math.PI); // crece y baja
      camera.position.x += (Math.random() - 0.5) * shakeAmt;
      camera.position.y += (Math.random() - 0.5) * shakeAmt;

      // —— Relámpagos aleatorios
      lightningTimer -= dt;
      if (lightningTimer <= 0) {
        lightningTimer = 0.3 + Math.random() * 0.7;
        lightningEl.style.opacity = '1';
        setTimeout(() => { lightningEl.style.opacity = '0'; }, 40 + Math.random() * 60);
      }

      // —— Spawn extra de meteoritos durante la tormenta (cada 0.35s)
      state.stormSpawnTimer = (state.stormSpawnTimer || 0) + dt;
      if (state.stormSpawnTimer >= 0.35) {
        state.stormSpawnTimer = 0;
        spawnMeteor();
        if (state.level >= 4) spawnMeteor(); // doble desde nivel 4
      }

      // —— Fade out al final
      if (progress > 0.75) {
        stormOverlay.style.opacity = String(0.7 * (1 - (progress - 0.75) / 0.25));
      }

      if (progress >= 1) {
        audio.stopStorm();
        state.stormActive = false;
        state.laneWidth  = CFG.LANE_WIDTH;
        state.laneHeight = CFG.LANE_HEIGHT;
        showFlash('Tormenta pasó ✅', '#00d4ff');
        stormOverlay.style.opacity = '0';
        stormOverlay.classList.remove('active');
        lightningEl.style.opacity = '0';
      }
    }
  }

  // Speed multiplier de tormenta: +35% cuando activa
  const stormMult = state.stormActive ? 1.35 : 1.0;

  // ── Fragmentación: meteoro grande que pasa cerca fragmenta
  for (const m of meteorPool) {
    if (!m.userData.active || !m.userData.isBig) continue;
    if (m.position.z > ship.position.z + 1 && m.position.z < ship.position.z + 5) {
      const dx = m.position.x - ship.position.x;
      const dy = m.position.y - ship.position.y;
      if (Math.sqrt(dx*dx + dy*dy) < 3.5 && !m.userData.fragmented) {
        m.userData.fragmented = true;
        fragmentMeteor(m);
      }
    }
  }

  // ── SCORE Y DIFICULTAD PROGRESIVA
  state.score += CFG.SCORE_PER_SEC * dt * speedMult;
  if (state.score > state.hiscore) state.hiscore = Math.floor(state.score);

  // Subir nivel cada 400 puntos — progresión más rápida y visible
  const newLevel = Math.floor(state.score / 400) + 1;
  if (newLevel > state.level) {
    state.level = newLevel;
    showFlash(`NIVEL ${state.level} 🔥`, '#7b2fff');
    state.speed = Math.min(CFG.METEOR_SPEED_MAX, CFG.METEOR_SPEED_BASE + (state.level - 1) * 3.5);
    state.meteorInterval = Math.max(CFG.METEOR_INTERVAL_MIN, CFG.METEOR_INTERVAL - (state.level - 1) * 0.09);
  }

  // Aplicar stormMult a los meteoritos activos
  for (const m of meteorPool) {
    if (!m.userData.active) continue;
    m.position.z += effectiveSpeed * stormMult * dt;
    m.position.x += m.userData.vx * dt;
    m.position.y += m.userData.vy * dt;
    m.rotation.x += m.userData.spinX * dt;
    m.rotation.y += m.userData.spinY * dt;
    m.rotation.z += m.userData.spinZ * dt;
    if (m.position.z > CFG.CAMERA_Z - 4) {
      m.userData.active = false;
      m.userData.fragmented = false;
      m.visible = false;
    }
  }

  updateHUD();
  renderer.render(scene, camera);
}

// ─────────────────────────────────────────────────────────────────────────────
//  RESIZE
// ─────────────────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ─────────────────────────────────────────────────────────────────────────────
//  BOTONES UI
// ─────────────────────────────────────────────────────────────────────────────
document.getElementById('btn-play').addEventListener('click', startGame);
document.getElementById('btn-retry').addEventListener('click', startGame);
document.getElementById('btn-resume').addEventListener('click', resumeGame);
document.getElementById('btn-pause').addEventListener('click', pauseGame);

document.getElementById('btn-menu-from-pause').addEventListener('click', goToMenu);
document.getElementById('btn-menu-from-go').addEventListener('click', goToMenu);

document.getElementById('btn-controls').addEventListener('click', () => {
  const panel = document.getElementById('controls-panel');
  panel.classList.toggle('hidden');
});

// ─────────────────────────────────────────────────────────────────────────────
//  INIT
// ─────────────────────────────────────────────────────────────────────────────
clock = new THREE.Clock();
goToMenu();
animate();
