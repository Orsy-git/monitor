const threeModuleUrl = 'https://unpkg.com/three@0.160.0/build/three.module.js';
const textureDirectory = '/static/textures/';
const canvas = document.getElementById('globe-canvas');
let globe;
let displayedVessels = [];
let selectedMmsi = null;

function showFallback(message) {
  const fallback = document.createElement('div');
  fallback.className = 'globe-fallback';
  fallback.textContent = message;
  canvas.replaceWith(fallback);
}

function toSpherePoint(THREE, latitude, longitude, radius = 1.48) {
  const lat = THREE.MathUtils.degToRad(latitude);
  const lon = THREE.MathUtils.degToRad(longitude);
  return new THREE.Vector3(
    radius * Math.cos(lat) * Math.cos(lon),
    radius * Math.sin(lat),
    -radius * Math.cos(lat) * Math.sin(lon)
  );
}

async function loadEarthTextures(THREE) {
  const loader = new THREE.TextureLoader();
  const files = [
    'earth_atmos_2048.jpg',
    'earth_normal_2048.jpg',
    'earth_specular_2048.jpg',
    'earth_clouds_1024.png'
  ];
  const textures = await Promise.all(files.map(file => loader.loadAsync(textureDirectory + file)));
  textures[0].colorSpace = THREE.SRGBColorSpace;
  textures[3].colorSpace = THREE.SRGBColorSpace;
  return {
    surface: textures[0],
    normal: textures[1],
    specular: textures[2],
    clouds: textures[3]
  };
}

function makeAtmosphere(THREE) {
  const material = new THREE.ShaderMaterial({
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewPosition = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      void main() {
        float rim = pow(1.0 - max(dot(normalize(vNormal), normalize(vViewPosition)), 0.0), 3.0);
        gl_FragColor = vec4(0.23, 0.61, 0.94, rim * 0.58);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false
  });
  return new THREE.Mesh(new THREE.SphereGeometry(1.57, 72, 56), material);
}

function makeGlobe(THREE, textures) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);
  const initialCameraDistance = 5.3;
  camera.position.set(0, 0, initialCameraDistance);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.setClearColor(0x000000, 0);
  if ('outputColorSpace' in renderer && THREE.SRGBColorSpace) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  scene.add(new THREE.AmbientLight(0xffffff, 0.52));
  const sunlight = new THREE.DirectionalLight(0xffffff, 2.2);
  sunlight.position.set(-3.5, 2.5, 4);
  scene.add(sunlight);

  const group = new THREE.Group();
  const focusRotation = THREE.MathUtils.degToRad(-80);
  group.rotation.y = focusRotation;
  scene.add(group);

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(1.48, 96, 80),
    new THREE.MeshPhongMaterial({
      map: textures.surface,
      normalMap: textures.normal,
      normalScale: new THREE.Vector2(0.42, 0.42),
      specularMap: textures.specular,
      specular: new THREE.Color(0x435f73),
      shininess: 12
    })
  );
  group.add(earth);

  const cloudLayer = new THREE.Mesh(
    new THREE.SphereGeometry(1.502, 80, 64),
    new THREE.MeshPhongMaterial({
      map: textures.clouds,
      transparent: true,
      opacity: 0.19,
      depthWrite: false
    })
  );
  group.add(cloudLayer);
  group.add(makeAtmosphere(THREE));

  const vesselGroup = new THREE.Group();
  group.add(vesselGroup);

  const dakarPoint = toSpherePoint(THREE, 14.6928, -17.4467, 1.526);
  const dakarMarker = new THREE.Mesh(
    new THREE.SphereGeometry(0.024, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xe9a33b })
  );
  dakarMarker.position.copy(dakarPoint);
  group.add(dakarMarker);
  const dakarRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.043, 0.005, 6, 40),
    new THREE.MeshBasicMaterial({ color: 0xf0b657, transparent: true, opacity: 0.8 })
  );
  dakarRing.position.copy(dakarPoint);
  dakarRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dakarPoint.clone().normalize());
  group.add(dakarRing);

  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  return {
    THREE, scene, camera, renderer, group, vesselGroup, dakarRing,
    focusRotation, initialCameraDistance
  };
}

function updateShips(vessels) {
  if (!globe) {
    displayedVessels = vessels;
    return;
  }
  const { THREE, vesselGroup } = globe;
  while (vesselGroup.children.length) {
    const object = vesselGroup.children[0];
    vesselGroup.remove(object);
    object.geometry?.dispose();
    object.material?.dispose();
  }
  for (const vessel of vessels) {
    if (!Number.isFinite(vessel.latitude) || !Number.isFinite(vessel.longitude)) continue;
    const isSelected = vessel.mmsi === selectedMmsi;
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(isSelected ? 0.036 : 0.026, 12, 12),
      new THREE.MeshBasicMaterial({
        color: isSelected ? 0xf2b544 : vessel.alerts?.length ? 0xe85c62 : 0x13b6a3
      })
    );
    dot.position.copy(toSpherePoint(THREE, vessel.latitude, vessel.longitude, 1.526));
    dot.userData.mmsi = vessel.mmsi;
    vesselGroup.add(dot);
  }
}

async function startGlobe() {
  try {
    const THREE = await import(threeModuleUrl);
    if (!window.WebGLRenderingContext) {
      showFallback('Globe 3D indisponible sur ce navigateur.');
      return;
    }
    const textures = await loadEarthTextures(THREE);
    globe = makeGlobe(THREE, textures);
    updateShips(displayedVessels);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const startedAt = performance.now();
    let userRotationX = 0;
    let userRotationY = 0;
    const animate = time => {
      const idleRotation = reducedMotion ? 0 : Math.sin((time - startedAt) * 0.00012) * 0.035;
      globe.group.rotation.x = userRotationX;
      globe.group.rotation.y = globe.focusRotation + userRotationY + idleRotation;
      if (!reducedMotion) {
        globe.dakarRing.scale.setScalar(1 + Math.sin((time - startedAt) * 0.003) * 0.08);
      }
      globe.renderer.render(globe.scene, globe.camera);
      requestAnimationFrame(animate);
    };
    requestAnimationFrame(animate);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragStart = null;
    let previousX = null;
    let previousY = null;
    canvas.addEventListener('pointerdown', event => {
      dragStart = { x: event.clientX, y: event.clientY };
      previousX = event.clientX;
      previousY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      if (previousX === null || previousY === null) return;
      userRotationY += (event.clientX - previousX) * 0.006;
      previousX = event.clientX;
      userRotationX = THREE.MathUtils.clamp(
        userRotationX + (event.clientY - previousY) * 0.006,
        -Math.PI / 2,
        Math.PI / 2
      );
      previousY = event.clientY;
    });
    canvas.addEventListener('pointerup', event => {
      if (!dragStart) return;
      const moved = Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y);
      dragStart = null;
      previousX = null;
      previousY = null;
      if (moved > 5) return;
      const bounds = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, globe.camera);
      const [hit] = raycaster.intersectObjects(globe.vesselGroup.children);
      if (hit?.object.userData.mmsi && window.selectVessel) {
        window.selectVessel(hit.object.userData.mmsi);
      }
    });
    canvas.addEventListener('pointercancel', () => {
      dragStart = null;
      previousX = null;
      previousY = null;
    });

    document.addEventListener('harborwatch:zoom', event => {
      globe.camera.position.z = THREE.MathUtils.clamp(
        globe.camera.position.z + event.detail,
        2.9,
        6
      );
    });
    document.addEventListener('harborwatch:reset-globe', () => {
      userRotationX = 0;
      userRotationY = 0;
      globe.camera.position.set(0, 0, globe.initialCameraDistance);
    });
  } catch (error) {
    console.warn('3D globe could not be loaded', error);
    showFallback('Globe 3D indisponible - la carte 2D reste active.');
  }
}

document.addEventListener('harborwatch:vessels', event => {
  displayedVessels = event.detail;
  updateShips(displayedVessels);
});
document.addEventListener('harborwatch:selection', event => {
  selectedMmsi = event.detail;
  updateShips(displayedVessels);
});
startGlobe();
