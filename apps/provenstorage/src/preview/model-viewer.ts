/**
 * Orbit viewer for STL, OBJ, GLB and 3MF. Loaded on demand (dynamic import) so three.js never touches the main
 * bundle or the payment-to-usable path. Parsing happens here, in the browser, on bytes that were already
 * decrypted locally; nothing is sent anywhere. External resources are never fetched.
 */
import type { ViewerKind } from "./classify.js";
import { MODEL_LIMIT } from "./classify.js";

type Model = Exclude<ViewerKind, "csv" | "tsv">;

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

export async function mountModel(host: HTMLElement, bytes: Uint8Array, kind: Model): Promise<() => void> {
  if (bytes.byteLength > MODEL_LIMIT) throw new Error(`over ${Math.round(MODEL_LIMIT / 1024 / 1024)} MB`);
  if (!webglAvailable()) throw new Error("this browser has no WebGL");
  const THREE = await import("three");
  const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  const material = new THREE.MeshStandardMaterial({ color: 0x9db4d0, metalness: 0.15, roughness: 0.55, side: THREE.DoubleSide });
  let object: import("three").Object3D;
  let triangles = 0;
  const tidy = (root: import("three").Object3D, useMaterial: boolean): void => {
    root.traverse((child) => {
      const mesh = child as import("three").Mesh;
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry;
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      if (useMaterial) mesh.material = material;
      triangles += (geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0) / 3;
    });
  };
  // Settle one frame so "Loading…" paints before a big parse blocks the thread.
  await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  if (kind === "stl") {
    const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
    const geometry = new STLLoader().parse(buffer);
    geometry.computeVertexNormals(); // many exporters write zero normals; flat shading from the triangles is always right
    const mesh = new THREE.Mesh(geometry, material);
    const group = new THREE.Group();
    group.add(mesh);
    group.rotation.x = -Math.PI / 2; // STL is Z-up
    object = group;
    tidy(object, false);
  } else if (kind === "obj") {
    const { OBJLoader } = await import("three/examples/jsm/loaders/OBJLoader.js");
    object = new OBJLoader().parse(new TextDecoder().decode(bytes));
    tidy(object, true);
  } else if (kind === "glb") {
    const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
    const gltf = await new Promise<{ scene: import("three").Object3D }>((resolve, reject) => new GLTFLoader().parse(buffer, "", resolve, reject));
    object = gltf.scene;
    tidy(object, false);
  } else {
    const { ThreeMFLoader } = await import("three/examples/jsm/loaders/3MFLoader.js");
    const group = new ThreeMFLoader().parse(buffer);
    group.rotation.x = -Math.PI / 2; // 3MF is Z-up
    object = new THREE.Group().add(group);
    tidy(object, false);
  }
  if (!triangles) throw new Error("no 3D shapes in this file");

  // Centre the model and frame it.
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  object.position.sub(centre);
  const radius = Math.max(size.length() / 2, 1e-6); // bounding-sphere radius

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x15181d);
  scene.add(object);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f47, 1.6));
  const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 100);
  camera.position.set(1, 0.7, 1.2).normalize().multiplyScalar((radius / Math.sin((20 * Math.PI) / 180)) * 1.15);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  camera.add(key);
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.dataset.testid = "model-canvas";
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
  const stage = document.createElement("div");
  stage.className = "model-stage";
  stage.append(canvas);
  const info = document.createElement("p");
  info.className = "preview-note";
  info.dataset.testid = "model-info";
  info.textContent = `${Math.round(triangles).toLocaleString()} triangles · ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} · drag to orbit, scroll or pinch to zoom`;
  host.replaceChildren(stage, info);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  camera.lookAt(0, 0, 0);
  controls.update();
  let queued = false;
  const draw = (): void => {
    queued = false;
    renderer.render(scene, camera);
  };
  const schedule = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  };
  controls.addEventListener("change", schedule);
  const fit = (): void => {
    const width = Math.max(120, stage.clientWidth);
    const height = Math.max(120, stage.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    schedule();
  };
  const observer = new ResizeObserver(fit);
  observer.observe(stage);
  fit();
  host.dataset.state = "ready";
  host.dataset.triangles = String(Math.round(triangles));

  return () => {
    observer.disconnect();
    controls.dispose();
    object.traverse((child) => {
      const mesh = child as import("three").Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.dispose();
      }
    });
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    host.replaceChildren();
  };
}
