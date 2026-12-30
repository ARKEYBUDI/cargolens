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

/* Natural muted studio palette with subtle per-SKU tonal variation */
const BASE_RISK_HSL = {
  safe: { h: 148 / 360, s: 0.27, l: 0.43 },
  low: { h: 148 / 360, s: 0.27, l: 0.43 },
  warning: { h: 39 / 360, s: 0.45, l: 0.5 },
  medium: { h: 39 / 360, s: 0.45, l: 0.5 },
  danger: { h: 4 / 360, s: 0.34, l: 0.49 },
  high: { h: 4 / 360, s: 0.34, l: 0.49 },
};

const LEGEND_COLORS = {
  safe: "#4E8A6A",
  warning: "#BA9146",
  danger: "#A95A55",
};

function getBoxColor(riskLevel, itemId) {
  const base = BASE_RISK_HSL[riskLevel] || BASE_RISK_HSL.safe;
  let hash = 0;
  const str = String(itemId || "");
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) % 1000;
  }
  const offset = ((hash % 7) - 3) * 0.016; // subtle +-4.8% tonal step
  const color = new THREE.Color();
  color.setHSL(base.h, base.s, Math.max(0.28, Math.min(0.68, base.l + offset)));
  return color;
}

function disposeObjectTree(group) {
  group.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose());
      } else {
        obj.material.dispose();
      }
    }
  });
  group.clear();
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
    // Bottom rectangle
    x0, y0, z0, x1, y0, z0,
    x1, y0, z0, x1, y0, z1,
    x1, y0, z1, x0, y0, z1,
    x0, y0, z1, x0, y0, z0,
    // Top rectangle
    x0, y1, z0, x1, y1, z0,
    x1, y1, z0, x1, y1, z1,
    x1, y1, z1, x0, y1, z1,
    x0, y1, z1, x0, y1, z0,
    // Vertical pillars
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
  const dist = Math.max(l, w, h) * 1.5 + 3.2;

  if (view === "side") {
    return {
      pos: new THREE.Vector3(cx, cy + 0.4, cz + dist * 0.94),
      target: new THREE.Vector3(cx, cy, cz),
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
      cx + l * 0.72,
      cy + Math.max(h * 1.6, 3.8),
      cz + dist * 0.76
    ),
    target: new THREE.Vector3(cx, cy * 0.85, cz),
  };
}

const ContainerViewport3D = forwardRef(function ContainerViewport3D(
  { containerSpec, placements, itemsById, cog, theme },
  ref
) {
  const hostRef = useRef(null);
  const sceneCtxRef = useRef(null);
  const specRef = useRef(containerSpec);
  const themeRef = useRef(theme);
  const [tooltip, setTooltip] = useState(null);
  const [selectedPlacementKey, setSelectedPlacementKey] = useState(null);
  const selectedKeyRef = useRef(null);

  specRef.current = containerSpec;
  themeRef.current = theme;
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

  // Initialize full-bleed transparent WebGL scene once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const scene = new THREE.Scene();
    scene.background = null; // lets CSS studio gradient show cleanly
    const fogHex = themeRef.current === "light" ? 0xe4e7e2 : 0x121519;
    scene.fog = new THREE.FogExp2(fogHex, 0.019);

    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 180);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.minDistance = 2.4;
    controls.maxDistance = 48.0;
    controls.maxPolarAngle = Math.PI * 0.49;

    // Studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xf3f6fa, 0x1c2026, 0.72);
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.28);
    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.05);
    keyLight.position.set(16, 24, 18);
    const fillLight = new THREE.DirectionalLight(0xc2d1e5, 0.58);
    fillLight.position.set(-16, 12, -14);
    scene.add(hemiLight, ambientLight, keyLight, fillLight);

    const containerGroup = new THREE.Group();
    const cargoGroup = new THREE.Group();
    const selectionGroup = new THREE.Group();
    const cogGroup = new THREE.Group();
    scene.add(containerGroup, cargoGroup, selectionGroup, cogGroup);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pickableMesh = null;
    let placementMeta = [];
    let pointerDownPos = null;

    function updateTooltipFromData(data, clientX, clientY) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rawX = clientX + 16;
      const rawY = clientY - 12;
      const clampedX = Math.max(16, Math.min(rawX, vw - 260));
      const clampedY = Math.max(72, Math.min(rawY, vh - 190));
      setTooltip({
        data,
        x: clampedX,
        y: clampedY,
      });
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
      // Skip raycasting while dragging/orbiting to keep 60fps smooth
      if (e.buttons !== 0) return;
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
      if (Math.hypot(dx, dy) > 4) return;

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

  // Update studio floor grid and container wireframe
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    const isLight = theme === "light";
    const fogHex = isLight ? 0xe4e7e2 : 0x121519;
    ctx.scene.fog = new THREE.FogExp2(fogHex, 0.019);

    disposeObjectTree(ctx.containerGroup);

    const l = containerSpec.length_m;
    const w = containerSpec.width_m;
    const h = containerSpec.height_m;

    // Perspective studio floor grid
    const studioGrid = new THREE.GridHelper(
      60,
      60,
      isLight ? 0xc2c8c0 : 0x262b33,
      isLight ? 0xd4d9d2 : 0x1c2026
    );
    studioGrid.position.set(l / 2, -0.008, w / 2);
    ctx.containerGroup.add(studioGrid);

    // Subtle interior container enclosure
    const shellGeom = new THREE.BoxGeometry(l, h, w);
    const shellMat = new THREE.MeshBasicMaterial({
      color: isLight ? "#CFD4CD" : "#1C2026",
      transparent: true,
      opacity: isLight ? 0.16 : 0.14,
      depthWrite: false,
      side: THREE.BackSide,
    });
    const shell = new THREE.Mesh(shellGeom, shellMat);
    shell.position.set(l / 2, h / 2, w / 2);
    ctx.containerGroup.add(shell);

    // Precision wireframe container frame
    const edgeGeom = new THREE.EdgesGeometry(shellGeom);
    const edgeMat = new THREE.LineBasicMaterial({
      color: isLight ? "#535C56" : "#5D6673",
      transparent: true,
      opacity: 0.9,
    });
    const wire = new THREE.LineSegments(edgeGeom, edgeMat);
    wire.position.set(l / 2, h / 2, w / 2);
    ctx.containerGroup.add(wire);

    // Container deck plate
    const floorGeom = new THREE.PlaneGeometry(l, w);
    const floorMat = new THREE.MeshStandardMaterial({
      color: isLight ? "#D7DCD5" : "#191D22",
      roughness: 0.9,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const floor = new THREE.Mesh(floorGeom, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(l / 2, -0.002, w / 2);
    ctx.containerGroup.add(floor);

    // 1-meter interior floor markings
    const gridPositions = [];
    for (let x = 0; x <= Math.floor(l); x += 1) {
      gridPositions.push(x, 0.002, 0, x, 0.002, w);
    }
    for (let z = 0; z <= Math.floor(w); z += 1) {
      gridPositions.push(0, 0.002, z, l, 0.002, z);
    }
    const gridGeom = new THREE.BufferGeometry();
    gridGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(gridPositions, 3)
    );
    const gridMat = new THREE.LineBasicMaterial({
      color: isLight ? "#ACB3AA" : "#2B313A",
      transparent: true,
      opacity: 0.85,
    });
    ctx.containerGroup.add(new THREE.LineSegments(gridGeom, gridMat));

    // Geometric center crosshair
    const crossPositions = [
      l / 2 - 0.35, 0.005, w / 2,
      l / 2 + 0.35, 0.005, w / 2,
      l / 2, 0.005, w / 2 - 0.35,
      l / 2, 0.005, w / 2 + 0.35,
    ];
    const crossGeom = new THREE.BufferGeometry();
    crossGeom.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(crossPositions, 3)
    );
    const crossMat = new THREE.LineBasicMaterial({
      color: isLight ? "#6F7872" : "#4E5763",
    });
    ctx.containerGroup.add(new THREE.LineSegments(crossGeom, crossMat));

    const axes = new THREE.AxesHelper(1.1);
    axes.position.set(0, 0.006, 0);
    ctx.containerGroup.add(axes);

    ctx.setCameraView("reset");
  }, [containerSpec.length_m, containerSpec.width_m, containerSpec.height_m, theme]);

  // Render cargo boxes using InstancedMesh + single merged LineSegments draw call
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    disposeObjectTree(ctx.cargoGroup);
    disposeObjectTree(ctx.cogGroup);

    const metaList = [];
    const edgeColor = theme === "light" ? "#262C28" : "#111317";
    const gap = 0.014;

    if (placements.length > 0) {
      const unitBoxGeom = new THREE.BoxGeometry(1, 1, 1);
      const cargoMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.72,
        metalness: 0.06,
        transparent: true,
        opacity: 0.93,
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
        color: edgeColor,
        transparent: true,
        opacity: 0.55,
      });
      ctx.cargoGroup.add(new THREE.LineSegments(mergedEdgeGeom, mergedEdgeMat));

      ctx.setPickableInstanced(instanced, metaList);
    } else {
      ctx.setPickableInstanced(null, []);
    }

    if (placements.length > 0 && cog) {
      const markerColor = theme === "light" ? "#1A1E1C" : "#ECEEF0";
      const sphereGeom = new THREE.SphereGeometry(0.12, 20, 20);
      const sphereMat = new THREE.MeshBasicMaterial({
        color: markerColor,
        depthTest: false,
      });
      const sphere = new THREE.Mesh(sphereGeom, sphereMat);
      sphere.position.set(cog.x, cog.y, cog.z);
      sphere.renderOrder = 20;
      ctx.cogGroup.add(sphere);

      const ringGeom = new THREE.RingGeometry(0.17, 0.21, 28);
      const ringMat = new THREE.MeshBasicMaterial({
        color: "#BA9146",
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
        color: "#BA9146",
        transparent: true,
        opacity: 0.85,
        depthTest: false,
      });
      const dropLine = new THREE.Line(dropGeom, dropMat);
      dropLine.renderOrder = 18;
      ctx.cogGroup.add(dropLine);

      const floorDotGeom = new THREE.CircleGeometry(0.085, 20);
      const floorDotMat = new THREE.MeshBasicMaterial({
        color: "#BA9146",
        side: THREE.DoubleSide,
      });
      const floorDot = new THREE.Mesh(floorDotGeom, floorDotMat);
      floorDot.rotation.x = -Math.PI / 2;
      floorDot.position.set(cog.x, 0.012, cog.z);
      ctx.cogGroup.add(floorDot);
    }
  }, [placements, itemsById, cog, theme]);

  // Lightweight selection highlight overlay (avoids rebuilding InstancedMesh on click)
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
    const boxL = Math.max(p.l - gap, 0.05);
    const boxH = Math.max(p.h - gap, 0.05);
    const boxW = Math.max(p.w - gap, 0.05);
    const hlBox = new THREE.BoxGeometry(boxL, boxH, boxW);
    const hlEdges = new THREE.EdgesGeometry(hlBox);
    hlBox.dispose();
    const hlMat = new THREE.LineBasicMaterial({
      color: theme === "light" ? "#1A1E1C" : "#F3F6FA",
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const hlWire = new THREE.LineSegments(hlEdges, hlMat);
    hlWire.position.set(p.x + p.l / 2, p.y + p.h / 2, p.z + p.w / 2);
    hlWire.renderOrder = 25;
    ctx.selectionGroup.add(hlWire);
  }, [selectedPlacementKey, placements, theme]);

  return (
    <div className="viewport-stage" aria-label="Full-bleed 3D container canvas">
      <div ref={hostRef} className="viewport-canvas-host" />

      {/* Quiet top-center color legend */}
      <div className="floating-legend-top glass-pill">
        <span className="legend-item">
          <span
            className="legend-dot"
            style={{ background: LEGEND_COLORS.safe }}
          />
          <span>Safe</span>
        </span>
        <span className="legend-item">
          <span
            className="legend-dot"
            style={{ background: LEGEND_COLORS.warning }}
          />
          <span>Warning</span>
        </span>
        <span className="legend-item">
          <span
            className="legend-dot"
            style={{ background: LEGEND_COLORS.danger }}
          />
          <span>Danger</span>
        </span>
        <span className="legend-item">
          <span className="legend-dot--cog" />
          <span>CoG</span>
        </span>
        <span className="pill-divider" style={{ height: 12 }} />
        <span className="mono" style={{ color: "var(--text-muted)" }}>
          {placements.length} units
        </span>
      </div>

      {placements.length === 0 && (
        <div className="viewport-empty-hint glass-pill">
          Run Analyze &amp; Optimize to render the 3D load plan
        </div>
      )}

      {tooltip && (
        <div
          className="viewport-tooltip glass-pill"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <div className="tooltip-head">
            <span className="item-id">{tooltip.data.item_id}</span>
            <span
              className={`trace-status-text ${
                tooltip.data.risk_level === "danger"
                  ? "status-text--danger"
                  : tooltip.data.risk_level === "warning"
                    ? "status-text--warning"
                    : "status-text--safe"
              }`}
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
                {tooltip.data.l.toFixed(2)} × {tooltip.data.w.toFixed(2)} ×{" "}
                {tooltip.data.h.toFixed(2)}
              </span>
            </div>
            <div className="tooltip-row">
              <span>Coords</span>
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
