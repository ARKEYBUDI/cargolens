import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/* Fixed Palette HSL tones aligned with #8CB33E / #D99B26 / #D94F3D */
const BASE_RISK_HSL = {
  safe: { h: 80 / 360, s: 0.48, l: 0.47 },
  low: { h: 80 / 360, s: 0.48, l: 0.47 },
  warning: { h: 39 / 360, s: 0.70, l: 0.50 },
  medium: { h: 39 / 360, s: 0.70, l: 0.50 },
  danger: { h: 7 / 360, s: 0.67, l: 0.54 },
  high: { h: 7 / 360, s: 0.67, l: 0.54 },
};

const LEGEND_COLORS = {
  safe: "#8CB33E",
  warning: "#D99B26",
  danger: "#D94F3D",
};

function getBoxColor(riskLevel, itemId) {
  const base = BASE_RISK_HSL[riskLevel] || BASE_RISK_HSL.safe;
  let hash = 0;
  const str = String(itemId || "");
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) % 1000;
  }
  const offset = ((hash % 7) - 3) * 0.018;
  const color = new THREE.Color();
  color.setHSL(base.h, base.s, Math.max(0.32, Math.min(0.66, base.l + offset)));
  return color;
}

function disposeObjectTree(group) {
  group.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m.map) m.map.dispose();
        m.dispose();
      });
    }
  });
  group.clear();
}

function createFloorLabelMesh(text, accentHex, widthM = 1.6, depthM = 0.56) {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 112;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // Pill background on floor decal
  ctx.fillStyle = "rgba(35, 38, 33, 0.92)";
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(10, 14, 300, 84, 42);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#F4F5EE";
  ctx.font = '700 40px "Plus Jakarta Sans", "Segoe UI", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 160, 58);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const geom = new THREE.PlaneGeometry(widthM, depthM);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function appendBoxEdges(target, cx, cy, cz, sx, sy, sz) {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;
  const x0 = cx - hx;
  const x1 = cx + hx;
  const y0 = cy - hy;
  const y1 = cy + hy;
  const z0 = cz - hz;
  const z1 = cz + hz;
  target.push(
    x0, y0, z0, x1, y0, z0,
    x1, y0, z0, x1, y0, z1,
    x1, y0, z1, x0, y0, z1,
    x0, y0, z1, x0, y0, z0,
    x0, y1, z0, x1, y1, z0,
    x1, y1, z0, x1, y1, z1,
    x1, y1, z1, x0, y1, z1,
    x0, y1, z1, x0, y1, z0,
    x0, y0, z0, x0, y1, z0,
    x1, y0, z0, x1, y1, z0,
    x1, y0, z1, x1, y1, z1,
    x0, y0, z1, x0, y1, z1
  );
}

function getCameraPose(view, spec) {
  const l = spec.length_m;
  const w = spec.width_m;
  const h = spec.height_m;
  const cx = l / 2;
  const cy = h / 2;
  const cz = w / 2;
  const dist = Math.max(l, w, h) * 1.48 + 2.8;

  if (view === "side") {
    return {
      pos: new THREE.Vector3(cx, cy + 0.35, cz + dist * 0.96),
      target: new THREE.Vector3(cx, cy * 0.95, cz),
    };
  }
  if (view === "top") {
    return {
      pos: new THREE.Vector3(cx, cy + dist * 1.08, cz + 0.01),
      target: new THREE.Vector3(cx, cy, cz),
    };
  }
  return {
    pos: new THREE.Vector3(
      cx + l * 0.68,
      cy + Math.max(h * 1.5, 3.6),
      cz + dist * 0.78
    ),
    target: new THREE.Vector3(cx, cy * 0.85, cz),
  };
}

const ContainerViewport3D = forwardRef(function ContainerViewport3D(
  { containerSpec, placements, itemsById, cog },
  ref
) {
  const stageRef = useRef(null);
  const hostRef = useRef(null);
  const sceneCtxRef = useRef(null);
  const specRef = useRef(containerSpec);
  const selectedKeyRef = useRef(null);
  const [tooltip, setTooltip] = useState(null);
  const [selectedPlacementKey, setSelectedPlacementKey] = useState(null);

  specRef.current = containerSpec;
  selectedKeyRef.current = selectedPlacementKey;

  useImperativeHandle(
    ref,
    () => ({
      setCameraView(view) {
        sceneCtxRef.current?.setCameraView(view);
      },
    }),
    []
  );

  useEffect(() => {
    setSelectedPlacementKey(null);
    setTooltip(null);
  }, [placements, containerSpec.type]);

  // Initialize WebGL scene once inside dark #181A17 bento stage
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x181a17);
    scene.fog = new THREE.FogExp2(0x181a17, 0.016);

    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 180);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.setClearColor(0x181a17, 1);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 2.4;
    controls.maxDistance = 46.0;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // Soft studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xf6f8f1, 0x22261e, 0.85);
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.25);
    const keyLight = new THREE.DirectionalLight(0xfffcf2, 1.08);
    keyLight.position.set(16, 24, 18);
    const fillLight = new THREE.DirectionalLight(0xd4dec2, 0.56);
    fillLight.position.set(-14, 12, -14);
    scene.add(hemiLight, ambientLight, keyLight, fillLight);

    const studioGroup = new THREE.Group();
    const studioGrid = new THREE.GridHelper(64, 64, 0x30362b, 0x22261e);
    studioGrid.position.set(0, -0.01, 0);
    studioGroup.add(studioGrid);

    const containerGroup = new THREE.Group();
    const cargoGroup = new THREE.Group();
    const selectionGroup = new THREE.Group();
    const cogGroup = new THREE.Group();
    scene.add(studioGroup, containerGroup, cargoGroup, selectionGroup, cogGroup);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pickableMesh = null;
    let placementMeta = [];
    let pointerDownPos = null;

    function updateTooltipFromData(data, clientX, clientY) {
      const stageRect = stageRef.current?.getBoundingClientRect();
      if (!stageRect) return;
      const relX = clientX - stageRect.left;
      const relY = clientY - stageRect.top;
      const clampedX = Math.max(12, Math.min(relX + 14, stageRect.width - 228));
      const clampedY = Math.max(48, Math.min(relY - 12, stageRect.height - 146));
      setTooltip({ data, x: clampedX, y: clampedY });
    }

    function pickAt(clientX, clientY) {
      if (!pickableMesh || placementMeta.length === 0) return null;
      const rect = host.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(pickableMesh, false);
      if (hits.length === 0) return null;
      const idx = hits[0].instanceId;
      return typeof idx === "number" ? placementMeta[idx] || null : null;
    }

    function onPointerDown(e) {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    }

    function onPointerMove(e) {
      if (e.buttons !== 0 || e.pointerType === "touch") return;
      const hitData = pickAt(e.clientX, e.clientY);
      if (hitData) {
        renderer.domElement.style.cursor = "pointer";
        if (!selectedKeyRef.current) {
          updateTooltipFromData(hitData, e.clientX, e.clientY);
        }
      } else {
        renderer.domElement.style.cursor = "grab";
        if (!selectedKeyRef.current) {
          setTooltip(null);
        }
      }
    }

    function onPointerUp(e) {
      if (!pointerDownPos) return;
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      pointerDownPos = null;
      if (Math.hypot(dx, dy) > 5) return;

      const hitData = pickAt(e.clientX, e.clientY);
      if (hitData) {
        setSelectedPlacementKey(hitData.key);
        updateTooltipFromData(hitData, e.clientX, e.clientY);
      } else {
        setSelectedPlacementKey(null);
        setTooltip(null);
      }
    }

    function onPointerLeave() {
      if (!selectedKeyRef.current) {
        setTooltip(null);
      }
    }

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);

    const resizeObserver = new ResizeObserver(() => {
      const nw = Math.max(host.clientWidth, 1);
      const nh = Math.max(host.clientHeight, 1);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    resizeObserver.observe(host);

    const initialPose = getCameraPose("reset", specRef.current);
    camera.position.copy(initialPose.pos);
    controls.target.copy(initialPose.target);
    controls.update();

    let animId = 0;
    function animate() {
      animId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    }
    animate();

    sceneCtxRef.current = {
      scene,
      camera,
      controls,
      renderer,
      containerGroup,
      cargoGroup,
      selectionGroup,
      cogGroup,
      setPickableInstanced(mesh, metaList) {
        pickableMesh = mesh;
        placementMeta = metaList;
      },
      setCameraView(view) {
        const pose = getCameraPose(view, specRef.current);
        camera.position.copy(pose.pos);
        controls.target.copy(pose.target);
        controls.update();
      },
    };

    return () => {
      window.cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      controls.dispose();
      disposeObjectTree(studioGroup);
      disposeObjectTree(containerGroup);
      disposeObjectTree(cargoGroup);
      disposeObjectTree(selectionGroup);
      disposeObjectTree(cogGroup);
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      sceneCtxRef.current = null;
    };
  }, []);

  // Build container frame, thin floor grid, and FRONT / DOOR markers
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    disposeObjectTree(ctx.containerGroup);

    const l = containerSpec.length_m;
    const w = containerSpec.width_m;
    const h = containerSpec.height_m;

    // Subtle interior enclosure
    const shellGeom = new THREE.BoxGeometry(l, h, w);
    const shellMat = new THREE.MeshBasicMaterial({
      color: "#22261F",
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.BackSide,
    });
    const shell = new THREE.Mesh(shellGeom, shellMat);
    shell.position.set(l / 2, h / 2, w / 2);
    ctx.containerGroup.add(shell);

    // Wireframe frame
    const edgeGeom = new THREE.EdgesGeometry(shellGeom);
    const edgeMat = new THREE.LineBasicMaterial({
      color: "#7E8971",
      transparent: true,
      opacity: 0.85,
    });
    const wire = new THREE.LineSegments(edgeGeom, edgeMat);
    wire.position.set(l / 2, h / 2, w / 2);
    ctx.containerGroup.add(wire);

    // Container deck plate
    const floorGeom = new THREE.PlaneGeometry(l, w);
    const floorMat = new THREE.MeshStandardMaterial({
      color: "#21251E",
      roughness: 0.92,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const floor = new THREE.Mesh(floorGeom, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(l / 2, -0.002, w / 2);
    ctx.containerGroup.add(floor);

    // 1-meter deck markings
    const gridPositions = [];
    for (let x = 0; x <= Math.floor(l); x += 1) {
      gridPositions.push(x, 0.003, 0, x, 0.003, w);
    }
    for (let z = 0; z <= Math.floor(w); z += 1) {
      gridPositions.push(0, 0.003, z, l, 0.003, z);
    }
    const gridGeom = new THREE.BufferGeometry();
    gridGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(gridPositions, 3)
    );
    const gridMat = new THREE.LineBasicMaterial({
      color: "#384031",
      transparent: true,
      opacity: 0.85,
    });
    ctx.containerGroup.add(new THREE.LineSegments(gridGeom, gridMat));

    // Geometric center crosshair
    const crossPositions = [
      l / 2 - 0.35, 0.006, w / 2,
      l / 2 + 0.35, 0.006, w / 2,
      l / 2, 0.006, w / 2 - 0.35,
      l / 2, 0.006, w / 2 + 0.35,
    ];
    const crossGeom = new THREE.BufferGeometry();
    crossGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(crossPositions, 3)
    );
    const crossMat = new THREE.LineBasicMaterial({ color: "#95B845" });
    ctx.containerGroup.add(new THREE.LineSegments(crossGeom, crossMat));

    // Door frame accent line on x = l
    const doorAccentPositions = [
      l, 0.01, 0, l, 0.01, w,
      l, h, 0, l, h, w,
      l, 0.01, 0, l, h, 0,
      l, 0.01, w, l, h, w,
    ];
    const doorAccentGeom = new THREE.BufferGeometry();
    doorAccentGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(doorAccentPositions, 3)
    );
    const doorAccentMat = new THREE.LineBasicMaterial({ color: "#95B845" });
    ctx.containerGroup.add(new THREE.LineSegments(doorAccentGeom, doorAccentMat));

    // FRONT & DOOR floor decals
    const frontLabel = createFloorLabelMesh("FRONT", "#6E8D2A", 1.5, 0.52);
    frontLabel.position.set(-0.55, 0.012, w / 2);
    frontLabel.rotation.z = -Math.PI / 2;
    ctx.containerGroup.add(frontLabel);

    const doorLabel = createFloorLabelMesh("DOOR", "#95B845", 1.5, 0.52);
    doorLabel.position.set(l + 0.55, 0.012, w / 2);
    doorLabel.rotation.z = -Math.PI / 2;
    ctx.containerGroup.add(doorLabel);

    const axes = new THREE.AxesHelper(0.95);
    axes.position.set(0, 0.008, 0);
    ctx.containerGroup.add(axes);
  }, [
    containerSpec.type,
    containerSpec.length_m,
    containerSpec.width_m,
    containerSpec.height_m,
  ]);

  // Render cargo boxes using InstancedMesh + merged LineSegments
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    disposeObjectTree(ctx.cargoGroup);
    disposeObjectTree(ctx.cogGroup);

    const metaList = [];
    const gap = 0.016;

    if (placements.length > 0) {
      const unitBoxGeom = new THREE.BoxGeometry(1, 1, 1);
      const cargoMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.06,
        transparent: true,
        opacity: 0.94,
      });
      const instanced = new THREE.InstancedMesh(
        unitBoxGeom,
        cargoMat,
        placements.length
      );
      const dummy = new THREE.Object3D();
      const edgePositions = [];

      placements.forEach((p, idx) => {
        const boxL = Math.max(p.l - gap, 0.05);
        const boxH = Math.max(p.h - gap, 0.05);
        const boxW = Math.max(p.w - gap, 0.05);
        const cx = p.x + p.l / 2;
        const cy = p.y + p.h / 2;
        const cz = p.z + p.w / 2;

        dummy.position.set(cx, cy, cz);
        dummy.scale.set(boxL, boxH, boxW);
        dummy.updateMatrix();
        instanced.setMatrixAt(idx, dummy.matrix);
        instanced.setColorAt(idx, getBoxColor(p.risk_level, p.item_id));

        appendBoxEdges(edgePositions, cx, cy, cz, boxL, boxH, boxW);

        const meta = itemsById[p.item_id] || {};
        metaList.push({
          key: `${p.item_id}-${idx}`,
          item_id: p.item_id,
          name: meta.name || p.item_id,
          weight_kg: meta.weight_kg ?? null,
          risk_level: p.risk_level,
          x: p.x,
          y: p.y,
          z: p.z,
          l: p.l,
          w: p.w,
          h: p.h,
        });
      });

      instanced.instanceMatrix.needsUpdate = true;
      if (instanced.instanceColor) {
        instanced.instanceColor.needsUpdate = true;
      }
      instanced.computeBoundingSphere();
      ctx.cargoGroup.add(instanced);

      const mergedEdgeGeom = new THREE.BufferGeometry();
      mergedEdgeGeom.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(edgePositions, 3)
      );
      const mergedEdgeMat = new THREE.LineBasicMaterial({
        color: "#141613",
        transparent: true,
        opacity: 0.72,
      });
      ctx.cargoGroup.add(new THREE.LineSegments(mergedEdgeGeom, mergedEdgeMat));

      ctx.setPickableInstanced(instanced, metaList);
    } else {
      ctx.setPickableInstanced(null, []);
    }

    if (placements.length > 0 && cog) {
      const sphereGeom = new THREE.SphereGeometry(0.13, 20, 20);
      const sphereMat = new THREE.MeshBasicMaterial({
        color: "#F4F5EE",
        depthTest: false,
      });
      const sphere = new THREE.Mesh(sphereGeom, sphereMat);
      sphere.position.set(cog.x, cog.y, cog.z);
      sphere.renderOrder = 20;
      ctx.cogGroup.add(sphere);

      const ringGeom = new THREE.RingGeometry(0.18, 0.23, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: "#D99B26",
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(cog.x, cog.y, cog.z);
      ring.renderOrder = 19;
      ctx.cogGroup.add(ring);

      const dropGeom = new THREE.BufferGeometry();
      dropGeom.setAttribute(
        "position",
        new THREE.Float32BufferAttribute([cog.x, 0.01, cog.z, cog.x, cog.y, cog.z], 3)
      );
      const dropMat = new THREE.LineBasicMaterial({
        color: "#D99B26",
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      const dropLine = new THREE.Line(dropGeom, dropMat);
      dropLine.renderOrder = 18;
      ctx.cogGroup.add(dropLine);

      const floorDotGeom = new THREE.CircleGeometry(0.095, 20);
      const floorDotMat = new THREE.MeshBasicMaterial({
        color: "#D99B26",
        side: THREE.DoubleSide,
      });
      const floorDot = new THREE.Mesh(floorDotGeom, floorDotMat);
      floorDot.rotation.x = -Math.PI / 2;
      floorDot.position.set(cog.x, 0.014, cog.z);
      ctx.cogGroup.add(floorDot);
    }
  }, [placements, itemsById, cog]);

  // Lightweight selection highlight overlay
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    disposeObjectTree(ctx.selectionGroup);
    if (!selectedPlacementKey || placements.length === 0) return;

    const matchIdx = placements.findIndex(
      (p, idx) => `${p.item_id}-${idx}` === selectedPlacementKey
    );
    if (matchIdx === -1) return;

    const p = placements[matchIdx];
    const gap = 0.01;
    const hlBox = new THREE.BoxGeometry(
      Math.max(p.l - gap, 0.05),
      Math.max(p.h - gap, 0.05),
      Math.max(p.w - gap, 0.05)
    );
    const hlEdges = new THREE.EdgesGeometry(hlBox);
    hlBox.dispose();
    const hlMat = new THREE.LineBasicMaterial({
      color: "#F4F5EE",
      depthTest: false,
      transparent: true,
      opacity: 0.98,
    });
    const hlWire = new THREE.LineSegments(hlEdges, hlMat);
    hlWire.position.set(p.x + p.l / 2, p.y + p.h / 2, p.z + p.w / 2);
    hlWire.renderOrder = 25;
    ctx.selectionGroup.add(hlWire);
  }, [selectedPlacementKey, placements]);

  return (
    <div
      ref={stageRef}
      className="viewport-bento"
      aria-label="3D container bento viewport"
    >
      <div ref={hostRef} className="viewport-canvas-host" />

      {/* Top-Left Risk Legend Pill */}
      <div className="stage-hud-top-left">
        <span className="legend-item">
          <span className="legend-dot" style={{ background: LEGEND_COLORS.safe }} />
          <span>Safe</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: LEGEND_COLORS.warning }} />
          <span>Warn</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot" style={{ background: LEGEND_COLORS.danger }} />
          <span>Risk</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot--cog" />
          <span>CoG</span>
        </span>
        <span className="stage-hud-divider" />
        <span className="mono stage-hud-count">{placements.length}u</span>
      </div>

      {/* Top-Right Container Tag */}
      <div className="stage-hud-top-right mono">
        {containerSpec.type} · {containerSpec.length_m.toFixed(1)}m
      </div>

      {placements.length === 0 && (
        <div className="viewport-empty-hint">
          Jalankan Analyze &amp; Optimize untuk menampilkan susunan 3D
        </div>
      )}

      {/* Bottom-Right Floating Camera Presets Pill */}
      <div className="stage-camera-pill" role="group" aria-label="Camera views">
        <button
          type="button"
          className="stage-cam-btn"
          onClick={() => sceneCtxRef.current?.setCameraView("reset")}
        >
          Reset
        </button>
        <button
          type="button"
          className="stage-cam-btn"
          onClick={() => sceneCtxRef.current?.setCameraView("side")}
        >
          Side
        </button>
        <button
          type="button"
          className="stage-cam-btn"
          onClick={() => sceneCtxRef.current?.setCameraView("top")}
        >
          Top
        </button>
      </div>

      {/* Hover / Selection Tooltip */}
      {tooltip && (
        <div
          className="viewport-tooltip"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="tooltip-head">
            <span className="mono tooltip-id">{tooltip.data.item_id}</span>
            <span
              className={`tooltip-risk tooltip-risk--${tooltip.data.risk_level}`}
            >
              {tooltip.data.risk_level}
            </span>
          </div>
          <div className="tooltip-name">{tooltip.data.name}</div>
          <div className="tooltip-rows">
            <div className="tooltip-row">
              <span>Weight</span>
              <span className="mono">
                {tooltip.data.weight_kg !== null
                  ? `${tooltip.data.weight_kg} kg`
                  : "N/A"}
              </span>
            </div>
            <div className="tooltip-row">
              <span>Size (m)</span>
              <span className="mono">
                {tooltip.data.l.toFixed(2)}×{tooltip.data.w.toFixed(2)}×
                {tooltip.data.h.toFixed(2)}
              </span>
            </div>
            <div className="tooltip-row">
              <span>XYZ (m)</span>
              <span className="mono">
                ({tooltip.data.x.toFixed(2)}, {tooltip.data.y.toFixed(2)},{" "}
                {tooltip.data.z.toFixed(2)})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default memo(ContainerViewport3D);
