import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { button, el, icon, toast } from './ui.mjs';

let draco;

async function loadModel(asset) {
  switch (asset.ext) {
    case 'blend':
    case 'glb':
    case 'gltf': {
      const [{ GLTFLoader }, { DRACOLoader }, { MeshoptDecoder }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/DRACOLoader.js'),
        import('three/addons/libs/meshopt_decoder.module.js')
      ]);
      draco ||= new DRACOLoader().setDecoderPath('/vendor/three/examples/jsm/libs/draco/gltf/').setWorkerLimit(2);
      const url = asset.ext === 'blend' ? await window.desktop.previewBlend(asset.url) : asset.url;
      return (await new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder).loadAsync(url)).scene;
    }
    case 'obj': {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const loader = new OBJLoader();
      if (asset.mtl) {
        const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
        const materials = await new MTLLoader().loadAsync(asset.mtl);
        materials.preload();
        loader.setMaterials(materials);
      }
      return loader.loadAsync(asset.url);
    }
    case 'stl':
    case 'ply': {
      const Loader = asset.ext === 'stl'
        ? (await import('three/addons/loaders/STLLoader.js')).STLLoader
        : (await import('three/addons/loaders/PLYLoader.js')).PLYLoader;
      const geometry = await new Loader().loadAsync(asset.url);
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      const material = new T.MeshStandardMaterial({ color: geometry.getAttribute('color') ? 0xffffff : 0xc2ccd2,
        vertexColors: Boolean(geometry.getAttribute('color')), roughness: .67, side: T.DoubleSide });
      const mesh = new T.Mesh(geometry, material);
      if (asset.ext === 'stl') mesh.rotation.x = -Math.PI / 2;
      return mesh;
    }
    default: throw new Error('此模型格式无法预览');
  }
}

function disposeTree(root) {
  const resources = new Set();
  const images = new Set();
  root.traverse(item => {
    if (item.geometry) resources.add(item.geometry);
    if (item.skeleton) resources.add(item.skeleton);
    if (!item.material) return;
    for (const material of [item.material].flat()) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  for (const resource of resources) {
    if (resource.isTexture && typeof resource.image?.close === 'function') images.add(resource.image);
    resource.dispose();
  }
  for (const image of images) image.close();
}

const idleTime = 3000;

function liveModel(host, asset, assetModel, pose, onIdle) {
  let renderer;
  let rig;
  let observer;
  let frame;
  let timer;
  let actions;
  let axes;
  const scene = new T.Scene();
  scene.add(assetModel);

  function dispose() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    observer?.disconnect();
    rig?.dispose();
    disposeTree(scene);
    actions?.remove();
    axes?.remove();
    if (renderer) {
      renderer.domElement.remove();
      renderer.dispose();
      renderer.forceContextLoss();
    }
  }

  try {
      const bounds = new T.Box3().setFromObject(assetModel);
      if (bounds.isEmpty()) throw new Error('模型没有可显示的几何体');
      const dimensions = bounds.getSize(new T.Vector3());
      const center = bounds.getCenter(new T.Vector3());
      const scale = 3.95 / Math.max(dimensions.x, dimensions.y, dimensions.z, .000001);
      const model = new T.Group();
      model.add(assetModel);
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -bounds.min.y * scale + .012, -center.z * scale);
      scene.add(model);
      scene.background = new T.Color(0x343b44);
      scene.fog = new T.FogExp2(0x343b44, .078);
      scene.add(new T.HemisphereLight(0xe5f1ff, 0x626065, 2.35));
      const sun = new T.DirectionalLight(0xfff3da, 2.45);
      sun.position.set(-3, 9, 6);
      scene.add(sun);
      const fill = new T.DirectionalLight(0xb8d8ff, 1.35);
      fill.position.set(2, 4, -7);
      scene.add(fill);
      const grid = new T.GridHelper(36, 36, 0x697b87, 0x48535f);
      scene.add(grid);
      const target = new T.Vector3(0, dimensions.y * scale * .5, 0);
      const half = dimensions.clone().multiplyScalar(scale / 2);
      const camera = new T.PerspectiveCamera(37, 1, .015, 130);
      renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'default' });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.03;
      renderer.domElement.setAttribute('aria-label', `交互式模型 ${asset.name}`);
      renderer.domElement.setAttribute('tabindex', '0');
      renderer.domElement.addEventListener('wheel', event => {
        if (event.ctrlKey) return;
        event.stopPropagation();
      }, { passive: true });
      host.append(renderer.domElement);
      rig = new OrbitControls(camera, renderer.domElement);
      rig.minDistance = .2;
      rig.maxDistance = 32;
      rig.maxPolarAngle = Math.PI * .495;
      const onDemand = () => {
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0;
          renderer.render(scene, camera);
        });
      };
      const moved = () => {
        onDemand();
        clearTimeout(timer);
        timer = setTimeout(() => {
          renderer.render(scene, camera);
          const canvas = renderer.domElement;
          const length = Math.max(canvas.width, canvas.height);
          const scale = length > 720 ? 720 / length : 1;
          const image = document.createElement('canvas');
          image.width = Math.max(1, Math.round(canvas.width * scale));
          image.height = Math.max(1, Math.round(canvas.height * scale));
          image.getContext('2d').drawImage(canvas, 0, 0, image.width, image.height);
          onIdle(image.toDataURL('image/webp', .82), { eye: camera.position.clone(), target: rig.target.clone() });
        }, idleTime);
      };
      function setView(which) {
        rig.target.copy(target);
        const shape = (which === 'front' ? new T.Vector3(0, .12, 1) : new T.Vector3(1.05, .57, 1.24)).normalize();
        const right = new T.Vector3(0, 1, 0).cross(shape).normalize();
        const up = shape.clone().cross(right);
        const vertical = Math.tan(camera.fov * Math.PI / 360) * .89;
        const horizontal = vertical * camera.aspect;
        let distance = 2.2;
        for (const x of [-half.x, half.x]) for (const y of [-half.y, half.y]) for (const z of [-half.z, half.z]) {
          const point = new T.Vector3(x, y, z);
          const width = Math.abs(point.dot(right)) / horizontal;
          const height = Math.abs(point.dot(up)) / vertical;
          distance = Math.max(distance, point.dot(shape) + Math.max(width, height));
        }
        rig.maxDistance = Math.max(32, distance * 4);
        camera.position.copy(target).addScaledVector(shape, distance);
        rig.update();
        moved();
      }
      actions = el('div', { class: 'model-tools' },
        button('正视模型', 'square', () => setView('front'), 'icon-button model-button', true),
        button('重置视角', 'rotate', () => setView('iso'), 'icon-button model-button', true));
      axes = el('div', { class: 'model-axes', 'aria-hidden': 'true' }, el('b', {}, 'Y'), el('b', {}, 'X'), el('b', {}, 'Z'));
      host.append(actions, axes);
      let sized = false;
      observer = new ResizeObserver(() => {
        if (!host.clientWidth || !host.clientHeight) return;
        camera.aspect = host.clientWidth / host.clientHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(host.clientWidth, host.clientHeight, false);
        if (!sized) {
          if (pose) { camera.position.copy(pose.eye); rig.target.copy(pose.target); rig.update(); moved(); }
          else setView('iso');
        }
        sized = true;
        onDemand();
      });
      rig.addEventListener('change', moved);
      observer.observe(host);
      return { dispose, canvas: renderer.domElement };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function mountModel(host, asset) {
  const waitLabel = asset.ext === 'blend' ? '正在准备 BLEND 预览…' : '正在加载模型…';
  const status = el('div', { class: 'media-message' }, icon('model', 23), el('span', {}, waitLabel));
  host.append(status);
  let stopped = false;
  let loading = false;
  let live;
  let pose;
  let poster;

  function showPoster(src, lastPose) {
    const wasFocused = live.canvas === document.activeElement;
    pose = lastPose;
    live.dispose();
    live = undefined;
    poster = el('button', { type: 'button', class: 'model-poster', 'aria-label': `恢复 3D 预览 ${asset.name}`, onclick: activate },
      el('img', { src, alt: '', draggable: 'false' }), el('span', {}, icon('model', 15), '点击恢复 3D'));
    host.append(poster);
    if (wasFocused) poster.focus({ preventScroll: true });
  }

  async function activate() {
    if (loading || stopped || live) return;
    loading = true;
    if (poster) poster.setAttribute('aria-busy', 'true');
    try {
      const model = await loadModel(asset);
      if (stopped) { disposeTree(model); return; }
      live = liveModel(host, asset, model, pose, showPoster);
      if (poster === document.activeElement) live.canvas.focus({ preventScroll: true });
      poster?.remove();
      poster = undefined;
      status.remove();
    } catch (error) {
      if (stopped) return;
      poster?.removeAttribute('aria-busy');
      if (poster) { toast(error.message, true); return; }
      status.replaceChildren(icon('model', 23), el('span', {}, '无法显示模型'), el('small', {}, error.message),
        button('重试', 'rotate', activate));
    } finally {
      loading = false;
    }
  }

  const visibility = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    visibility.disconnect();
    activate();
  }, { rootMargin: '80px' });
  visibility.observe(host);
  return () => {
    stopped = true;
    visibility.disconnect();
    live?.dispose();
    poster?.remove();
    status.remove();
  };
}
