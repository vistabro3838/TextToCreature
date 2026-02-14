import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// --- CONFIGURATION ---
const SEGMENT_GAP = 0.55;
const NODE_SIZE = 0.35;
const TANK_SIZE = 25; // Doubled tank size for more research space

// --- INITIALIZATION ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02050a);
// Adjusted fog for the larger tank
scene.fog = new THREE.FogExp2(0x02050a, 0.006);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 3000);
camera.position.set(0, 15, 35);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
document.getElementById('canvas-container').appendChild(renderer.domElement);

// Controls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.05;
controls.minDistance = 5;
controls.maxDistance = 60;
controls.maxPolarAngle = Math.PI * 0.85;
controls.target.set(0, 0, 0);

// Lighting
const ambient = new THREE.AmbientLight(0x70a0ff, 1.2);
scene.add(ambient);

const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(5, 15, 10);
sun.castShadow = true;
sun.shadow.camera.left = -20;
sun.shadow.camera.right = 20;
sun.shadow.camera.top = 20;
sun.shadow.camera.bottom = -20;
sun.shadow.mapSize.width = 1024;
sun.shadow.mapSize.height = 1024;
scene.add(sun);

const pointLight = new THREE.PointLight(0x00f2ff, 25, 60);
pointLight.position.set(0, 10, 0);
scene.add(pointLight);

// Physics
const world = new CANNON.World();
world.gravity.set(0, -9.8, 0); // Standard Earth gravity
world.solver.iterations = 30;
world.defaultContactMaterial.friction = 0.8; // High friction for ground movement
world.defaultContactMaterial.restitution = 0.15; // Minimal bounce
world.broadphase = new CANNON.NaiveBroadphase();
world.allowSleep = true;

// Aquarium Setup (Floor & Walls)
function createAquarium() {
  const wallMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x00f2ff,
    transparent: true,
    opacity: 0.1,
    transmission: 0.5,
    thickness: 0.5,
    roughness: 0.1,
    metalness: 0.1,
    side: THREE.DoubleSide
  });

  const physicsMaterial = new CANNON.Material('wall');
  
  // Floor
  const floorGeo = new THREE.PlaneGeometry(TANK_SIZE * 2, TANK_SIZE * 2);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x0a1a2f, roughness: 0.7 });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -TANK_SIZE/2;
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  const floorBody = new CANNON.Body({ mass: 0, material: physicsMaterial });
  floorBody.addShape(new CANNON.Box(new CANNON.Vec3(TANK_SIZE, 0.5, TANK_SIZE)));
  floorBody.position.y = -TANK_SIZE/2 - 0.5;
  world.addBody(floorBody);

  // Ceiling
  const ceilingBody = new CANNON.Body({ mass: 0, material: physicsMaterial });
  ceilingBody.addShape(new CANNON.Box(new CANNON.Vec3(TANK_SIZE, 0.5, TANK_SIZE)));
  ceilingBody.position.y = TANK_SIZE * 0.8;
  world.addBody(ceilingBody);

  // Walls: [x, y, z, rotX, rotY, rotZ]
  const walls = [
    { pos: [0, 0, -TANK_SIZE], rot: [0, 0, 0] }, // Back
    { pos: [0, 0, TANK_SIZE], rot: [0, 0, 0] },  // Front (invisible but physical)
    { pos: [-TANK_SIZE, 0, 0], rot: [0, Math.PI/2, 0] }, // Left
    { pos: [TANK_SIZE, 0, 0], rot: [0, Math.PI/2, 0] },  // Right
  ];

  walls.forEach((w, i) => {
    const wallBody = new CANNON.Body({ mass: 0, material: physicsMaterial });
    const wallShape = new CANNON.Box(new CANNON.Vec3(
      w.rot[1] === 0 ? TANK_SIZE : 0.5,
      TANK_SIZE * 2, // Taller walls
      w.rot[1] === 0 ? 0.5 : TANK_SIZE
    ));
    wallBody.addShape(wallShape);
    wallBody.position.set(w.pos[0], 0, w.pos[2]);
    world.addBody(wallBody);
  });

  // Grid helper for floor - Larger grid for sense of scale
  const grid = new THREE.GridHelper(TANK_SIZE * 10, 50, 0x00f2ff, 0x0a2040);
  grid.position.y = -TANK_SIZE/2 + 0.01;
  grid.material.opacity = 0.15;
  grid.material.transparent = true;
  scene.add(grid);
}

createAquarium();

// Interaction Globals
let creatures = [];
let foodItems = [];
let mouseConstraint = null;
const mousePos = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const dummyBody = new CANNON.Body({ mass: 0 }); // Kinematic body for mouse anchor
world.addBody(dummyBody);

let time = 0;
let metabolicSpeed = 1.0;
let waterDensity = 1.0;

// --- FOOD SYSTEM ---
function spawnFood() {
  const foodGeo = new THREE.SphereGeometry(0.25, 16, 16);
  const foodMat = new THREE.MeshStandardMaterial({
    color: 0xffdd00,
    emissive: 0xffaa00,
    emissiveIntensity: 1.5,
    metalness: 0.4,
    roughness: 0.3
  });
  const foodMesh = new THREE.Mesh(foodGeo, foodMat);
  foodMesh.castShadow = true;
  
  const foodBody = new CANNON.Body({
    mass: 0.1,
    shape: new CANNON.Sphere(0.25),
    position: new CANNON.Vec3(
      (Math.random() - 0.5) * TANK_SIZE * 1.5,
      Math.random() * 5 + 2,
      (Math.random() - 0.5) * TANK_SIZE * 1.5
    ),
    linearDamping: 0.8,
    angularDamping: 0.9
  });
  
  foodBody.threeMesh = foodMesh;
  scene.add(foodMesh);
  world.addBody(foodBody);
  
  const food = {
    id: Math.random().toString(36).substr(2, 5),
    mesh: foodMesh,
    body: foodBody,
    consumed: false
  };
  
  foodItems.push(food);
  updateUI();
  return food;
}

function removeFood(food) {
  scene.remove(food.mesh);
  world.removeBody(food.body);
  foodItems = foodItems.filter(f => f.id !== food.id);
  updateUI();
}

// --- BIO-DIVERSITY ENGINE ---

function getBioMaterial(letter, isOrnament = false) {
  const code = letter.charCodeAt(0);
  const hue = (code * 137.5) % 360;
  const saturation = isOrnament ? 95 : (60 + (code % 30));
  const lightness = isOrnament ? 65 : (45 + (code % 20));
  const color = new THREE.Color(`hsl(${hue}, ${saturation}%, ${lightness}%)`);
  return new THREE.MeshStandardMaterial({
    color: color,
    emissive: color,
    emissiveIntensity: isOrnament ? 1.5 : 0.4,
    roughness: isOrnament ? 0.05 : 0.25,
    metalness: isOrnament ? 0.6 : 0.3,
    transparent: true,
    opacity: isOrnament ? 0.85 : 0.95
  });
}

function createBioMesh(letter, prevChar, nextChar) {
  const group = new THREE.Group();
  let geo;
  const l = letter.toUpperCase();
  const mat = getBioMaterial(l);
  
  // Diverse Base Geometries
  if ("AEIOU".includes(l)) {
    geo = new THREE.SphereGeometry(NODE_SIZE, 32, 32);
  } else if ("LMN".includes(l)) {
    geo = new THREE.CapsuleGeometry(NODE_SIZE * 0.5, SEGMENT_GAP * 0.9, 16, 16);
  } else if ("XYZ".includes(l)) {
    geo = new THREE.TorusGeometry(NODE_SIZE * 0.7, NODE_SIZE * 0.2, 16, 32);
  } else if ("0123456789".includes(l)) {
    geo = new THREE.OctahedronGeometry(NODE_SIZE, 1);
  } else if ("+-*/=".includes(l)) {
    geo = new THREE.DodecahedronGeometry(NODE_SIZE * 0.8, 0);
  } else if ("BCDFG".includes(l)) {
    geo = new THREE.TetrahedronGeometry(NODE_SIZE * 1.1, 0);
  } else if ("HKPQR".includes(l)) {
    geo = new THREE.IcosahedronGeometry(NODE_SIZE, 0);
  } else if ("STVW".includes(l)) {
    geo = new THREE.CylinderGeometry(NODE_SIZE * 0.7, NODE_SIZE * 0.7, NODE_SIZE * 1.5, 8);
  } else if ("JN".includes(l)) {
    geo = new THREE.TorusKnotGeometry(NODE_SIZE * 0.5, NODE_SIZE * 0.15, 64, 8);
  } else {
    geo = new THREE.BoxGeometry(NODE_SIZE * 1.2, NODE_SIZE * 1.2, NODE_SIZE * 1.2, 3, 3, 3);
  }

  const coreMesh = new THREE.Mesh(geo, mat);
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  group.add(coreMesh);

  const ornamentMat = getBioMaterial(l, true);
  
  // Receptors with stalks for vowels
  if ("AEIOU".includes(l)) {
    const numReceptors = l === 'A' ? 6 : l === 'E' ? 4 : l === 'I' ? 8 : l === 'O' ? 3 : 5;
    for (let i = 0; i < numReceptors; i++) {
      const stalkGeo = new THREE.CylinderGeometry(0.02, 0.02, NODE_SIZE * 0.6, 4);
      const stalk = new THREE.Mesh(stalkGeo, ornamentMat);
      const angle = (i / numReceptors) * Math.PI * 2;
      const radius = NODE_SIZE * 1.0;
      stalk.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
      stalk.rotation.z = Math.PI/2;
      stalk.rotation.y = -angle;
      group.add(stalk);
      
      const receptor = new THREE.Mesh(new THREE.SphereGeometry(NODE_SIZE * 0.15, 8, 8), ornamentMat);
      receptor.position.set(Math.cos(angle) * (radius + NODE_SIZE * 0.3), 0, Math.sin(angle) * (radius + NODE_SIZE * 0.3));
      group.add(receptor);
      receptor.name = "receptor";
    }
  }

  // Animated appendages for specific letters
  if ("BCDFG".includes(l)) {
    for (let i = 0; i < 4; i++) {
      const appendage = new THREE.Mesh(
        new THREE.ConeGeometry(NODE_SIZE * 0.12, NODE_SIZE * 1.2, 6),
        ornamentMat
      );
      const angle = (i / 4) * Math.PI * 2 + Math.PI/4;
      appendage.position.set(Math.cos(angle) * NODE_SIZE * 0.6, 0, Math.sin(angle) * NODE_SIZE * 0.6);
      appendage.rotation.z = angle + Math.PI/2;
      group.add(appendage);
      appendage.name = "tentacle";
    }
  }

  // Rotating plates for H-K-P-Q-R
  if ("HKPQR".includes(l)) {
    const plateGeo = new THREE.BoxGeometry(NODE_SIZE * 1.5, NODE_SIZE * 0.1, NODE_SIZE * 0.4);
    for (let i = 0; i < 3; i++) {
      const plate = new THREE.Mesh(plateGeo, ornamentMat);
      plate.rotation.y = (i / 3) * Math.PI * 2;
      group.add(plate);
      plate.name = "plate";
    }
  }

  // Cilia/fins for S-T-V-W
  if ("STVW".includes(l)) {
    const numFins = l === 'S' ? 12 : 8;
    const finGeo = new THREE.ConeGeometry(NODE_SIZE * 0.08, NODE_SIZE * 0.7, 6);
    for (let i = 0; i < numFins; i++) {
      const fin = new THREE.Mesh(finGeo, ornamentMat);
      const angle = (i / numFins) * Math.PI * 2;
      fin.position.set(Math.cos(angle) * NODE_SIZE * 0.8, Math.sin(i * 0.5) * NODE_SIZE * 0.3, Math.sin(angle) * NODE_SIZE * 0.8);
      fin.rotation.z = angle + Math.PI/2;
      group.add(fin);
      fin.name = "cilia";
    }
  }

  // Orbital rings for digits
  if ("0123456789".includes(l)) {
    const numRings = parseInt(l) % 3 + 1;
    for (let i = 0; i < numRings; i++) {
      const ringGeo = new THREE.TorusGeometry(NODE_SIZE * (1.0 + i * 0.3), 0.03, 8, 32);
      const ring = new THREE.Mesh(ringGeo, ornamentMat);
      ring.rotation.x = (i / numRings) * Math.PI;
      group.add(ring);
      ring.name = "scanner";
    }
  }

  // Pulsating spheres for symbols
  if ("+-*/=!@#$%^&*()".includes(l)) {
    for (let i = 0; i < 6; i++) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(NODE_SIZE * 0.12, 8, 8), ornamentMat);
      const angle = (i / 6) * Math.PI * 2;
      orb.position.set(
        Math.cos(angle) * NODE_SIZE * 1.1,
        Math.sin(angle * 2) * NODE_SIZE * 0.4,
        Math.sin(angle) * NODE_SIZE * 1.1
      );
      group.add(orb);
      orb.name = "orb";
    }
  }

  // Contextual connections based on neighbors
  if (prevChar === l) {
    // Same letter repeated: strong muscle connection
    const bridge = new THREE.Mesh(
      new THREE.CylinderGeometry(NODE_SIZE * 0.15, NODE_SIZE * 0.15, SEGMENT_GAP * 0.8),
      ornamentMat
    );
    bridge.position.y = SEGMENT_GAP/2;
    group.add(bridge);
    bridge.name = "muscle";
  }

  if (prevChar && nextChar) {
    // Middle of sequence: add stabilizer
    const stabilizer = new THREE.Mesh(
      new THREE.TorusGeometry(NODE_SIZE * 0.5, 0.05, 8, 16),
      ornamentMat
    );
    stabilizer.rotation.x = Math.PI/2;
    group.add(stabilizer);
    stabilizer.name = "stabilizer";
  }

  // Additional ornaments based on character type
  if ("XYZ".includes(l)) {
    // Energy spirals
    const spiralGeo = new THREE.TorusKnotGeometry(NODE_SIZE * 0.4, 0.05, 64, 8, 3, 2);
    const spiral = new THREE.Mesh(spiralGeo, ornamentMat);
    group.add(spiral);
    spiral.name = "spiral";
  }

  if ("@#$%&".includes(l)) {
    // Crystalline spikes
    for (let i = 0; i < 8; i++) {
      const spike = new THREE.Mesh(
        new THREE.ConeGeometry(NODE_SIZE * 0.08, NODE_SIZE * 0.9, 4),
        ornamentMat
      );
      const angle = (i / 8) * Math.PI * 2;
      spike.position.set(Math.cos(angle) * NODE_SIZE * 0.5, 0, Math.sin(angle) * NODE_SIZE * 0.5);
      spike.rotation.z = Math.PI/2;
      spike.rotation.y = -angle;
      group.add(spike);
      spike.name = "spike";
    }
  }

  if ("UVW".includes(l)) {
    // Undulating membrane
    const membraneGeo = new THREE.PlaneGeometry(NODE_SIZE * 2, NODE_SIZE * 2, 8, 8);
    const membrane = new THREE.Mesh(membraneGeo, ornamentMat);
    membrane.rotation.x = Math.PI/2;
    group.add(membrane);
    membrane.name = "membrane";
  }

  if ("!?.:;".includes(l)) {
    // Pulsing core orb
    const coreOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(NODE_SIZE * 0.6, 2),
      ornamentMat
    );
    group.add(coreOrb);
    coreOrb.name = "core";
  }

  // Enhanced joint visualizer
  const jointIndicator = new THREE.Mesh(
    new THREE.IcosahedronGeometry(NODE_SIZE * 0.2, 2),
    new THREE.MeshStandardMaterial({ 
      color: 0x00f2ff, 
      emissive: 0x00f2ff, 
      emissiveIntensity: 2.5,
      transparent: true, 
      opacity: 0.95,
      metalness: 0.8,
      roughness: 0.1
    })
  );
  jointIndicator.position.y = -SEGMENT_GAP * 0.45;
  group.add(jointIndicator);
  jointIndicator.name = "synapse";

  return group;
}

function createBioBody(letter, mesh) {
  const l = letter.toUpperCase();
  let mass = 1.0;
  if ("LMN".includes(l)) mass = 1.5;
  if ("AEIOU".includes(l)) mass = 0.8;
  if ("HKPRT".includes(l)) mass = 1.8;
  if ("0123456789".includes(l)) mass = 1.2;
  
  const shape = new CANNON.Sphere(NODE_SIZE);
  const body = new CANNON.Body({
    mass: mass,
    shape: shape,
    linearDamping: 0.15 * waterDensity,
    angularDamping: 0.2 * waterDensity,
    material: new CANNON.Material({ friction: 0.8, restitution: 0.1 })
  });
  body.threeMesh = mesh;
  return body;
}

// Branching-capable builder
function analyzeBodyPlan(dna) {
  // Analyze DNA to determine body architecture
  const hasNumbers = /[0-9]/.test(dna);
  const hasBrackets = /\[/.test(dna);
  const vowelCount = (dna.match(/[AEIOU]/gi) || []).length;
  const rigidCount = (dna.match(/[HKPRT]/gi) || []).length;
  const flexCount = (dna.match(/[SLJNW]/gi) || []).length;
  const complexity = dna.replace(/[\[\]]/g, '').length;
  
  let bodyType = 'chain'; // default: worm/snake
  let locomotion = 'undulate';
  let legCount = 0;
  
  // Determine body plan based on composition
  if (hasBrackets && rigidCount >= 2) {
    bodyType = 'radial'; // spider/star
    legCount = Math.min(Math.max(Math.floor(complexity / 2), 3), 8);
    locomotion = 'walk';
  } else if (hasNumbers && rigidCount >= 1 && complexity >= 5) {
    bodyType = 'quadruped'; // lizard/frog
    legCount = 4;
    locomotion = 'hop';
  } else if (vowelCount >= 3 && complexity >= 6) {
    bodyType = 'winged'; // flying/gliding
    locomotion = 'flap';
  } else if (rigidCount >= 3) {
    bodyType = 'segmented'; // centipede/millipede
    legCount = Math.min(complexity, 12);
    locomotion = 'scuttle';
  } else if (flexCount >= 3) {
    bodyType = 'chain'; // snake/worm
    locomotion = 'slither';
  }
  
  return { bodyType, locomotion, legCount, complexity };
}

function buildCreature(dna, startPos = new THREE.Vector3()) {
  if (!dna) return;
  
  const bodyPlan = analyzeBodyPlan(dna);
  const segments = [];
  const parentStack = [];
  let currentParent = null;
  let segmentIndex = 0;
  
  // Build based on body type
  if (bodyPlan.bodyType === 'radial') {
    // Central body + radial legs
    const core = dna[0] || 'O';
    const mesh = createBioMesh(core, null, null);
    const body = createBioBody(core, mesh);
    body.position.set(startPos.x, startPos.y, startPos.z);
    scene.add(mesh);
    world.addBody(body);
    
    segments.push({
      body, mesh, joints: [], char: core,
      behavior: getBehavior(core, 0)
    });
    
    // Radial legs
    const legDNA = dna.substring(1);
    for (let leg = 0; leg < bodyPlan.legCount; leg++) {
      const angle = (leg / bodyPlan.legCount) * Math.PI * 2;
      const legLength = Math.min(Math.floor(legDNA.length / bodyPlan.legCount), 4);
      let legParent = body;
      
      for (let i = 0; i < legLength; i++) {
        const charIdx = (leg * legLength + i) % legDNA.length;
        const char = legDNA[charIdx];
        const legMesh = createBioMesh(char, i > 0 ? legDNA[charIdx-1] : core, null);
        const legBody = createBioBody(char, legMesh);
        
        const radius = SEGMENT_GAP * 0.8;
        const height = -SEGMENT_GAP * (i + 0.5);
        const offsetX = Math.cos(angle) * (radius + i * SEGMENT_GAP * 0.3);
        const offsetZ = Math.sin(angle) * (radius + i * SEGMENT_GAP * 0.3);
        
        legBody.position.copy(legParent.position.vadd(new CANNON.Vec3(offsetX, height, offsetZ)));
        scene.add(legMesh);
        world.addBody(legBody);
        
        const joints = [];
        const pivotA = new CANNON.Vec3(offsetX * 0.5, height * 0.5, offsetZ * 0.5);
        const pivotB = new CANNON.Vec3(0, SEGMENT_GAP / 2, 0);
        
        // Hinged leg joints for walking
        const hinge = new CANNON.HingeConstraint(legParent, legBody, {
          pivotA: pivotA,
          pivotB: pivotB,
          axisA: new CANNON.Vec3(Math.sin(angle), 0, -Math.cos(angle)),
          axisB: new CANNON.Vec3(Math.sin(angle), 0, -Math.cos(angle)),
        });
        hinge.enableMotor();
        world.addConstraint(hinge);
        joints.push(hinge);
        
        segments.push({
          body: legBody, mesh: legMesh, joints, char,
          behavior: getBehavior(char, segments.length),
          legInfo: { angle, index: i, total: legLength, legNumber: leg }
        });
        
        legParent = legBody;
      }
    }
  } else if (bodyPlan.bodyType === 'quadruped') {
    // Body segments + 4 legs
    const bodyLength = Math.max(Math.floor(dna.length / 2), 2);
    const chars = dna.replace(/[\[\]]/g, '');
    
    // Build spine
    for (let i = 0; i < bodyLength; i++) {
      const char = chars[i % chars.length];
      const mesh = createBioMesh(char, i > 0 ? chars[(i-1) % chars.length] : null, null);
      const body = createBioBody(char, mesh);
      
      if (currentParent) {
        body.position.copy(currentParent.position.vadd(new CANNON.Vec3(0, -SEGMENT_GAP * 0.3, SEGMENT_GAP * 0.8)));
      } else {
        body.position.set(startPos.x, startPos.y, startPos.z);
      }
      
      scene.add(mesh);
      world.addBody(body);
      
      const joints = [];
      if (currentParent) {
        const hinge = new CANNON.HingeConstraint(currentParent, body, {
          pivotA: new CANNON.Vec3(0, -SEGMENT_GAP * 0.15, SEGMENT_GAP * 0.4),
          pivotB: new CANNON.Vec3(0, SEGMENT_GAP * 0.15, -SEGMENT_GAP * 0.4),
          axisA: new CANNON.Vec3(1, 0, 0),
          axisB: new CANNON.Vec3(1, 0, 0),
        });
        world.addConstraint(hinge);
        joints.push(hinge);
      }
      
      segments.push({ body, mesh, joints, char, behavior: getBehavior(char, segments.length), spineIndex: i });
      
      // Attach legs to first and middle segments
      if (i === 0 || i === Math.floor(bodyLength / 2)) {
        const legPositions = [
          { x: -SEGMENT_GAP * 0.6, z: 0, legNum: 0 },
          { x: SEGMENT_GAP * 0.6, z: 0, legNum: 1 }
        ];
        
        legPositions.forEach(pos => {
          const legChar = chars[(i + pos.legNum + bodyLength) % chars.length];
          const legMesh = createBioMesh(legChar, char, null);
          const legBody = createBioBody(legChar, legMesh);
          
          legBody.position.copy(body.position.vadd(new CANNON.Vec3(pos.x, -SEGMENT_GAP * 0.8, pos.z)));
          scene.add(legMesh);
          world.addBody(legBody);
          
          const legHinge = new CANNON.HingeConstraint(body, legBody, {
            pivotA: new CANNON.Vec3(pos.x * 0.5, -SEGMENT_GAP * 0.4, 0),
            pivotB: new CANNON.Vec3(0, SEGMENT_GAP * 0.4, 0),
            axisA: new CANNON.Vec3(0, 0, 1),
            axisB: new CANNON.Vec3(0, 0, 1),
          });
          legHinge.enableMotor();
          world.addConstraint(legHinge);
          
          segments.push({
            body: legBody, mesh: legMesh, joints: [legHinge], char: legChar,
            behavior: getBehavior(legChar, segments.length),
            legInfo: { side: pos.x > 0 ? 'right' : 'left', pair: i, legNumber: pos.legNum }
          });
        });
      }
      
      currentParent = body;
    }
  } else if (bodyPlan.bodyType === 'winged') {
    // Central body + wings
    const chars = dna.replace(/[\[\]]/g, '');
    const bodySize = Math.min(chars.length, 5);
    
    for (let i = 0; i < bodySize; i++) {
      const char = chars[i];
      const mesh = createBioMesh(char, i > 0 ? chars[i-1] : null, null);
      const body = createBioBody(char, mesh);
      
      if (currentParent) {
        body.position.copy(currentParent.position.vadd(new CANNON.Vec3(0, -SEGMENT_GAP * 0.5, 0)));
      } else {
        body.position.set(startPos.x, startPos.y, startPos.z);
      }
      
      scene.add(mesh);
      world.addBody(body);
      
      const joints = [];
      if (currentParent) {
        const flex = new CANNON.PointToPointConstraint(currentParent, new CANNON.Vec3(0, -SEGMENT_GAP * 0.25, 0), body, new CANNON.Vec3(0, SEGMENT_GAP * 0.25, 0));
        world.addConstraint(flex);
        joints.push(flex);
      }
      
      segments.push({ body, mesh, joints, char, behavior: getBehavior(char, segments.length) });
      
      // Add wings to middle segment
      if (i === Math.floor(bodySize / 2)) {
        const wingPositions = [
          { x: -SEGMENT_GAP * 1.2, z: 0, side: 'left' },
          { x: SEGMENT_GAP * 1.2, z: 0, side: 'right' }
        ];
        
        wingPositions.forEach(pos => {
          const wingChar = chars[(i + (pos.side === 'left' ? 1 : 2)) % chars.length];
          const wingMesh = createBioMesh(wingChar, char, null);
          const wingBody = createBioBody(wingChar, wingMesh);
          wingBody.mass = 0.3; // Lighter wings
          
          wingBody.position.copy(body.position.vadd(new CANNON.Vec3(pos.x, 0, pos.z)));
          scene.add(wingMesh);
          world.addBody(wingBody);
          
          const wingHinge = new CANNON.HingeConstraint(body, wingBody, {
            pivotA: new CANNON.Vec3(pos.x * 0.3, 0, 0),
            pivotB: new CANNON.Vec3(-pos.x * 0.1, 0, 0),
            axisA: new CANNON.Vec3(0, 0, 1),
            axisB: new CANNON.Vec3(0, 0, 1),
          });
          wingHinge.enableMotor();
          world.addConstraint(wingHinge);
          
          segments.push({
            body: wingBody, mesh: wingMesh, joints: [wingHinge], char: wingChar,
            behavior: getBehavior(wingChar, segments.length),
            wingInfo: { side: pos.side }
          });
        });
      }
      
      currentParent = body;
    }
  } else if (bodyPlan.bodyType === 'segmented') {
    // Many segments with paired legs
    const chars = dna.replace(/[\[\]]/g, '');
    const segCount = Math.min(chars.length, 10);
    
    for (let i = 0; i < segCount; i++) {
      const char = chars[i];
      const mesh = createBioMesh(char, i > 0 ? chars[i-1] : null, null);
      const body = createBioBody(char, mesh);
      
      if (currentParent) {
        body.position.copy(currentParent.position.vadd(new CANNON.Vec3(0, 0, -SEGMENT_GAP * 0.9)));
      } else {
        body.position.set(startPos.x, startPos.y, startPos.z);
      }
      
      scene.add(mesh);
      world.addBody(body);
      
      const joints = [];
      if (currentParent) {
        const hinge = new CANNON.HingeConstraint(currentParent, body, {
          pivotA: new CANNON.Vec3(0, 0, -SEGMENT_GAP * 0.45),
          pivotB: new CANNON.Vec3(0, 0, SEGMENT_GAP * 0.45),
          axisA: new CANNON.Vec3(1, 0, 0),
          axisB: new CANNON.Vec3(1, 0, 0),
        });
        hinge.enableMotor();
        world.addConstraint(hinge);
        joints.push(hinge);
      }
      
      segments.push({ body, mesh, joints, char, behavior: getBehavior(char, segments.length), segmentIndex: i });
      
      // Add leg pair
      if (i > 0 && i < segCount - 1) {
        [-1, 1].forEach(side => {
          const legChar = chars[(i + segCount + side + 1) % chars.length];
          const legMesh = createBioMesh(legChar, char, null);
          const legBody = createBioBody(legChar, legMesh);
          legBody.mass = 0.5;
          
          legBody.position.copy(body.position.vadd(new CANNON.Vec3(side * SEGMENT_GAP * 0.5, -SEGMENT_GAP * 0.4, 0)));
          scene.add(legMesh);
          world.addBody(legBody);
          
          const legHinge = new CANNON.HingeConstraint(body, legBody, {
            pivotA: new CANNON.Vec3(side * SEGMENT_GAP * 0.25, -SEGMENT_GAP * 0.2, 0),
            pivotB: new CANNON.Vec3(0, SEGMENT_GAP * 0.2, 0),
            axisA: new CANNON.Vec3(0, 0, 1),
            axisB: new CANNON.Vec3(0, 0, 1),
          });
          legHinge.enableMotor();
          world.addConstraint(legHinge);
          
          segments.push({
            body: legBody, mesh: legMesh, joints: [legHinge], char: legChar,
            behavior: getBehavior(legChar, segments.length),
            legInfo: { side: side > 0 ? 'right' : 'left', segment: i }
          });
        });
      }
      
      currentParent = body;
    }
  } else {
    // Default chain (snake/worm)
    const chars = dna.replace(/[\[\]]/g, '');
    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      const prevChar = i > 0 ? chars[i-1] : null;
      const nextChar = i < chars.length - 1 ? chars[i+1] : null;

      const mesh = createBioMesh(char, prevChar, nextChar);
      const body = createBioBody(char, mesh);
      
      if (currentParent) {
        const offset = new CANNON.Vec3(0, -SEGMENT_GAP, 0);
        body.position.copy(currentParent.position.vadd(offset));
      } else {
        body.position.set(startPos.x, startPos.y, startPos.z);
      }

      scene.add(mesh);
      world.addBody(body);

      const joints = [];
      if (currentParent) {
        const pivotA = new CANNON.Vec3(0, -SEGMENT_GAP / 2, 0);
        const pivotB = new CANNON.Vec3(0, SEGMENT_GAP / 2, 0);
        
        const constraint = new CANNON.PointToPointConstraint(currentParent, pivotA, body, pivotB);
        constraint.collideConnected = false;
        world.addConstraint(constraint);
        joints.push(constraint);
        
        const dist = new CANNON.DistanceConstraint(currentParent, body, SEGMENT_GAP * 1.5, 2.0);
        world.addConstraint(dist);
        joints.push(dist);
      }

      const segment = {
        body, mesh, joints, char,
        behavior: getBehavior(char, segments.length)
      };
      segments.push(segment);
      currentParent = body;
    }
  }

  const creature = {
    id: Math.random().toString(36).substr(2, 5),
    dna,
    segments,
    bodyPlan,
    update(t) {
      segments.forEach((s, idx) => {
        s.mesh.position.copy(s.body.position);
        s.mesh.quaternion.copy(s.body.quaternion);
        if (s.behavior) s.behavior(s, t, this);
      });
      
      // Apply locomotion pattern
      this.applyLocomotion(t);
    },
    applyLocomotion(t) {
      const phase = t * metabolicSpeed;
      
      // Add exploration drive - organisms naturally wander
      const explorationForce = new CANNON.Vec3(
        Math.sin(phase * 0.3 + this.id.charCodeAt(0)) * 0.8,
        0,
        Math.cos(phase * 0.3 + this.id.charCodeAt(1)) * 0.8
      );
      
      if (segments[0]) {
        segments[0].body.applyForce(explorationForce, segments[0].body.position);
      }
      
      if (bodyPlan.locomotion === 'walk') {
        // Radial walking - ground contact generates forward thrust
        segments.forEach(s => {
          if (s.legInfo && s.joints[0] && s.joints[0].enableMotor) {
            const legPhase = phase * 3 + s.legInfo.legNumber * (Math.PI * 2 / bodyPlan.legCount);
            const motorSpeed = Math.sin(legPhase) * 8;
            s.joints[0].setMotorSpeed(motorSpeed);
            s.joints[0].setMotorMaxForce(4);
            
            // Ground push when leg extends
            if (Math.sin(legPhase) < -0.3 && s.body.position.y < -TANK_SIZE/2 + 1.5) {
              const pushDir = new CANNON.Vec3(
                Math.cos(s.legInfo.angle) * 0.5,
                0.1,
                Math.sin(s.legInfo.angle) * 0.5
              );
              segments[0].body.applyForce(pushDir, segments[0].body.position);
            }
          }
        });
      } else if (bodyPlan.locomotion === 'hop') {
        // Frog-like hopping with directional control
        const hopCycle = phase * 1.5;
        const hopPhase = hopCycle % 1;
        const jumpDir = Math.sin(hopCycle * 0.2) * Math.PI * 2;
        
        segments.forEach(s => {
          if (s.legInfo && s.joints[0]) {
            if (hopPhase < 0.4) {
              // Crouch phase
              s.joints[0].setMotorSpeed(-10);
              s.joints[0].setMotorMaxForce(6);
            } else if (hopPhase < 0.5) {
              // Jump phase
              s.joints[0].setMotorSpeed(20);
              s.joints[0].setMotorMaxForce(12);
              if (s.legInfo.legNumber === 0 && segments[0].body.position.y < -TANK_SIZE/2 + 2) {
                const jumpForce = new CANNON.Vec3(
                  Math.cos(jumpDir) * 3,
                  5,
                  Math.sin(jumpDir) * 3
                );
                segments[0].body.applyImpulse(jumpForce, segments[0].body.position);
              }
            } else {
              // Recovery
              s.joints[0].setMotorSpeed(0);
              s.joints[0].setMotorMaxForce(2);
            }
          }
        });
      } else if (bodyPlan.locomotion === 'flap') {
        // Wing flapping with directional flight
        const flapCycle = phase * 8;
        const flightDir = phase * 0.4;
        
        segments.forEach(s => {
          if (s.wingInfo && s.joints[0]) {
            const flapSpeed = Math.sin(flapCycle) * 15;
            s.joints[0].setMotorSpeed(s.wingInfo.side === 'left' ? flapSpeed : -flapSpeed);
            s.joints[0].setMotorMaxForce(5);
            
            // Upward and forward thrust when flapping down
            if (Math.sin(flapCycle) < -0.2) {
              const thrust = new CANNON.Vec3(
                Math.cos(flightDir) * 0.8,
                2.5,
                Math.sin(flightDir) * 0.8
              );
              s.body.applyForce(thrust, s.body.position);
            }
          }
        });
        
        // Gliding between flaps
        if (segments[0] && Math.abs(Math.sin(flapCycle)) < 0.3) {
          segments[0].body.applyForce(
            new CANNON.Vec3(Math.cos(flightDir) * 1.2, 0.5, Math.sin(flightDir) * 1.2),
            segments[0].body.position
          );
        }
      } else if (bodyPlan.locomotion === 'scuttle') {
        // Centipede wave motion with forward thrust
        const moveDir = phase * 0.25;
        segments.forEach(s => {
          if (s.legInfo && s.joints[0]) {
            const legPhase = phase * 6 + s.legInfo.segment * 0.8;
            const speed = Math.sin(legPhase) * 10;
            s.joints[0].setMotorSpeed(s.legInfo.side === 'left' ? speed : -speed);
            s.joints[0].setMotorMaxForce(2.5);
            
            // Ground contact creates forward push
            if (Math.abs(Math.sin(legPhase)) > 0.6 && s.body.position.y < -TANK_SIZE/2 + 1.5) {
              const pushForce = new CANNON.Vec3(
                Math.cos(moveDir) * 0.3,
                0,
                Math.sin(moveDir) * 0.3
              );
              s.body.applyForce(pushForce, s.body.position);
            }
          }
          if (s.segmentIndex !== undefined && s.joints[0]) {
            s.joints[0].setMotorSpeed(Math.sin(phase * 4 + s.segmentIndex * 0.5) * 4);
            s.joints[0].setMotorMaxForce(2);
          }
        });
        
        // Main body propulsion
        if (segments[0]) {
          segments[0].body.applyForce(
            new CANNON.Vec3(Math.cos(moveDir) * 1.5, 0, Math.sin(moveDir) * 1.5),
            segments[0].body.position
          );
        }
      } else if (bodyPlan.locomotion === 'slither') {
        // Snake-like undulation with forward motion
        const slitherDir = phase * 0.3;
        segments.forEach((s, idx) => {
          const wavePhase = phase * 4 + idx * 0.5;
          const lateral = Math.sin(wavePhase) * 2;
          const forward = Math.cos(wavePhase) * 0.5;
          
          s.body.applyForce(
            new CANNON.Vec3(
              Math.cos(slitherDir) * forward - Math.sin(slitherDir) * lateral,
              0,
              Math.sin(slitherDir) * forward + Math.cos(slitherDir) * lateral
            ),
            s.body.position
          );
        });
      }
    },
    destroy() {
      segments.forEach(s => {
        scene.remove(s.mesh);
        world.removeBody(s.body);
        s.joints.forEach(j => world.removeConstraint(j));
      });
    }
  };

  creatures.push(creature);
  updateUI();
  return creature;
}

function getBehavior(char, index) {
  const l = char.toUpperCase();
  const phase = index * 0.6;
  
  // Determine sensory capabilities based on character
  const sensorRange = "AEIOU".includes(l) ? 8 : "0123456789".includes(l) ? 12 : "SLJNW".includes(l) ? 5 : 3;
  const sensorStrength = "@#$%&".includes(l) ? 0.8 : "XYZ".includes(l) ? 1.2 : "HKPRT".includes(l) ? 0.3 : 0.5;
  const mobility = "SLJNW".includes(l) ? 1.5 : "STVW".includes(l) ? 1.3 : "HKPRT".includes(l) ? 0.4 : 0.8;

  return (s, t) => {
    const metabolicT = t * metabolicSpeed;
    
    // Core rotation
    s.mesh.rotation.y += 0.015 * metabolicSpeed;
    
    // Food seeking behavior - each organism has unique sensory capabilities
    let nearestFood = null;
    let minDist = sensorRange;
    
    foodItems.forEach(food => {
      if (!food.consumed) {
        const dist = s.body.position.distanceTo(food.body.position);
        if (dist < minDist) {
          minDist = dist;
          nearestFood = food;
        }
      }
    });
    
    if (nearestFood) {
      const direction = nearestFood.body.position.vsub(s.body.position);
      direction.normalize();
      const force = direction.scale(sensorStrength * mobility * 3);
      s.body.applyForce(force, s.body.position);
      
      // Check if can consume (close enough)
      if (minDist < 0.6 && !nearestFood.consumed) {
        nearestFood.consumed = true;
        // Visual feedback
        nearestFood.mesh.material.emissiveIntensity = 3;
        setTimeout(() => removeFood(nearestFood), 200);
        
        // Energy boost
        s.body.applyImpulse(new CANNON.Vec3(0, 0.8, 0), s.body.position);
      }
    }

    // Type specific behaviors
    if ("AEIOU".includes(l)) {
      // Strong pulsing heart-like
      const pulse = 1 + Math.sin(metabolicT * 5 + phase) * 0.3;
      s.mesh.scale.set(pulse, pulse, pulse);
      
      s.mesh.children.forEach(child => {
        if (child.name === "receptor") {
          child.scale.setScalar(0.7 + Math.sin(metabolicT * 9 + phase) * 0.3);
          const offset = Math.sin(metabolicT * 6 + phase) * 0.008;
          child.position.y += offset;
        }
      });
      
      const upForce = Math.sin(metabolicT * 3 + phase) * 3;
      s.body.applyForce(new CANNON.Vec3(
        Math.cos(metabolicT + phase) * 2,
        upForce,
        Math.sin(metabolicT + phase) * 2
      ), s.body.position);
    } 
    else if ("LMN".includes(l)) {
      // Worm-like stretching
      const stretch = 1 + Math.sin(metabolicT * 2.5 + phase) * 0.4;
      s.mesh.scale.set(1/Math.sqrt(stretch), stretch, 1/Math.sqrt(stretch));
      
      const wiggleX = Math.sin(metabolicT * 7 + phase) * 3;
      const wiggleZ = Math.cos(metabolicT * 5 + phase) * 3;
      s.body.applyForce(new CANNON.Vec3(wiggleX * 0.4, 0, wiggleZ * 0.4), s.body.position);
    }
    else if ("SLJNW".includes(l)) {
      // Serpentine wave motion with ground interaction
      const wavePhase = metabolicT * 3 + phase;
      const waveX = Math.cos(wavePhase);
      const waveZ = Math.sin(wavePhase);
      
      // Stronger force when near ground (simulating push-off)
      const groundProximity = Math.max(0, 1 - (s.body.position.y + TANK_SIZE/2) / 3);
      const forceMult = 1 + groundProximity * 2;
      
      s.body.applyForce(new CANNON.Vec3(
        waveX * 3 * forceMult,
        Math.sin(wavePhase * 2) * 1.5,
        waveZ * 3 * forceMult
      ), s.body.position);
      
      s.mesh.rotation.z = waveX * 0.3;
    }
    else if ("HKPRT".includes(l)) {
      // Rigid, walking-like impulses with directional bias
      const stepPhase = Math.floor(metabolicT * 2.5 + phase);
      const walkDir = phase * 0.4;
      
      if (stepPhase % 2 === 0 && s.body.position.y < -TANK_SIZE/2 + 2) {
        const stepForce = new CANNON.Vec3(
          Math.cos(walkDir) * 0.8,
          0.3,
          Math.sin(walkDir) * 0.8
        );
        s.body.applyImpulse(stepForce, s.body.position);
      }
      
      s.mesh.children.forEach(child => {
        if (child.name === "plate") {
          child.rotation.y += 0.02 * metabolicSpeed;
        }
      });
    }
    else if ("BCDFG".includes(l)) {
      // Tentacle propulsion - jet-like motion
      s.mesh.children.forEach((child, idx) => {
        if (child.name === "tentacle") {
          child.rotation.x = Math.sin(metabolicT * 6 + phase + idx) * 0.5;
          child.rotation.y = Math.cos(metabolicT * 4 + phase + idx) * 0.3;
        }
      });
      
      const thrustAngle = metabolicT * 0.6 + phase;
      const thrustPulse = Math.sin(metabolicT * 5 + phase);
      
      // Pulsed jet propulsion
      if (thrustPulse > 0.5) {
        const jetForce = new CANNON.Vec3(
          Math.cos(thrustAngle) * 4,
          1,
          Math.sin(thrustAngle) * 4
        );
        s.body.applyForce(jetForce, s.body.position);
      }
    }
    else if ("STVW".includes(l)) {
      // Cilia rowing motion - coordinated propulsion
      s.mesh.children.forEach((child, idx) => {
        if (child.name === "cilia") {
          child.rotation.z = Math.sin(metabolicT * 12 + phase + idx * 0.5) * 0.6;
        }
      });
      
      const propAngle = metabolicT * 0.8 + phase;
      const rowPhase = metabolicT * 8 + phase;
      
      // Power stroke vs recovery stroke
      const propulsion = Math.sin(rowPhase) > 0 ? Math.sin(rowPhase) * 5 : Math.sin(rowPhase) * 0.5;
      
      s.body.applyForce(new CANNON.Vec3(
        Math.cos(propAngle) * propulsion,
        propulsion * 0.2,
        Math.sin(propAngle) * propulsion
      ), s.body.position);
    }
    else if ("0123456789".includes(l)) {
      // Orbiting scanner rings
      s.mesh.children.forEach((child, idx) => {
        if (child.name === "scanner") {
          child.rotation.x += (0.03 + idx * 0.01) * metabolicSpeed;
          child.rotation.y += (0.02 + idx * 0.01) * metabolicSpeed;
        }
      });
      
      // Enhanced sensor - scans environment actively
      const scanPulse = Math.sin(metabolicT * 4 + phase);
      if (scanPulse > 0.7) {
        const scanForce = new CANNON.Vec3(
          Math.cos(metabolicT + phase) * 0.5,
          0.2,
          Math.sin(metabolicT + phase) * 0.5
        );
        s.body.applyForce(scanForce, s.body.position);
      }
    }
    else if ("+-*/=!@#$%^&*()".includes(l)) {
      // Pulsing orbs
      s.mesh.children.forEach((child, idx) => {
        if (child.name === "orb") {
          const orbitSpeed = metabolicT * (3 + idx * 0.5);
          const radius = NODE_SIZE * 1.1;
          const angle = orbitSpeed + (idx / 6) * Math.PI * 2;
          child.position.x = Math.cos(angle) * radius;
          child.position.z = Math.sin(angle) * radius;
          child.position.y = Math.sin(orbitSpeed * 2) * NODE_SIZE * 0.4;
          child.scale.setScalar(0.8 + Math.sin(orbitSpeed * 4) * 0.2);
        }
      });
    }
    else if ("XYZ".includes(l)) {
      // Energy spirals spinning
      s.mesh.children.forEach(child => {
        if (child.name === "spiral") {
          child.rotation.x += 0.04 * metabolicSpeed;
          child.rotation.y += 0.03 * metabolicSpeed;
        }
      });
      
      // Erratic tumbling motion
      const chaosAngle = metabolicT * 2 + phase;
      const chaosPulse = metabolicT * 7 + phase;
      const chaosStrength = 3;
      
      if (Math.sin(chaosPulse) > 0.6) {
        s.body.applyImpulse(new CANNON.Vec3(
          Math.cos(chaosAngle) * chaosStrength * 0.2,
          Math.sin(chaosPulse) * chaosStrength * 0.15,
          Math.sin(chaosAngle) * chaosStrength * 0.2
        ), s.body.position);
      }
    }
    else if ("@#$%&".includes(l)) {
      // Spike pulsing and rotating
      s.mesh.children.forEach((child, idx) => {
        if (child.name === "spike") {
          const pulse = 1 + Math.sin(metabolicT * 8 + phase + idx * 0.5) * 0.3;
          child.scale.set(pulse, pulse * 1.5, pulse);
        }
      });
      s.mesh.rotation.y += 0.025 * metabolicSpeed;
      
      // Jerky defensive movements
      if (Math.floor(metabolicT * 4 + phase) % 3 === 0) {
        s.body.applyImpulse(new CANNON.Vec3(
          (Math.random() - 0.5) * 0.5,
          0.3,
          (Math.random() - 0.5) * 0.5
        ), s.body.position);
      }
    }
    else if ("UVW".includes(l)) {
      // Undulating membrane - manta ray style
      s.mesh.children.forEach(child => {
        if (child.name === "membrane") {
          child.rotation.z = Math.sin(metabolicT * 4 + phase) * 0.5;
          const scale = 1 + Math.sin(metabolicT * 6 + phase) * 0.2;
          child.scale.set(scale, scale, 1);
        }
      });
      
      // Gliding with wave propulsion
      const glideAngle = metabolicT * 0.5 + phase;
      const waveThrust = Math.sin(metabolicT * 4 + phase);
      
      s.body.applyForce(new CANNON.Vec3(
        Math.cos(glideAngle) * (2 + waveThrust * 2),
        0.8 + waveThrust * 0.5,
        Math.sin(glideAngle) * (2 + waveThrust * 2)
      ), s.body.position);
    }
    else if ("!?.:;".includes(l)) {
      // Pulsing core
      s.mesh.children.forEach(child => {
        if (child.name === "core") {
          const pulse = 1 + Math.sin(metabolicT * 10 + phase) * 0.5;
          child.scale.setScalar(pulse);
        }
      });
      
      // Erratic jumping
      if (Math.sin(metabolicT * 5 + phase) > 0.8) {
        s.body.applyImpulse(new CANNON.Vec3(0, 1.2, 0), s.body.position);
      }
    }

    // Synapse enhanced glow
    s.mesh.children.forEach(child => {
      if (child.name === "synapse") {
        child.material.emissiveIntensity = 2.0 + Math.sin(metabolicT * 15 + phase) * 1.5;
        child.rotation.x += 0.03 * metabolicSpeed;
        child.rotation.y += 0.02 * metabolicSpeed;
      }
    });

    // Universal buoyancy - maintains elevation without excess drift
    const verticalPos = s.body.position.y + TANK_SIZE/2;
    const targetHeight = 2 + Math.sin(metabolicT * 0.5 + phase) * 1.5;
    const buoyancy = (targetHeight - verticalPos) * 0.3;
    s.body.applyForce(new CANNON.Vec3(0, buoyancy, 0), s.body.position);
  };
}

// --- INTERACTION ---

function onMouseDown(e) {
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  
  mousePos.x = (clientX / window.innerWidth) * 2 - 1;
  mousePos.y = -(clientY / window.innerHeight) * 2 + 1;

  raycaster.setFromCamera(mousePos, camera);
  const intersects = raycaster.intersectObjects(scene.children, true);

  if (intersects.length > 0) {
    let target = intersects[0].object;
    while (target.parent && !target.userData.isRoot) {
      if (target.type === 'Mesh') break;
      target = target.parent;
    }
    
    // Find body
    const body = world.bodies.find(b => b.threeMesh && (b.threeMesh === target || b.threeMesh.children.includes(target)));
    if (body) {
      const hitPoint = intersects[0].point;
      const localPivot = body.pointToLocalFrame(new CANNON.Vec3(hitPoint.x, hitPoint.y, hitPoint.z));
      
      dummyBody.position.copy(hitPoint);
      mouseConstraint = new CANNON.PointToPointConstraint(body, localPivot, dummyBody, new CANNON.Vec3(0,0,0));
      world.addConstraint(mouseConstraint);
      
      // Disable camera rotation while dragging a creature
      controls.enabled = false;
    }
  }
}

function onMouseMove(e) {
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  
  mousePos.x = (clientX / window.innerWidth) * 2 - 1;
  mousePos.y = -(clientY / window.innerHeight) * 2 + 1;

  if (mouseConstraint) {
    raycaster.setFromCamera(mousePos, camera);
    
    // Improved mouse dragging: Project onto a plane parallel to the camera
    const dragPlane = new THREE.Plane();
    const cameraDir = new THREE.Vector3();
    camera.getWorldDirection(cameraDir);
    cameraDir.negate();
    
    const planePoint = new THREE.Vector3();
    planePoint.copy(dummyBody.position);
    dragPlane.setFromNormalAndCoplanarPoint(cameraDir, planePoint);
    
    const target = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(dragPlane, target)) {
      dummyBody.position.copy(target);
    }
  }
}

function onMouseUp() {
  if (mouseConstraint) {
    world.removeConstraint(mouseConstraint);
    mouseConstraint = null;
  }
  controls.enabled = true;
}

// --- UI & LOOP ---

function updateUI() {
  document.getElementById('count-creatures').innerText = creatures.length;
  let bodies = 0;
  const bodyTypes = new Set();
  let totalComplexity = 0;
  
  creatures.forEach(c => {
    bodies += c.segments.length;
    bodyTypes.add(c.bodyPlan.bodyType);
    totalComplexity += c.bodyPlan.complexity;
  });
  
  document.getElementById('count-bodies').innerText = bodies;
  document.getElementById('count-food').innerText = foodItems.filter(f => !f.consumed).length;
  
  // Update statistics in drawer
  document.getElementById('stat-organisms').innerText = creatures.length;
  document.getElementById('stat-biomass').innerText = bodies;
  document.getElementById('stat-types').innerText = bodyTypes.size;
  document.getElementById('stat-complexity').innerText = creatures.length > 0 ? (totalComplexity / creatures.length).toFixed(1) : '0';
}

function generateRandomDNA() {
  const complexity = document.getElementById('complexity-select').value;
  const len = complexity === 'simple' ? 3 : complexity === 'medium' ? 7 : 12;
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789[]";
  let dna = "";
  let open = 0;
  for (let i = 0; i < len; i++) {
    let c = chars[Math.floor(Math.random() * chars.length)];
    if (c === '[') open++;
    if (c === ']') { if (open > 0) open--; else continue; }
    dna += c;
  }
  while(open--) dna += ']';
  return dna;
}

// Events
const spawnCreature = (dnaInput) => {
  const dna = dnaInput || "LIFE";
  const startPos = new THREE.Vector3(
    (Math.random() - 0.5) * (TANK_SIZE * 1.5),
    (Math.random() * 5),
    (Math.random() - 0.5) * (TANK_SIZE * 1.5)
  );
  buildCreature(dna.toUpperCase(), startPos);
};

document.getElementById('spawn-btn').onclick = () => {
  spawnCreature(document.getElementById('dna-input').value);
};

document.getElementById('random-btn').onclick = () => {
  const dna = generateRandomDNA();
  document.getElementById('dna-input').value = dna;
  spawnCreature(dna);
};

document.getElementById('clear-btn').onclick = () => {
  creatures.forEach(c => c.destroy());
  creatures = [];
  updateUI();
};

document.getElementById('food-btn').onclick = () => {
  spawnFood();
};

document.getElementById('camera-btn').onclick = () => {
  camera.position.set(0, 15, 35);
  controls.target.set(0, 0, 0);
  controls.update();
};

document.getElementById('fullscreen-btn').onclick = () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => {
      console.error(`Error attempting to enable full-screen mode: ${err.message}`);
    });
  } else {
    document.exitFullscreen();
  }
};

const toggleDrawer = (e) => {
  if (e) e.preventDefault();
  document.getElementById('side-drawer').classList.toggle('open');
};

document.getElementById('config-btn').addEventListener('click', toggleDrawer);
document.getElementById('config-btn').addEventListener('touchstart', (e) => {
  e.preventDefault();
  toggleDrawer();
}, { passive: false });

const infoModal = document.getElementById('info-modal');
document.getElementById('info-btn').onclick = () => infoModal.classList.add('open');
document.querySelector('.close-modal').onclick = () => infoModal.classList.remove('open');
infoModal.onclick = (e) => { if(e.target === infoModal) infoModal.classList.remove('open'); };

document.getElementById('speed-range').oninput = (e) => metabolicSpeed = parseFloat(e.target.value);
document.getElementById('physics-range').oninput = (e) => {
  waterDensity = parseFloat(e.target.value);
  world.bodies.forEach(b => {
    b.linearDamping = 0.3 * waterDensity;
    b.angularDamping = 0.3 * waterDensity;
  });
};
document.getElementById('gravity-select').onchange = (e) => {
  const val = e.target.value;
  world.gravity.set(0, val === 'low' ? -2.0 : val === 'high' ? -15.0 : -9.8, 0);
};

window.addEventListener('mousedown', onMouseDown);
window.addEventListener('mousemove', onMouseMove);
window.addEventListener('mouseup', onMouseUp);
window.addEventListener('touchstart', onMouseDown, {passive: false});
window.addEventListener('touchmove', onMouseMove, {passive: false});
window.addEventListener('touchend', onMouseUp);

// Handle resize
window.onresize = () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
};

// Main Loop
function animate() {
  requestAnimationFrame(animate);
  
  const dt = 1/60;
  time += dt * metabolicSpeed;
  
  world.step(dt);
  
  creatures.forEach(c => c.update(time));
  
  // Update food physics
  foodItems.forEach(food => {
    if (!food.consumed) {
      food.mesh.position.copy(food.body.position);
      food.mesh.quaternion.copy(food.body.quaternion);
      food.mesh.rotation.y += 0.02;
    }
  });
  
  // Dynamic lights
  pointLight.position.x = Math.sin(time * 0.5) * 5;
  pointLight.position.z = Math.cos(time * 0.5) * 5;
  
  controls.update();

  renderer.render(scene, camera);
}

// Start
animate();
// Initialize with diverse specimen examples demonstrating emergent phenotypes
setTimeout(() => {
  buildCreature("FR[OG]3", new THREE.Vector3(-TANK_SIZE*0.4, 3, 0)); // Quadrupedal hopper
  buildCreature("SP[ID]ER7", new THREE.Vector3(TANK_SIZE*0.4, 3, -TANK_SIZE*0.2)); // Radial walker
  buildCreature("DRAGONF[LY]", new THREE.Vector3(0, 8, TANK_SIZE*0.3)); // Winged flapper
  buildCreature("CENT[IP]EDE", new THREE.Vector3(-TANK_SIZE*0.3, 2, -TANK_SIZE*0.4)); // Multi-segmented scuttler
  buildCreature("SERPENT", new THREE.Vector3(TANK_SIZE*0.3, 2, TANK_SIZE*0.4)); // Undulatory chain
  
  // Info modal is available via the info button but doesn't auto-show
}, 500);