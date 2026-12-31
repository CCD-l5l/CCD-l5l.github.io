/* =========================================================
   地图编辑器 · editor.js
   · 3D 场景：网格地面 + 黑色方块（默认中间 1 个）
   · 点击选中方块 → 拖箭头移动 / 拖黄环旋转 / 拖橙块缩放 / 拖方块自由移动
   · 顶部：＋方块、出生点、撤销、重做、吸附、视角、新建、打开JS、导出 JS
   · 导出前检查出生点：未放置 → 提示「还没有放置出生点，无法导出」
   · 导出格式：.js（window.Rally.customMaps.push({...})），游戏内「导入地图」载入
   ========================================================= */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('gl');

  /* ==================== 渲染器 / 场景 ==================== */
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    document.body.innerHTML = '<div style="padding:30px;font-size:16px;color:#ff8a9a">WebGL 初始化失败：' + (err && err.message ? err.message : err) + '</div>';
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x0a0e1a, 1);

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0e1a);
  scene.fog = new THREE.Fog(0x0a0e1a, 150, 520);

  var camera = new THREE.PerspectiveCamera(52, 1, 0.2, 2500);

  /* ==================== 灯光 ==================== */
  scene.add(new THREE.AmbientLight(0xa9bcdc, 0.72));
  scene.add(new THREE.HemisphereLight(0x9cc0ff, 0x1c1a2a, 0.75));

  var sun = new THREE.DirectionalLight(0xffffff, 0.95);
  sun.position.set(60, 120, 45);
  scene.add(sun);

  var fill = new THREE.DirectionalLight(0xffa070, 0.4);
  fill.position.set(-70, 40, -60);
  scene.add(fill);

  /* ==================== 地面 / 网格 ==================== */
  var groundGeo = new THREE.PlaneGeometry(600, 600, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  var ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0x0c1322, roughness: 0.96, metalness: 0 }));
  ground.position.y = -0.02;
  scene.add(ground);

  var grid = new THREE.GridHelper(300, 150, 0x3f78c8, 0x1b2b47);
  grid.position.y = 0.005;
  if (grid.material) { grid.material.transparent = true; grid.material.opacity = 0.8; grid.material.depthWrite = false; }
  scene.add(grid);

  /* ==================== 状态 ==================== */
  var DRAFT_KEY = 'dsr_editor_draft_v1';
  var state = { blocks: [], spawn: null, nextId: 1 };
  var sel = null;              // { type:'block', id } | { type:'spawn' }
  var snapOn = true;
  var undoStack = [], redoStack = [];

  function defaultBlocks() {
    return [{ id: 1, x: 0, y: 0.5, z: 0, w: 14, h: 1, d: 14, rx: 0, ry: 0, rz: 0, color: '#0b0d12' }];
  }
  function setDefaultState() {
    state.blocks = defaultBlocks();
    state.spawn = null;
    state.nextId = 2;
    sel = null;
  }

  function getBlock(id) {
    for (var i = 0; i < state.blocks.length; i++) if (state.blocks[i].id === id) return state.blocks[i];
    return null;
  }
  function selBlock() {
    return (sel && sel.type === 'block') ? getBlock(sel.id) : null;
  }

  /* ==================== 方块对象 ==================== */
  var blockGroup = new THREE.Group();
  scene.add(blockGroup);
  var blockObjects = {};
  var unitBox = new THREE.BoxGeometry(1, 1, 1);
  var unitEdges = new THREE.EdgesGeometry(unitBox);

  var PALETTE_COLORS = ['#0b0d12', '#1b2233', '#39465e', '#e5383b', '#ffb703', '#22c55e', '#2fb8ff', '#a855f7', '#f4f4f4'];

  function edgeColorFor(hex) {
    var c = new THREE.Color(hex);
    if (c.r + c.g + c.b < 0.22) return new THREE.Color(0x4a74b0);
    return c.clone().lerp(new THREE.Color(0xffffff), 0.5);
  }

  function makeBlockMesh(b) {
    var mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(b.color),
      roughness: 0.5,
      metalness: 0.28
    });
    var m = new THREE.Mesh(unitBox, mat);
    m.userData.blockId = b.id;
    var edges = new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color: edgeColorFor(b.color) }));
    edges.userData.isEdge = true;
    m.add(edges);
    return m;
  }

  function syncBlockMesh(b) {
    var m = blockObjects[b.id];
    if (!m) return;
    m.position.set(b.x, b.y, b.z);
    m.scale.set(b.w, b.h, b.d);
    m.rotation.order = 'YXZ';
    m.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0);
    m.material.color.set(b.color);
    m.children[0].material.color.copy(edgeColorFor(b.color));
  }

  function rebuildBlocks() {
    // 清空旧对象
    for (var id in blockObjects) {
      var m = blockObjects[id];
      blockGroup.remove(m);
      if (m.material) m.material.dispose();
      if (m.children[0] && m.children[0].material) m.children[0].material.dispose();
    }
    blockObjects = {};
    for (var i = 0; i < state.blocks.length; i++) {
      var b = state.blocks[i];
      var mesh = makeBlockMesh(b);
      blockObjects[b.id] = mesh;
      blockGroup.add(mesh);
      syncBlockMesh(b);
    }
    // 选中项失效检查
    if (sel && sel.type === 'block' && !getBlock(sel.id)) sel = null;
    if (sel && sel.type === 'spawn' && !state.spawn) sel = null;
    refreshSelection();
  }

  /* ==================== 出生点模型 ==================== */
  var spawnGroup = new THREE.Group();
  var spawnHit;
  (function buildSpawnModel() {
    var cyan = new THREE.MeshBasicMaterial({ color: 0x3ee8ff, transparent: true, opacity: 0.95 });
    var ring = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.15, 8, 36), cyan);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.08;
    spawnGroup.add(ring);

    var ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.09, 6, 24), cyan);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = 0.08;
    spawnGroup.add(ring2);

    var shaft = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 1.6), cyan);
    shaft.position.set(0, 0.1, 0.5);
    spawnGroup.add(shaft);

    var head = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.3, 4), cyan);
    head.rotation.x = Math.PI / 2;
    head.position.set(0, 0.1, 1.75);
    spawnGroup.add(head);

    // 柱状范围（用于拖拽）
    var hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.001, depthWrite: false });
    spawnHit = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 2.2, 16, 1, true), hitMat);
    spawnHit.position.y = 1.0;
    spawnHit.userData.isSpawn = true;
    spawnGroup.add(spawnHit);

    spawnGroup.visible = false;
    scene.add(spawnGroup);
  })();

  function syncSpawnGroup() {
    if (!state.spawn) { spawnGroup.visible = false; return; }
    spawnGroup.visible = true;
    spawnGroup.position.set(state.spawn.x, state.spawn.y, state.spawn.z);
    spawnGroup.rotation.y = state.spawn.yaw || 0;
  }

  /* ==================== 选中高亮 + 操作手柄 ==================== */
  var selOutline = new THREE.LineSegments(
    unitEdges,
    new THREE.LineBasicMaterial({ color: 0x3ee8ff, transparent: true, opacity: 0.95 })
  );
  selOutline.visible = false;
  scene.add(selOutline);

  var gizmo = new THREE.Group();
  gizmo.visible = false;
  scene.add(gizmo);

  function disposeGroup(g) {
    while (g.children.length) {
      var c = g.children.pop();
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
  }

  function addAxisHandle(ax, dir, colorHex, len) {
    var mat = new THREE.MeshBasicMaterial({ color: colorHex, depthTest: false, transparent: true, opacity: 0.95 });
    var shaftLen = Math.max(0.8, len - 1.2);
    var shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, shaftLen, 8), mat);
    var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    shaft.quaternion.copy(q);
    shaft.position.copy(dir).multiplyScalar(0.6 + shaftLen / 2);
    shaft.renderOrder = 10;
    shaft.userData.gizmo = ax;
    shaft.userData.axisDir = dir.clone();
    gizmo.add(shaft);

    var cone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.2, 12), mat);
    cone.quaternion.copy(q);
    cone.position.copy(dir).multiplyScalar(len);
    cone.renderOrder = 10;
    cone.userData.gizmo = ax;
    gizmo.add(cone);
  }

  var AXES = {
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 1, 0),
    z: new THREE.Vector3(0, 0, 1)
  };

  // 旋转环：kind = rotx / roty / rotz，环的平面垂直于对应轴
  function addRotRing(kind, axis, colorHex, radius) {
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(radius, 0.22, 8, 60),
      new THREE.MeshBasicMaterial({ color: colorHex, depthTest: false, transparent: true, opacity: 0.95 })
    );
    var q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
    ring.quaternion.copy(q);
    ring.renderOrder = 11;
    ring.userData.gizmo = kind;
    ring.userData.rotAxis = axis.clone();
    gizmo.add(ring);
  }

  // 缩放角块位置：方块本地 (+w/2, +h/2, +d/2) 角点，按方块三轴旋转后的世界坐标
  function scaleHandlePos(b) {
    var e = new THREE.Euler(b.rx || 0, b.ry || 0, b.rz || 0, 'YXZ');
    var v = new THREE.Vector3(b.w / 2, b.h / 2, b.d / 2).applyEuler(e);
    return new THREE.Vector3(b.x + v.x, b.y + v.y, b.z + v.z);
  }

  function buildGizmo(b) {
    disposeGroup(gizmo);
    gizmo.userData.scaleHandle = null;
    if (!b) { gizmo.visible = false; return; }
    gizmo.visible = true;
    gizmo.position.set(b.x, b.y, b.z);

    var maxDim = Math.max(b.w, b.d, b.h);
    var L = Math.max(4.6, Math.min(14, maxDim * 0.45 + 2.2));
    addAxisHandle('x', AXES.x, 0xff4d5e, L);
    addAxisHandle('y', AXES.y, 0x4dff88, Math.max(3.6, L * 0.7));
    addAxisHandle('z', AXES.z, 0x4d8dff, L);

    // 三个旋转环：红=X 轴（俯仰，上下翻），黄=Y 轴（水平转向），蓝=Z 轴（翻滚）
    var ringR = Math.max(3.8, Math.min(13, Math.max(b.w, b.h, b.d) / 2 + 1.7));
    addRotRing('rotx', AXES.x, 0xff6b7d, ringR);
    addRotRing('roty', AXES.y, 0xffd23f, ringR);
    addRotRing('rotz', AXES.z, 0x6fa8ff, ringR * 0.9);

    // 缩放手柄（方块本地 +X/+Y/+Z 角）
    var hp = scaleHandlePos(b).sub(gizmo.position);
    var handle = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 1.15, 1.15),
      new THREE.MeshBasicMaterial({ color: 0xff9f1c, depthTest: false, transparent: true, opacity: 0.95 })
    );
    handle.position.copy(hp);
    handle.renderOrder = 11;
    handle.userData.gizmo = 'scale';
    gizmo.add(handle);
    gizmo.userData.scaleHandle = handle;

    gizmo.updateMatrixWorld(true);
  }

  function syncScaleHandle(b) {
    var h = gizmo.userData.scaleHandle;
    if (!h || !b) return;
    h.position.copy(scaleHandlePos(b).sub(gizmo.position));
  }

  function syncGizmoAndOutline() {
    if (previewMap) { selOutline.visible = false; gizmo.visible = false; return; }
    var b = selBlock();
    if (!b) {
      selOutline.visible = false;
      gizmo.visible = false;
      if (sel && sel.type === 'spawn') {
        // 出生点选中时：高亮圈放大一点
        selOutline.visible = false;
      }
      return;
    }
    selOutline.visible = true;
    selOutline.position.set(b.x, b.y, b.z);
    selOutline.rotation.order = 'YXZ';
    selOutline.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0);
    selOutline.scale.set(b.w + 0.06, b.h + 0.06, b.d + 0.06);
    buildGizmo(b);
  }

  /* ==================== 轨道相机 ==================== */
  var orbit = { target: new THREE.Vector3(0, 0.5, 0), radius: 38, theta: 0.72, phi: 0.96 };

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function updateCamera() {
    orbit.radius = clamp(orbit.radius, 5, 280);
    orbit.phi = clamp(orbit.phi, 0.1, 1.5);
    orbit.target.x = clamp(orbit.target.x, -140, 140);
    orbit.target.z = clamp(orbit.target.z, -140, 140);
    orbit.target.y = clamp(orbit.target.y, -4, 60);
    var sp = Math.sin(orbit.phi), cp = Math.cos(orbit.phi);
    camera.position.set(
      orbit.target.x + orbit.radius * sp * Math.sin(orbit.theta),
      orbit.target.y + orbit.radius * cp,
      orbit.target.z + orbit.radius * sp * Math.cos(orbit.theta)
    );
    camera.lookAt(orbit.target);
    camera.updateMatrixWorld();
  }

  function resize() {
    var w = window.innerWidth || 360, h = window.innerHeight || 640;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 250); });
  resize();

  /* ==================== 撤销 / 重做 / 草稿 ==================== */
  function snapshot() { return JSON.stringify({ blocks: state.blocks, spawn: state.spawn, nextId: state.nextId }); }

  function restore(json) {
    var o = JSON.parse(json);
    state.blocks = o.blocks || [];
    state.spawn = o.spawn || null;
    state.nextId = o.nextId || 1;
    rebuildBlocks();
    syncSpawnGroup();
    updateHistoryBtns();
    rebuildInspector();
    autosaveNow();
  }

  function pushUndo(snap) {
    undoStack.push(snap == null ? snapshot() : snap);
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    updateHistoryBtns();
  }
  function undo() {
    if (!undoStack.length) { toast('没有可撤销的操作'); return; }
    redoStack.push(snapshot());
    restore(undoStack.pop());
  }
  function redo() {
    if (!redoStack.length) { toast('没有可重做的操作'); return; }
    undoStack.push(snapshot());
    restore(redoStack.pop());
  }
  function updateHistoryBtns() {
    $('btnUndo').style.opacity = undoStack.length ? 1 : 0.45;
    $('btnRedo').style.opacity = redoStack.length ? 1 : 0.45;
  }

  var saveTimer = 0;
  function autosaveNow() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        name: $('mapName').value,
        blocks: state.blocks,
        spawn: state.spawn,
        nextId: state.nextId
      }));
    } catch (e) {}
  }
  function autosaveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(autosaveNow, 350);
  }

  function loadDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      var o = JSON.parse(raw);
      if (!o || !Array.isArray(o.blocks) || !o.blocks.length) return false;
      state.blocks = o.blocks;
      state.spawn = o.spawn || null;
      state.nextId = o.nextId || (o.blocks.length + 1);
      if (o.name) $('mapName').value = o.name;
      // 补齐 id
      for (var i = 0; i < state.blocks.length; i++) {
        if (state.blocks[i].id == null) state.blocks[i].id = state.nextId++;
      }
      return true;
    } catch (e) { return false; }
  }

  /* ==================== 工具函数 ==================== */
  function snapV(v) { return snapOn ? Math.round(v * 2) / 2 : Math.round(v * 100) / 100; }
  function snapRot(r) {
    if (!snapOn) return r;
    var step = Math.PI / 12; // 15°
    return Math.round(r / step) * step;
  }
  function groundYAt(x, z, excludeId) {
    var best = 0;
    for (var i = 0; i < state.blocks.length; i++) {
      var b = state.blocks[i];
      if (excludeId != null && b.id === excludeId) continue;
      var c = Math.cos(b.ry || 0), s = Math.sin(b.ry || 0);
      var lx = (x - b.x) * c - (z - b.z) * s;
      var lz = (x - b.x) * s + (z - b.z) * c;
      if (Math.abs(lx) <= b.w / 2 && Math.abs(lz) <= b.d / 2) {
        var top = b.y + b.h / 2;
        if (top > best) best = top;
      }
    }
    return best;
  }
  function fmt(v) {
    var r = Math.round(v * 100) / 100;
    return (Math.abs(r - Math.round(r)) < 0.005) ? String(Math.round(r)) : r.toFixed(2).replace(/0$/, '');
  }

  /* ==================== 提示 ==================== */
  var toastTimer = 0;
  function toast(msg, isErr) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, 2400);
  }

  /* ==================== 属性面板 ==================== */
  var inspBody = $('inspBody');

  function paletteHTML(cur) {
    var h = '<div class="palette" id="palette">';
    for (var i = 0; i < PALETTE_COLORS.length; i++) {
      var c = PALETTE_COLORS[i];
      h += '<i data-color="' + c + '" class="' + (c === cur ? 'on' : '') + '" style="background:' + c + '"></i>';
    }
    return h + '</div>';
  }

  function stepper(op, sym, valId) {
    return '<div class="row"><span class="k">' + sym + '</span>' +
      '<button data-op="' + op + '" data-d="-1">−</button>' +
      '<b id="' + valId + '">0</b>' +
      '<button data-op="' + op + '" data-d="1">+</button></div>';
  }

  function rebuildInspector() {
    var b = selBlock();
    if (b) {
      var deg = Math.round(((b.ry || 0) * 180 / Math.PI % 360 + 360) % 360);
      var degX = Math.round(((b.rx || 0) * 180 / Math.PI % 360 + 360) % 360);
      var degZ = Math.round(((b.rz || 0) * 180 / Math.PI % 360 + 360) % 360);
      inspBody.innerHTML =
        '<div class="insp-title">方块 #' + b.id + '</div>' +
        stepper('x', 'X', 'v-x') +
        stepper('y', 'Y', 'v-y') +
        stepper('z', 'Z', 'v-z') +
        stepper('w', '宽', 'v-w') +
        stepper('h', '高', 'v-h') +
        stepper('d', '深', 'v-d') +
        '<div class="row"><span class="k">朝向 Y</span>' +
        '<button data-op="ry" data-d="-1">−</button><b id="v-ry">0°</b><button data-op="ry" data-d="1">+</button></div>' +
        '<input id="i-ry" type="range" min="0" max="360" step="1" value="' + deg + '">' +
        '<div class="row"><span class="k">俯仰 X</span>' +
        '<button data-op="rx" data-d="-1">−</button><b id="v-rx">0°</b><button data-op="rx" data-d="1">+</button></div>' +
        '<input id="i-rx" type="range" min="0" max="360" step="1" value="' + degX + '">' +
        '<div class="row"><span class="k">翻滚 Z</span>' +
        '<button data-op="rz" data-d="-1">−</button><b id="v-rz">0°</b><button data-op="rz" data-d="1">+</button></div>' +
        '<input id="i-rz" type="range" min="0" max="360" step="1" value="' + degZ + '">' +
        paletteHTML(b.color) +
        '<div class="acts">' +
        '<button id="ib-dup" class="good">复制</button>' +
        '<button id="ib-drop">落地</button>' +
        '<button id="ib-del" class="danger">删除</button>' +
        '</div>' +
        '<p class="insp-tip">拖红/绿/蓝箭头沿轴移动；拖红环=上下俯仰(X)，黄环=水平转向(Y)，蓝环=左右翻滚(Z)；拖橙色角块缩放。</p>';
    } else if (sel && sel.type === 'spawn' && state.spawn) {
      var sdeg = Math.round(((state.spawn.yaw || 0) * 180 / Math.PI % 360 + 360) % 360);
      inspBody.innerHTML =
        '<div class="insp-title">⚑ 出生点（车从这里出发）</div>' +
        stepper('sx', 'X', 'v-sx') +
        stepper('sz', 'Z', 'v-sz') +
        stepper('syaw', '朝向', 'v-syaw') +
        '<input id="i-syaw" type="range" min="0" max="360" step="1" value="' + sdeg + '">' +
        '<div class="acts"><button id="ib-delspawn" class="danger">删除出生点</button></div>' +
        '<p class="insp-tip">拖动地面上的青色箭头环也可以移动出生点；箭头方向就是车头朝向。</p>';
    } else {
      inspBody.innerHTML =
        '<div class="insp-title">未选中</div>' +
        '<div class="insp-empty">点一下场景里的方块即可选中并编辑。<br>顶部「＋ 方块」添加新方块，<br>「⚑ 出生点」放置赛车出生点。</div>';
    }
    updateInspectorValues();
  }

  function updateInspectorValues() {
    var b = selBlock();
    if (b) {
      var set = function (id, txt) { var el = $(id); if (el) el.textContent = txt; };
      set('v-x', fmt(b.x)); set('v-y', fmt(b.y)); set('v-z', fmt(b.z));
      set('v-w', fmt(b.w)); set('v-h', fmt(b.h)); set('v-d', fmt(b.d));
      var deg = Math.round((b.ry || 0) * 180 / Math.PI);
      deg = ((deg % 360) + 360) % 360;
      set('v-ry', deg + '°');
      var sl = $('i-ry'); if (sl && document.activeElement !== sl) sl.value = deg;
      var degX = Math.round((b.rx || 0) * 180 / Math.PI);
      degX = ((degX % 360) + 360) % 360;
      set('v-rx', degX + '°');
      var slx = $('i-rx'); if (slx && document.activeElement !== slx) slx.value = degX;
      var degZ = Math.round((b.rz || 0) * 180 / Math.PI);
      degZ = ((degZ % 360) + 360) % 360;
      set('v-rz', degZ + '°');
      var slz = $('i-rz'); if (slz && document.activeElement !== slz) slz.value = degZ;
      var sw = inspBody.querySelectorAll('#palette i');
      for (var i = 0; i < sw.length; i++) {
        sw[i].classList.toggle('on', sw[i].getAttribute('data-color') === b.color);
      }
    } else if (sel && sel.type === 'spawn' && state.spawn) {
      var sp = state.spawn;
      var set2 = function (id, txt) { var el = $(id); if (el) el.textContent = txt; };
      set2('v-sx', fmt(sp.x)); set2('v-sz', fmt(sp.z));
      var sdeg = Math.round((sp.yaw || 0) * 180 / Math.PI);
      sdeg = ((sdeg % 360) + 360) % 360;
      set2('v-syaw', sdeg + '°');
      var sl2 = $('i-syaw'); if (sl2 && document.activeElement !== sl2) sl2.value = sdeg;
    }
  }

  function afterBlockChange(needGizmo) {
    var b = selBlock();
    if (!b) return;
    syncBlockMesh(b);
    selOutline.position.set(b.x, b.y, b.z);
    selOutline.rotation.order = 'YXZ';
    selOutline.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0);
    selOutline.scale.set(b.w + 0.06, b.h + 0.06, b.d + 0.06);
    if (needGizmo) buildGizmo(b); else { gizmo.position.set(b.x, b.y, b.z); syncScaleHandle(b); }
    updateInspectorValues();
    autosaveSoon();
  }

  // 面板按钮（事件委托）
  inspBody.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    var op = t.getAttribute('data-op');
    if (op) {
      var d = parseFloat(t.getAttribute('data-d')) || 0;
      doEdit(op, d);
      return;
    }
    var col = t.getAttribute('data-color');
    if (col) {
      var b = selBlock();
      if (b) {
        pushUndo();
        b.color = col;
        syncBlockMesh(b);
        updateInspectorValues();
        autosaveSoon();
      }
      return;
    }
    if (t.id === 'ib-dup') duplicateSelected();
    else if (t.id === 'ib-del') deleteSelected();
    else if (t.id === 'ib-drop') dropSelected();
    else if (t.id === 'ib-delspawn') deleteSpawn();
  });

  inspBody.addEventListener('pointerdown', function (e) {
    if (e.target && (e.target.id === 'i-ry' || e.target.id === 'i-rx' || e.target.id === 'i-rz' || e.target.id === 'i-syaw')) {
      pendingSliderSnap = snapshot();
    }
  });
  inspBody.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'i-ry' || t.id === 'i-rx' || t.id === 'i-rz') {
      var b = selBlock();
      if (!b) return;
      if (pendingSliderSnap) { pushUndo(pendingSliderSnap); pendingSliderSnap = null; }
      var key = t.id === 'i-ry' ? 'ry' : (t.id === 'i-rx' ? 'rx' : 'rz');
      b[key] = parseFloat(t.value) * Math.PI / 180;
      afterBlockChange(false);
    } else if (t.id === 'i-syaw') {
      if (!state.spawn) return;
      if (pendingSliderSnap) { pushUndo(pendingSliderSnap); pendingSliderSnap = null; }
      state.spawn.yaw = parseFloat(t.value) * Math.PI / 180;
      syncSpawnGroup();
      updateInspectorValues();
      autosaveSoon();
    }
  });
  var pendingSliderSnap = null;

  function doEdit(op, d) {
    if (op === 'sx' || op === 'sz' || op === 'syaw') {
      if (!state.spawn) return;
      pushUndo();
      var sp = state.spawn;
      if (op === 'sx') sp.x = snapV(sp.x + d);
      else if (op === 'sz') sp.z = snapV(sp.z + d);
      else sp.yaw += d * Math.PI / 180;
      sp.y = groundYAt(sp.x, sp.z);
      syncSpawnGroup();
      updateInspectorValues();
      autosaveSoon();
      return;
    }
    var b = selBlock();
    if (!b) return;
    pushUndo();
    if (op === 'x') b.x = snapV(b.x + d);
    else if (op === 'y') b.y = Math.max(b.h / 2, snapV(b.y + d));
    else if (op === 'z') b.z = snapV(b.z + d);
    else if (op === 'w') b.w = Math.max(0.5, snapV(b.w + d));
    else if (op === 'h') { b.h = Math.max(0.2, snapV(b.h + d)); b.y = Math.max(b.y, b.h / 2); }
    else if (op === 'd') b.d = Math.max(0.5, snapV(b.d + d));
    else if (op === 'ry' || op === 'rx' || op === 'rz') b[op] = snapRot((b[op] || 0) + d * 15 * Math.PI / 180);
    afterBlockChange(true);
  }

  /* ==================== 编辑操作 ==================== */
  function addBlock() {
    pushUndo();
    var x = snapV(orbit.target.x), z = snapV(orbit.target.z);
    var b = { id: state.nextId++, x: x, y: 0.5, z: z, w: 6, h: 1, d: 6, rx: 0, ry: 0, rz: 0, color: '#0b0d12' };
    state.blocks.push(b);
    var mesh = makeBlockMesh(b);
    blockObjects[b.id] = mesh;
    blockGroup.add(mesh);
    syncBlockMesh(b);
    sel = { type: 'block', id: b.id };
    refreshSelection();
    autosaveSoon();
    toast('已添加方块 #' + b.id + '（已选中，可拖动 / 缩放 / 旋转）');
  }

  function duplicateSelected() {
    var b = selBlock();
    if (!b) return;
    pushUndo();
    var nb = {
      id: state.nextId++, x: b.x + 1.5, y: b.y, z: b.z + 1.5,
      w: b.w, h: b.h, d: b.d, rx: b.rx || 0, ry: b.ry, rz: b.rz || 0, color: b.color
    };
    state.blocks.push(nb);
    var mesh = makeBlockMesh(nb);
    blockObjects[nb.id] = mesh;
    blockGroup.add(mesh);
    syncBlockMesh(nb);
    sel = { type: 'block', id: nb.id };
    refreshSelection();
    autosaveSoon();
    toast('已复制为方块 #' + nb.id);
  }

  function deleteSelected() {
    var b = selBlock();
    if (!b) return;
    pushUndo();
    blockGroup.remove(blockObjects[b.id]);
    blockObjects[b.id].material.dispose();
    delete blockObjects[b.id];
    state.blocks = state.blocks.filter(function (x) { return x.id !== b.id; });
    sel = null;
    refreshSelection();
    autosaveSoon();
    toast('已删除方块 #' + b.id);
  }

  function dropSelected() {
    var b = selBlock();
    if (!b) return;
    pushUndo();
    b.y = groundYAt(b.x, b.z, b.id) + b.h / 2;
    afterBlockChange(false);
    toast('已放到下方地面上');
  }

  function placeSpawn() {
    if (state.spawn) {
      sel = { type: 'spawn' };
      refreshSelection();
      toast('出生点已存在：拖动它或调朝向');
      return;
    }
    pushUndo();
    var x = snapV(orbit.target.x), z = snapV(orbit.target.z);
    state.spawn = { x: x, y: groundYAt(x, z), z: z, yaw: 0 };
    syncSpawnGroup();
    sel = { type: 'spawn' };
    refreshSelection();
    autosaveSoon();
    toast('出生点已放在视角中心：拖动青色箭头环调整位置与朝向');
  }

  function deleteSpawn() {
    if (!state.spawn) return;
    pushUndo();
    state.spawn = null;
    syncSpawnGroup();
    sel = null;
    refreshSelection();
    autosaveSoon();
    toast('已删除出生点（没有出生点时无法导出）');
  }

  function refreshSelection() {
    syncGizmoAndOutline();
    rebuildInspector();
  }

  function newMap() {
    pushUndo();
    setDefaultState();
    rebuildBlocks();
    syncSpawnGroup();
    sel = { type: 'block', id: state.blocks[0].id };
    refreshSelection();
    orbit.target.set(0, 0.5, 0);
    orbit.radius = 38; orbit.theta = 0.72; orbit.phi = 0.96;
    autosaveNow();
    toast('已新建地图（默认中间一个黑色方块）');
  }

  /* ==================== 视图切换 ==================== */
  var viewMode = 0;
  function cycleView() {
    viewMode = (viewMode + 1) % 3;
    if (viewMode === 0) { orbit.theta = 0.72; orbit.phi = 0.96; orbit.radius = 38; toast('视角：斜视'); }
    else if (viewMode === 1) { orbit.theta = 0; orbit.phi = 0.12; orbit.radius = 62; toast('视角：俯视'); }
    else { orbit.theta = 0.72; orbit.phi = 1.38; orbit.radius = 42; toast('视角：平视'); }
  }

  /* ==================== 导出 / 导入 ==================== */
  function round2(v) { return Math.round(v * 100) / 100; }
  function safeFileName(name) {
    return (name || '我的赛道').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30) || '我的赛道';
  }

  function exportJS() {
    if (!state.spawn) {
      toast('还没有放置出生点，无法导出', true);
      var sb = $('btnSpawn');
      sb.classList.remove('flash'); void sb.offsetWidth; sb.classList.add('flash');
      return;
    }
    if (!state.blocks.length) {
      toast('地图里没有任何方块，无法导出', true);
      return;
    }
    var name = ($('mapName').value || '').trim() || '我的赛道';
    var data = {
      name: name,
      version: 1,
      exportedAt: new Date().toISOString(),
      spawn: { x: round2(state.spawn.x), y: round2(state.spawn.y), z: round2(state.spawn.z), yaw: round2(state.spawn.yaw || 0) },
      blocks: []
    };
    for (var i = 0; i < state.blocks.length; i++) {
      var b = state.blocks[i];
      data.blocks.push({
        x: round2(b.x), y: round2(b.y), z: round2(b.z),
        w: round2(b.w), h: round2(b.h), d: round2(b.d),
        rx: round2(b.rx || 0), ry: round2(b.ry || 0), rz: round2(b.rz || 0), color: b.color || '#0b0d12'
      });
    }

    var text =
      '/* 地下山城 · 拉力赛 —— 自定义地图（由「地图编辑器」导出）\n' +
      '   在游戏主菜单点「导入地图」→「导入地图文件」，选中本文件即可游玩。 */\n' +
      'window.Rally = window.Rally || {};\n' +
      'window.Rally.customMaps = window.Rally.customMaps || [];\n' +
      'window.Rally.customMaps.push(' + JSON.stringify(data, null, 2) + ');\n';

    var blob = new Blob([text], { type: 'text/javascript;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var fname = safeFileName(name) + '.js';
    a.href = url;
    a.download = fname;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    autosaveNow();
    toast('已导出 ' + fname + '（' + data.blocks.length + ' 个方块）→ 去游戏「导入地图」载入');
  }

  /* ==================== 地图 JS 解析（单文件 / 多文件通用） ==================== */
  function normalizeMap(m) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.blocks) || !m.blocks.length) return null;
    var blocks = [];
    for (var i = 0; i < m.blocks.length; i++) {
      var b = m.blocks[i] || {};
      blocks.push({
        x: +b.x || 0, y: +b.y || 0.5, z: +b.z || 0,
        w: Math.max(0.5, +b.w || 6), h: Math.max(0.2, +b.h || 1), d: Math.max(0.5, +b.d || 6),
        rx: +b.rx || 0, ry: +b.ry || 0, rz: +b.rz || 0,
        color: typeof b.color === 'string' ? b.color : '#0b0d12'
      });
    }
    var sp = (m.spawn && isFinite(parseFloat(m.spawn.x)) && isFinite(parseFloat(m.spawn.z))) ? {
      x: +m.spawn.x || 0, y: +m.spawn.y || 0, z: +m.spawn.z || 0, yaw: +m.spawn.yaw || 0
    } : null;
    return { name: String(m.name || '未命名地图').slice(0, 40), spawn: sp, blocks: blocks };
  }

  // 从一段 JS 文本里解析出所有地图（支持 window.Rally.customMaps.push / Rally.customMaps.push / JSON / 对象 / 数组）
  function parseMapsFromText(text) {
    text = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var raw = [];
    try {
      var fakeWin = { Rally: { customMaps: [] } };
      new Function('window', 'Rally', text)(fakeWin, fakeWin.Rally);
      if (fakeWin.Rally && fakeWin.Rally.customMaps && fakeWin.Rally.customMaps.length) raw = raw.concat(fakeWin.Rally.customMaps);
    } catch (e) {}
    if (!raw.length) {
      try {
        var o = new Function('return (' + text + ');')();
        if (Array.isArray(o)) raw = raw.concat(o);
        else if (o && (o.blocks || o.spawn)) raw = [o];
      } catch (e2) {}
    }
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      var nm = normalizeMap(raw[i]);
      if (nm) out.push(nm);
    }
    return out;
  }

  // 把一张（已规范化的）地图载入编辑器进行编辑
  function loadMapIntoState(m, silent) {
    pushUndo();
    state.blocks = [];
    state.nextId = 1;
    for (var i = 0; i < m.blocks.length; i++) {
      var b = m.blocks[i];
      state.blocks.push({
        id: state.nextId++,
        x: b.x, y: b.y, z: b.z, w: b.w, h: b.h, d: b.d,
        rx: b.rx, ry: b.ry, rz: b.rz, color: b.color
      });
    }
    state.spawn = m.spawn ? { x: m.spawn.x, y: m.spawn.y, z: m.spawn.z, yaw: m.spawn.yaw } : null;
    if (m.name) $('mapName').value = m.name;
    sel = state.blocks.length ? { type: 'block', id: state.blocks[0].id } : null;
    undoStack.pop(); // 用刚载入的状态替换（避免撤销回到被替换前导致混乱）
    rebuildBlocks();
    syncSpawnGroup();
    refreshSelection();
    autosaveNow();
    if (!silent) toast('已载入编辑：' + m.name + '（' + state.blocks.length + ' 个方块）');
  }

  // 旧「打开JS」：只取文件里第一张图直接载入编辑
  function importText(text) {
    var maps = parseMapsFromText(text);
    if (!maps.length) { toast('不是有效的地图 JS 文件', true); return; }
    exitPreview();
    closeImportPanel();
    setTool('select');
    loadMapIntoState(maps[0]);
    frameMap(maps[0]);
  }

  /* ==================== 导入 JS：多文件解析 → 列表 → 预览模型 ==================== */
  var importItems = [];        // [{ file, name, map }]
  var previewMap = null;
  var previewGroup = new THREE.Group();
  previewGroup.visible = false;
  scene.add(previewGroup);

  function clearPreviewGroup() {
    for (var i = previewGroup.children.length - 1; i >= 0; i--) {
      var c = previewGroup.children[i];
      previewGroup.remove(c);
      if (c.geometry && c.userData.ownGeo) c.geometry.dispose();
      if (c.material) c.material.dispose();
      if (c.children) {
        for (var k = 0; k < c.children.length; k++) {
          var cc = c.children[k];
          if (cc.geometry && cc.userData && cc.userData.ownGeo) cc.geometry.dispose();
          if (cc.material && cc.material !== c.material) cc.material.dispose();
        }
      }
    }
  }

  function makePreviewMesh(b) {
    var col = b.color || '#0b0d12';
    var mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(col), roughness: 0.52, metalness: 0.25 });
    var m = new THREE.Mesh(unitBox, mat);
    m.position.set(b.x, b.y, b.z);
    m.scale.set(b.w, b.h, b.d);
    m.rotation.order = 'YXZ';
    m.rotation.set(b.rx || 0, b.ry || 0, b.rz || 0);
    var edges = new THREE.LineSegments(unitEdges, new THREE.LineBasicMaterial({ color: edgeColorFor(col) }));
    m.add(edges);
    return m;
  }

  // 自动把镜头对准整张地图
  function frameMap(m) {
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (var i = 0; i < m.blocks.length; i++) {
      var b = m.blocks[i];
      var r = Math.max(b.w, b.h, b.d) * 0.5;
      if (b.x - r < minX) minX = b.x - r; if (b.x + r > maxX) maxX = b.x + r;
      if (b.y - r < minY) minY = b.y - r; if (b.y + r > maxY) maxY = b.y + r;
      if (b.z - r < minZ) minZ = b.z - r; if (b.z + r > maxZ) maxZ = b.z + r;
    }
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
    var dx = maxX - minX, dy = maxY - minY, dz = maxZ - minZ;
    var rad = Math.max(dx, dz, dy * 2) * 0.5;
    orbit.target.set(cx, cy, cz);
    orbit.radius = clamp(rad * 1.75 + 8, 10, 260);
    orbit.theta = 0.72; orbit.phi = 1.0;
  }

  function renderImportList(errors) {
    var list = $('importList');
    list.innerHTML = '';
    if (!importItems.length) {
      list.innerHTML = '<div class="ip-empty">没有解析到可用的地图数据<br>请确认文件是地图编辑器导出的 .js（含 blocks 方块数据）</div>';
    }
    importItems.forEach(function (it, idx) {
      var row = document.createElement('div');
      row.className = 'ip-row' + (previewMap === it.map ? ' on' : '');

      var info = document.createElement('div');
      info.className = 'ip-info';
      var nm = document.createElement('b');
      nm.textContent = (idx + 1) + '. ' + it.name;
      var meta = document.createElement('i');
      meta.textContent = it.file + ' · ' + it.map.blocks.length + ' 个方块 · ' + (it.map.spawn ? '有出生点' : '无出生点');
      info.appendChild(nm);
      info.appendChild(meta);
      row.appendChild(info);

      var acts = document.createElement('div');
      acts.className = 'ip-acts';
      var pv = document.createElement('button');
      pv.textContent = previewMap === it.map ? '正在预览' : '预览';
      pv.addEventListener('click', function () { enterPreview(it); });
      var use = document.createElement('button');
      use.className = 'use';
      use.textContent = '载入编辑';
      use.addEventListener('click', function () {
        exitPreview();
        closeImportPanel();
        setTool('select');
        loadMapIntoState(it.map);
        frameMap(it.map);
      });
      acts.appendChild(pv);
      acts.appendChild(use);
      row.appendChild(acts);
      list.appendChild(row);
    });
    if (errors && errors.length) {
      var er = document.createElement('div');
      er.className = 'ip-err';
      er.textContent = '未能解析：' + errors.join('、');
      list.appendChild(er);
    }
  }

  function enterPreview(it) {
    clearPreviewGroup();
    var blocks = it.map.blocks;
    for (var i = 0; i < blocks.length; i++) previewGroup.add(makePreviewMesh(blocks[i]));
    // 出生点提示环
    if (it.map.spawn) {
      var ringGeo = new THREE.TorusGeometry(1.7, 0.15, 8, 36);
      var ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x3ee8ff, transparent: true, opacity: 0.95 }));
      ring.userData.ownGeo = true;
      ring.rotation.x = Math.PI / 2;
      ring.position.set(it.map.spawn.x, it.map.spawn.y + 0.08, it.map.spawn.z);
      previewGroup.add(ring);
    }
    previewGroup.visible = true;
    previewMap = it.map;
    blockGroup.visible = false;
    spawnGroup.visible = false;
    gizmo.visible = false;
    selOutline.visible = false;
    var insp = $('inspector'); if (insp) insp.style.display = 'none';
    frameMap(it.map);
    var bar = $('ipPreviewBar'); if (bar) bar.classList.remove('hidden');
    var pinfo = $('ipPreviewInfo');
    if (pinfo) pinfo.textContent = '预览：' + it.name + '（' + blocks.length + ' 方块' + (it.map.spawn ? '' : ' · 无出生点') + '）· 可拖动转视角/双指缩放';
    renderImportList(importErrors);
    toast('预览：' + it.name + '（' + blocks.length + ' 个方块）');
  }

  function exitPreview() {
    if (!previewMap) return;
    previewMap = null;
    previewGroup.visible = false;
    clearPreviewGroup();
    blockGroup.visible = true;
    syncSpawnGroup();
    var insp = $('inspector'); if (insp) insp.style.display = '';
    var bar = $('ipPreviewBar'); if (bar) bar.classList.add('hidden');
    refreshSelection();
    renderImportList(importErrors);
  }

  var importErrors = [];
  function openImportPanel() { $('importPanel').classList.remove('hidden'); }
  function closeImportPanel() { $('importPanel').classList.add('hidden'); }

  function handleImportFiles(files, texts) {
    importItems = [];
    importErrors = [];
    for (var i = 0; i < files.length; i++) {
      var text = texts[i];
      if (text == null) { importErrors.push(files[i].name + '（读取失败）'); continue; }
      var maps = parseMapsFromText(text);
      if (!maps.length) { importErrors.push(files[i].name); continue; }
      for (var k = 0; k < maps.length; k++) {
        importItems.push({ file: files[i].name, name: maps[k].name, map: maps[k] });
      }
    }
    if (!importItems.length) { toast('没有解析到有效的地图 JS（需要含 blocks 方块数据）', true); return; }
    $('ipTitle').textContent = '导入 JS · 解析到 ' + importItems.length + ' 张地图';
    if (previewMap) exitPreview();
    openImportPanel();
    renderImportList(importErrors);
    enterPreview(importItems[0]);
  }

  /* ==================== 工具模式：选择 / 手掌 ==================== */
  var tool = 'select';
  function setTool(t) {
    tool = (t === 'hand') ? 'hand' : 'select';
    $('btnSelect').classList.toggle('on', tool === 'select');
    $('btnHand').classList.toggle('on', tool === 'hand');
    canvas.classList.toggle('hand', tool === 'hand');
    var h = $('hint');
    if (h) {
      h.textContent = tool === 'hand'
        ? '手掌模式：单指拖动 = 平移画面 · 双指 = 缩放/旋转 · 点击任何物体都不会选中（切回「选择」才能编辑）'
        : '选择模式：单指拖空白 = 转视角 · 双指 = 缩放/平移 · 拖箭头 = 移动 · 红环 = 上下俯仰 · 黄环 = 水平转向 · 蓝环 = 翻滚 · 拖橙块 = 缩放';
    }
  }

  /* ==================== 指针交互 ==================== */
  var raycaster = new THREE.Raycaster();
  var ndc = new THREE.Vector2();
  var pointers = new Map();
  var drag = null;

  function setRay(e) {
    var r = canvas.getBoundingClientRect();
    ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
  }

  function worldToPx(v) {
    var p = v.clone().project(camera);
    var r = canvas.getBoundingClientRect();
    return { x: (p.x * 0.5 + 0.5) * r.width, y: (-p.y * 0.5 + 0.5) * r.height };
  }

  function pinching() { return pointers.size >= 2; }

  function startPinch() {
    var arr = [];
    pointers.forEach(function (p) { arr.push(p); });
    var d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
    drag = {
      mode: 'pinch',
      d0: Math.max(10, d),
      r0: orbit.radius,
      mx: (arr[0].x + arr[1].x) / 2,
      my: (arr[0].y + arr[1].y) / 2
    };
  }

  function panCamera(dxPx, dyPx) {
    var k = orbit.radius * 0.0016;
    var right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
    var back = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 2);
    orbit.target.addScaledVector(right, -dxPx * k);
    orbit.target.addScaledVector(back, dyPx * k);
    orbit.target.y = clamp(orbit.target.y, -4, 60);
  }

  function ensureUndo() {
    if (drag && !drag.pushed && drag.snap != null) {
      pushUndo(drag.snap);
      drag.pushed = true;
    }
  }

  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) { startPinch(); return; }
    if (pointers.size > 2) return;

    if (e.button === 2 || e.button === 1) { drag = { mode: 'orbit' }; return; }

    // 手掌模式：只允许拖动画面（平移视角），点任何方块/手柄/出生点都没反应
    if (tool === 'hand') { drag = { mode: 'pan' }; return; }
    // 预览导入的地图时：只能拖动转视角 / 缩放，不能编辑
    if (previewMap) { drag = { mode: 'orbit' }; return; }

    setRay(e);

    // 1) 手柄优先
    if (gizmo.visible) {
      var gh = raycaster.intersectObjects(gizmo.children, false);
      if (gh.length) {
        // 旋转环面积最大容易挡住其它手柄：若更远处有箭头/缩放手柄且距离接近，优先它们
        var pick = gh[0];
        if (String(pick.object.userData.gizmo).indexOf('rot') === 0) {
          for (var gi = 1; gi < gh.length; gi++) {
            var kk = gh[gi].object.userData.gizmo;
            if (kk && String(kk).indexOf('rot') !== 0 && gh[gi].distance <= pick.distance + 2.5) { pick = gh[gi]; break; }
          }
        }
        var gm = pick.object;
        var kind = gm.userData.gizmo;
        var b = selBlock();
        if (!b || !kind) return;
        if (kind === 'x' || kind === 'y' || kind === 'z') {
          var center = new THREE.Vector3(b.x, b.y, b.z);
          var axis = new THREE.Vector3(kind === 'x' ? 1 : 0, kind === 'y' ? 1 : 0, kind === 'z' ? 1 : 0);
          var p0 = worldToPx(center);
          var p1 = worldToPx(center.clone().add(axis));
          drag = {
            mode: 'gizmo', kind: 'move', axis: kind,
            ax: p1.x - p0.x, ay: p1.y - p0.y,
            start: { x: b.x, y: b.y, z: b.z },
            accX: 0, accY: 0,
            snap: snapshot(), pushed: false
          };
          return;
        }
        if (kind === 'rotx' || kind === 'roty' || kind === 'rotz') {
          var rAxis = gm.userData.rotAxis ? gm.userData.rotAxis.clone() : AXES[kind === 'roty' ? 'y' : (kind === 'rotx' ? 'x' : 'z')].clone();
          var cen = new THREE.Vector3(b.x, b.y, b.z);
          var rPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(rAxis, cen);
          var rHit = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(rPlane, rHit)) return;
          // 平面内正交基 u, v（u × v = axis），角度 atan2(·v, ·u) 绕 axis 右手方向增大
          var ru = Math.abs(rAxis.y) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
          var rv = new THREE.Vector3().crossVectors(rAxis, ru).normalize();
          var rel0 = rHit.clone().sub(cen);
          var a0 = Math.atan2(rel0.dot(rv), rel0.dot(ru));
          drag = {
            mode: 'gizmo', kind: kind,
            plane: rPlane, centerP: cen, u: ru, v: rv,
            last: a0, total: 0,
            start: { rx: b.rx || 0, ry: b.ry || 0, rz: b.rz || 0 },
            snap: snapshot(), pushed: false
          };
          return;
        }
        if (kind === 'scale') {
          drag = {
            mode: 'gizmo', kind: 'scale',
            plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -b.y),
            snap: snapshot(), pushed: false
          };
          return;
        }
      }
    }

    // 2) 出生点
    if (state.spawn && spawnHit) {
      var sh = raycaster.intersectObject(spawnHit, false);
      if (sh.length) {
        sel = { type: 'spawn' };
        refreshSelection();
        var pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -state.spawn.y);
        var hp = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(pl, hp)) hp.copy(spawnGroup.position);
        drag = {
          mode: 'spawn',
          plane: pl,
          offX: hp.x - state.spawn.x,
          offZ: hp.z - state.spawn.z,
          snap: snapshot(), pushed: false
        };
        return;
      }
    }

    // 3) 方块
    var objs = [];
    for (var id in blockObjects) objs.push(blockObjects[id]);
    var bhits = raycaster.intersectObjects(objs, false);
    if (bhits.length) {
      var hit = bhits[0];
      var bid = hit.object.userData.blockId;
      var bb = getBlock(bid);
      if (!bb) return;
      if (!sel || sel.type !== 'block' || sel.id !== bid) {
        sel = { type: 'block', id: bid };
        refreshSelection();
      }
      var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -bb.y);
      var pt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, pt)) pt.copy(hit.point);
      drag = {
        mode: 'block',
        plane: plane,
        offX: pt.x - bb.x,
        offZ: pt.z - bb.z,
        snap: snapshot(), pushed: false
      };
      return;
    }

    // 4) 空白：取消选中 + 旋转视角
    if (sel) { sel = null; refreshSelection(); }
    drag = { mode: 'orbit' };
  });

  canvas.addEventListener('pointermove', function (e) {
    var p = pointers.get(e.pointerId);
    if (!p) return;
    var dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;

    if (drag && drag.mode === 'pinch' && pointers.size >= 2) {
      var arr = []; pointers.forEach(function (q) { arr.push(q); });
      var d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      var mx = (arr[0].x + arr[1].x) / 2, my = (arr[0].y + arr[1].y) / 2;
      orbit.radius = clamp(drag.r0 * drag.d0 / Math.max(8, d), 5, 280);
      panCamera(mx - drag.mx, my - drag.my);
      drag.mx = mx; drag.my = my;
      return;
    }
    if (!drag) return;

    if (drag.mode === 'pan') {          // 手掌模式：单指拖动平移画面
      panCamera(dx, dy);
      return;
    }

    if (drag.mode === 'orbit') {
      orbit.theta -= dx * 0.008;
      orbit.phi = clamp(orbit.phi - dy * 0.006, 0.1, 1.5);
      return;
    }

    if (drag.mode === 'block') {
      var b = selBlock();
      if (!b) { drag = null; return; }
      setRay(e);
      var hp = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(drag.plane, hp)) return;
      var nx = snapV(hp.x - drag.offX), nz = snapV(hp.z - drag.offZ);
      if (Math.abs(nx - b.x) > 0.001 || Math.abs(nz - b.z) > 0.001) ensureUndo();
      b.x = nx; b.z = nz;
      afterBlockChange(false);
      return;
    }

    if (drag.mode === 'spawn') {
      if (!state.spawn) { drag = null; return; }
      setRay(e);
      var hp2 = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(drag.plane, hp2)) return;
      var sx = snapV(hp2.x - drag.offX), sz = snapV(hp2.z - drag.offZ);
      if (Math.abs(sx - state.spawn.x) > 0.001 || Math.abs(sz - state.spawn.z) > 0.001) ensureUndo();
      state.spawn.x = sx; state.spawn.z = sz;
      state.spawn.y = groundYAt(sx, sz);
      drag.plane.constant = -state.spawn.y;
      syncSpawnGroup();
      updateInspectorValues();
      autosaveSoon();
      return;
    }

    if (drag.mode === 'gizmo') {
      var b2 = selBlock();
      if (!b2) { drag = null; return; }

      if (drag.kind === 'move') {
        drag.accX += dx; drag.accY += dy;
        var len2 = drag.ax * drag.ax + drag.ay * drag.ay;
        if (len2 < 0.01) return;
        var delta = (drag.accX * drag.ax + drag.accY * drag.ay) / len2;
        if (Math.abs(delta) < 0.02) return;
        ensureUndo();
        var ax = drag.axis;
        if (ax === 'x') b2.x = snapV(drag.start.x + delta);
        else if (ax === 'y') b2.y = Math.max(b2.h / 2, snapV(drag.start.y + delta));
        else b2.z = snapV(drag.start.z + delta);
        afterBlockChange(false);
        return;
      }

      if (drag.kind === 'rotx' || drag.kind === 'roty' || drag.kind === 'rotz') {
        setRay(e);
        var rh = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(drag.plane, rh)) return;
        var rel = rh.sub(drag.centerP);
        var ang = Math.atan2(rel.dot(drag.v), rel.dot(drag.u));
        var dA = ang - drag.last;
        while (dA > Math.PI) dA -= Math.PI * 2;
        while (dA < -Math.PI) dA += Math.PI * 2;
        drag.last = ang;
        drag.total += dA;
        if (Math.abs(drag.total) < 0.012) return;
        ensureUndo();
        var rk = drag.kind === 'rotx' ? 'rx' : (drag.kind === 'roty' ? 'ry' : 'rz');
        b2[rk] = snapRot(drag.start[rk] + drag.total);
        afterBlockChange(false);
        return;
      }

      if (drag.kind === 'scale') {
        setRay(e);
        var hps = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(drag.plane, hps)) return;
        var ddx = hps.x - b2.x, ddz = hps.z - b2.z;
        // 用方块完整旋转的逆变换，把水平面上的点转回方块本地坐标
        var invE = new THREE.Euler(-(b2.rx || 0), -(b2.ry || 0), -(b2.rz || 0), 'YXZ');
        var lv = new THREE.Vector3(ddx, 0, ddz).applyEuler(invE);
        var nw = clamp(snapV(Math.abs(lv.x) * 2), 0.5, 400);
        var nd = clamp(snapV(Math.abs(lv.z) * 2), 0.5, 400);
        if (Math.abs(nw - b2.w) > 0.001 || Math.abs(nd - b2.d) > 0.001) ensureUndo();
        b2.w = nw; b2.d = nd;
        afterBlockChange(true);
        return;
      }
    }
  });

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (drag && drag.mode === 'pinch') {
      if (pointers.size < 2) drag = null;
      return;
    }
    if (pointers.size === 0) {
      if (drag && drag.pushed) autosaveSoon();
      drag = null;
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    orbit.radius = clamp(orbit.radius * Math.exp(e.deltaY * 0.0012), 5, 280);
  }, { passive: false });

  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
  document.addEventListener('dblclick', function (e) { e.preventDefault(); });

  /* ==================== 工具栏 ==================== */
  $('btnSelect').addEventListener('click', function () {
    setTool('select');
    toast('选择模式：可以点击选中 / 移动 / 旋转 / 缩放');
  });
  $('btnHand').addEventListener('click', function () {
    setTool('hand');
    toast('手掌模式：只能拖动画面，点击任何物体都不会选中');
  });
  $('btnAdd').addEventListener('click', addBlock);
  $('btnSpawn').addEventListener('click', placeSpawn);
  $('btnUndo').addEventListener('click', undo);
  $('btnRedo').addEventListener('click', redo);
  $('btnSnap').addEventListener('click', function () {
    snapOn = !snapOn;
    this.textContent = snapOn ? '吸附:开' : '吸附:关';
    this.classList.toggle('on', snapOn);
    toast(snapOn ? '吸附已开启（0.5m / 15°）' : '吸附已关闭（自由调整）');
  });
  $('btnView').addEventListener('click', cycleView);
  $('btnNew').addEventListener('click', newMap);
  $('btnExport').addEventListener('click', exportJS);
  $('btnHelp').addEventListener('click', function () { $('help').classList.remove('hidden'); });
  $('btnHelpClose').addEventListener('click', function () { $('help').classList.add('hidden'); });
  $('btnImport').addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () { importText(reader.result); e.target.value = ''; };
    reader.onerror = function () { toast('读取文件失败', true); };
    reader.readAsText(f, 'utf-8');
  });

  // 导入 JS（可多选）：自动解析所有地图 → 列表 → 预览模型 / 载入编辑
  $('btnImportAll').addEventListener('click', function () { $('fileInputAll').click(); });
  $('fileInputAll').addEventListener('change', function (e) {
    var files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    var texts = new Array(files.length), done = 0;
    function finishOne() {
      if (++done < files.length) return;
      handleImportFiles(files, texts);
    }
    files.forEach(function (f, idx) {
      var r = new FileReader();
      r.onload = function () { texts[idx] = r.result; finishOne(); };
      r.onerror = function () { texts[idx] = null; finishOne(); };
      r.readAsText(f, 'utf-8');
    });
  });
  $('btnImportClose').addEventListener('click', function () {
    exitPreview();
    closeImportPanel();
  });
  $('btnPreviewExit').addEventListener('click', function () { exitPreview(); });
  $('importPanel').addEventListener('pointerdown', function (e) {
    if (e.target === $('importPanel')) { exitPreview(); closeImportPanel(); }
  });

  $('mapName').addEventListener('input', autosaveSoon);
  $('mapName').addEventListener('blur', function () {
    if (!this.value.trim()) this.value = '我的赛道';
    autosaveSoon();
  });

  /* ==================== 启动 ==================== */
  if (!loadDraft()) {
    setDefaultState();
  }
  rebuildBlocks();
  syncSpawnGroup();
  if (!sel && state.blocks.length && !state.spawn) sel = { type: 'block', id: state.blocks[0].id };
  refreshSelection();
  updateHistoryBtns();

  // 调试接口
  window.__editor = {
    state: state, getSel: function () { return sel; }, orbit: orbit,
    scene: scene, camera: camera, gizmo: gizmo, spawnGroup: spawnGroup,
    addBlock: addBlock, placeSpawn: placeSpawn, exportJS: exportJS, importText: importText,
    setTool: setTool, getTool: function () { return tool; }, parseMapsFromText: parseMapsFromText,
    handleImportFiles: handleImportFiles, previewMap: function () { return previewMap; },
    undo: undo, redo: redo, newMap: newMap, selectBlock: function (id) { sel = { type: 'block', id: id }; refreshSelection(); }
  };

  function loop() {
    requestAnimationFrame(loop);
    updateCamera();
    renderer.render(scene, camera);
  }
  loop();
})();
