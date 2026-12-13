(() => {
  const PALETTE = [
    "#38bdf8",
    "#f97316",
    "#a855f7",
    "#22c55e",
    "#f43f5e",
    "#eab308",
    "#14b8a6",
    "#ec4899"
  ];

  // --- Math Helpers (Image coords: origin (0,0) top-left, +x right, +y down) ---
  function degToRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function radToDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  // Normalize theta into [0, 180). If theta crosses 180 or < 0, flip rho sign to preserve line.
  function normalizeRhoTheta(rho, thetaDeg) {
    let t = thetaDeg % 180;
    if (t < 0) t += 180;
    const flips = Math.floor((thetaDeg - t) / 180);
    const r = Math.abs(flips) % 2 === 1 ? -rho : rho;
    return { rho: r, thetaDeg: t };
  }

  function clamp(val, min, max) {
    const lo = Math.min(min, max);
    const hi = Math.max(min, max);
    return Math.min(hi, Math.max(lo, val));
  }

  function normalVector(thetaDeg) {
    const rad = degToRad(thetaDeg);
    return { nx: Math.cos(rad), ny: Math.sin(rad) };
  }

  // Closest point on line x*cos(theta) + y*sin(theta) = rho to origin (0, 0):
  // P0 = (rho * cos(theta), rho * sin(theta))
  function footPoint(rho, thetaDeg) {
    const { nx, ny } = normalVector(thetaDeg);
    return { x: rho * nx, y: rho * ny };
  }

  // Compute new (rho, theta) when rotating a line around a pivot point by newThetaDeg:
  // A line with current (rho, theta) passes through pivot P_piv if rho_piv = P_piv . n_old.
  // Actually, keeping P_piv on the line after rotation means:
  // newRho = P_piv . n_new
  function rotateLineAroundPivot(line, targetThetaDeg, pivotMode) {
    const rad = degToRad(targetThetaDeg);
    const nxNew = Math.cos(rad);
    const nyNew = Math.sin(rad);

    let px = 0;
    let py = 0;
    if (pivotMode === "closest") {
      const fp = footPoint(line.rho, line.thetaDeg);
      px = fp.x;
      py = fp.y;
    } else {
      // pivotMode === "origin" -> (0, 0)
      px = 0;
      py = 0;
    }

    const rawNewRho = px * nxNew + py * nyNew;
    return normalizeRhoTheta(rawNewRho, targetThetaDeg);
  }

  // Intersect infinite line x*cos(t) + y*sin(t) = r with axis-aligned box [xMin, xMax] x [yMin, yMax]
  function clipLineToBox(rho, thetaDeg, xMin, xMax, yMin, yMax) {
    const { nx, ny } = normalVector(thetaDeg);
    const pts = [];
    const eps = 1e-9;

    // y = yMin -> x * nx = rho - yMin * ny
    if (Math.abs(nx) > eps) {
      const xTop = (rho - yMin * ny) / nx;
      if (xTop >= xMin - eps && xTop <= xMax + eps) {
        pts.push({ x: clamp(xTop, xMin, xMax), y: yMin });
      }
      const xBot = (rho - yMax * ny) / nx;
      if (xBot >= xMin - eps && xBot <= xMax + eps) {
        pts.push({ x: clamp(xBot, xMin, xMax), y: yMax });
      }
    }

    // x = xMin -> y * ny = rho - xMin * nx
    if (Math.abs(ny) > eps) {
      const yLeft = (rho - xMin * nx) / ny;
      if (yLeft >= yMin - eps && yLeft <= yMax + eps) {
        pts.push({ x: xMin, y: clamp(yLeft, yMin, yMax) });
      }
      const yRight = (rho - xMax * nx) / ny;
      if (yRight >= yMin - eps && yRight <= yMax + eps) {
        pts.push({ x: xMax, y: clamp(yRight, yMin, yMax) });
      }
    }

    // Deduplicate nearly identical points
    const unique = [];
    for (const p of pts) {
      if (!unique.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-4)) {
        unique.push(p);
      }
    }
    if (unique.length < 2) return null;
    return [unique[0], unique[1]];
  }

  function distanceToSegment(px, py, ax, ay, bx, by) {
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy;
    if (len2 === 0) return Math.hypot(px - ax, py - ay);
    const t = clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0, 1);
    const projX = ax + t * vx;
    const projY = ay + t * vy;
    return Math.hypot(px - projX, py - projY);
  }

  // --- Application State ---
  let nextLineId = 2;
  const state = {
    lines: [
      {
        id: 1,
        color: PALETTE[0],
        rho: 180,
        thetaDeg: 35,
        rhoMin: -600,
        rhoMax: 800,
        thetaMin: 0,
        thetaMax: 180,
        lockRho: false,
        lockTheta: false
      }
    ],
    selectedId: 1,
    pivotMode: "closest", // "closest" | "origin"
    view: {
      panX: 80,
      panY: 60,
      scale: 1
    },
    bgImage: null,
    bgNatural: null,
    atBoundary: false
  };

  // --- DOM References ---
  const imageCanvas = document.getElementById("imageCanvas");
  const imageCtx = imageCanvas.getContext("2d");
  const imageContainer = document.getElementById("imageCanvasContainer");

  const houghCanvas = document.getElementById("houghCanvas");
  const houghCtx = houghCanvas.getContext("2d");
  const houghContainer = document.getElementById("houghCanvasContainer");

  const cursorCoordEl = document.getElementById("cursorCoord");
  const zoomReadoutEl = document.getElementById("zoomReadout");
  const pivotSelectEl = document.getElementById("pivotSelect");

  const activeLineTitleEl = document.getElementById("activeLineTitle");
  const boundaryBadgeEl = document.getElementById("boundaryBadge");

  const rhoNumEl = document.getElementById("rhoNum");
  const rhoRangeEl = document.getElementById("rhoRange");
  const rhoMinInputEl = document.getElementById("rhoMinInput");
  const rhoMaxInputEl = document.getElementById("rhoMaxInput");
  const lockRhoEl = document.getElementById("lockRhoCheckbox");

  const thetaNumEl = document.getElementById("thetaNum");
  const thetaRangeEl = document.getElementById("thetaRange");
  const thetaMinInputEl = document.getElementById("thetaMinInput");
  const thetaMaxInputEl = document.getElementById("thetaMaxInput");
  const lockThetaEl = document.getElementById("lockThetaCheckbox");

  const thetaRadReadoutEl = document.getElementById("thetaRadReadout");
  const normalVecReadoutEl = document.getElementById("normalVecReadout");
  const footPtReadoutEl = document.getElementById("footPtReadout");

  const lineCountEl = document.getElementById("lineCount");
  const linesListEl = document.getElementById("linesList");
  const addLineBtn = document.getElementById("addLineBtn");
  const dupLineBtn = document.getElementById("dupLineBtn");
  const delLineBtn = document.getElementById("delLineBtn");

  const bgImageInputEl = document.getElementById("bgImageInput");
  const clearBgBtn = document.getElementById("clearBgBtn");
  const resetViewBtn = document.getElementById("resetViewBtn");

  const exportJsonBtn = document.getElementById("exportJsonBtn");
  const exportModalEl = document.getElementById("exportModal");
  const closeModalBtn = document.getElementById("closeModalBtn");
  const jsonOutputEl = document.getElementById("jsonOutput");
  const copyJsonBtn = document.getElementById("copyJsonBtn");
  const downloadJsonBtn = document.getElementById("downloadJsonBtn");
  const copyStatusEl = document.getElementById("copyStatus");

  function getSelectedLine() {
    return state.lines.find((l) => l.id === state.selectedId) || state.lines[0];
  }

  // Apply constraints and optional locks to a proposed (rho, thetaDeg) for a line
  function applyConstraintsAndLocks(line, proposedRho, proposedThetaDeg, options = {}) {
    const { skipRhoLock = false, skipThetaLock = false } = options;

    let nextTheta = line.lockTheta && !skipThetaLock ? line.thetaDeg : proposedThetaDeg;
    let nextRho = line.lockRho && !skipRhoLock ? line.rho : proposedRho;

    const minT = Math.min(line.thetaMin, line.thetaMax);
    const maxT = Math.max(line.thetaMin, line.thetaMax);
    const clampedTheta = clamp(nextTheta, minT, maxT);
    const hitThetaBound = Math.abs(clampedTheta - nextTheta) > 1e-6;
    nextTheta = clampedTheta;

    const minR = Math.min(line.rhoMin, line.rhoMax);
    const maxR = Math.max(line.rhoMin, line.rhoMax);
    const clampedRho = clamp(nextRho, minR, maxR);
    const hitRhoBound = Math.abs(clampedRho - nextRho) > 1e-6;
    nextRho = clampedRho;

    // Keep theta within [0, 180) without losing boundary feedback
    let normTheta = nextTheta % 180;
    if (normTheta < 0) normTheta += 180;

    state.atBoundary = hitRhoBound || hitThetaBound;

    return {
      rho: Number(nextRho.toFixed(3)),
      thetaDeg: Number(normTheta.toFixed(3))
    };
  }

  function updateLineParams(line, rawRho, rawThetaDeg, opts = {}) {
    if (!line) return;
    const applied = applyConstraintsAndLocks(line, rawRho, rawThetaDeg, opts);
    line.rho = applied.rho;
    line.thetaDeg = applied.thetaDeg;
    syncUI();
    renderAll();
  }

  // --- Coordinate Transforms (Screen <-> Image) ---
  function screenToImage(sx, sy) {
    return {
      x: (sx - state.view.panX) / state.view.scale,
      y: (sy - state.view.panY) / state.view.scale
    };
  }

  function imageToScreen(ix, iy) {
    return {
      x: ix * state.view.scale + state.view.panX,
      y: iy * state.view.scale + state.view.panY
    };
  }

  // --- Handle Position for Selected Line Rotation ---
  function getRotationHandleWorldPos(line) {
    const fp = footPoint(line.rho, line.thetaDeg);
    const rad = degToRad(line.thetaDeg);
    // Tangent vector perpendicular to normal: (-sin(theta), cos(theta))
    const tx = -Math.sin(rad);
    const ty = Math.cos(rad);
    const armLen = 110 / Math.max(0.4, Math.min(2.5, state.view.scale));
    return {
      x: fp.x + tx * armLen,
      y: fp.y + ty * armLen,
      footX: fp.x,
      footY: fp.y
    };
  }

  // --- Canvas Sizing ---
  function resizeCanvases() {
    const dpr = window.devicePixelRatio || 1;

    const imgRect = imageContainer.getBoundingClientRect();
    if (imgRect.width > 0 && imgRect.height > 0) {
      imageCanvas.width = Math.round(imgRect.width * dpr);
      imageCanvas.height = Math.round(imgRect.height * dpr);
      imageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const hRect = houghContainer.getBoundingClientRect();
    if (hRect.width > 0 && hRect.height > 0) {
      houghCanvas.width = Math.round(hRect.width * dpr);
      houghCanvas.height = Math.round(hRect.height * dpr);
      houghCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  // --- Rendering Image Plane ---
  function renderImagePlane() {
    const w = imageCanvas.clientWidth;
    const h = imageCanvas.clientHeight;
    if (!w || !h) return;

    imageCtx.clearRect(0, 0, w, h);

    // Background image if uploaded (preserve aspect ratio)
    if (state.bgImage && state.bgNatural) {
      const topLeft = imageToScreen(0, 0);
      const drawW = state.bgNatural.width * state.view.scale;
      const drawH = state.bgNatural.height * state.view.scale;
      imageCtx.save();
      imageCtx.globalAlpha = 0.78;
      imageCtx.drawImage(state.bgImage, topLeft.x, topLeft.y, drawW, drawH);
      imageCtx.restore();
    }

    // Visible image coordinate bounds
    const topLeftImg = screenToImage(0, 0);
    const botRightImg = screenToImage(w, h);

    // Choose nice grid step in image pixels based on zoom
    const rawStep = 50;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep / state.view.scale)));
    const norm = (rawStep / state.view.scale) / mag;
    let gridStep = 50 * mag;
    if (norm < 1.5) gridStep = 1 * mag * 50;
    else if (norm < 3.5) gridStep = 2 * mag * 50;
    else if (norm < 7.5) gridStep = 5 * mag * 50;
    else gridStep = 10 * mag * 50;
    gridStep = Math.max(20, Math.round(gridStep));

    // Grid lines
    imageCtx.save();
    imageCtx.lineWidth = 1;
    imageCtx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    imageCtx.fillStyle = "rgba(148, 163, 184, 0.55)";
    imageCtx.font = "10px ui-monospace, monospace";

    const startX = Math.floor(topLeftImg.x / gridStep) * gridStep;
    const endX = Math.ceil(botRightImg.x / gridStep) * gridStep;
    const startY = Math.floor(topLeftImg.y / gridStep) * gridStep;
    const endY = Math.ceil(botRightImg.y / gridStep) * gridStep;

    const axisOriginScreen = imageToScreen(0, 0);

    for (let gx = startX; gx <= endX; gx += gridStep) {
      const sx = imageToScreen(gx, 0).x;
      imageCtx.beginPath();
      imageCtx.moveTo(sx, 0);
      imageCtx.lineTo(sx, h);
      imageCtx.stroke();

      if (gx !== 0) {
        const labelY = clamp(axisOriginScreen.y + 12, 12, h - 4);
        imageCtx.fillText(String(gx), sx + 3, labelY);
      }
    }

    for (let gy = startY; gy <= endY; gy += gridStep) {
      const sy = imageToScreen(0, gy).y;
      imageCtx.beginPath();
      imageCtx.moveTo(0, sy);
      imageCtx.lineTo(w, sy);
      imageCtx.stroke();

      if (gy !== 0) {
        const labelX = clamp(axisOriginScreen.x + 4, 4, w - 34);
        imageCtx.fillText(String(gy), labelX, sy - 3);
      }
    }

    // Coordinate Axes (X = 0 vertical, Y = 0 horizontal)
    imageCtx.lineWidth = 1.5;
    imageCtx.strokeStyle = "rgba(226, 232, 240, 0.45)";
    imageCtx.beginPath();
    imageCtx.moveTo(axisOriginScreen.x, 0);
    imageCtx.lineTo(axisOriginScreen.x, h);
    imageCtx.moveTo(0, axisOriginScreen.y);
    imageCtx.lineTo(w, axisOriginScreen.y);
    imageCtx.stroke();

    // Origin (0,0) marker
    imageCtx.fillStyle = "#f8fafc";
    imageCtx.beginPath();
    imageCtx.arc(axisOriginScreen.x, axisOriginScreen.y, 4, 0, Math.PI * 2);
    imageCtx.fill();
    imageCtx.fillText("(0,0)", axisOriginScreen.x + 6, axisOriginScreen.y - 6);
    imageCtx.restore();

    // Draw all lines clipped to visible image bounds
    const pad = 200;
    for (const line of state.lines) {
      const isSelected = line.id === state.selectedId;
      const seg = clipLineToBox(
        line.rho,
        line.thetaDeg,
        topLeftImg.x - pad,
        botRightImg.x + pad,
        topLeftImg.y - pad,
        botRightImg.y + pad
      );

      if (seg) {
        const p1 = imageToScreen(seg[0].x, seg[0].y);
        const p2 = imageToScreen(seg[1].x, seg[1].y);

        imageCtx.save();
        imageCtx.strokeStyle = line.color;
        imageCtx.lineWidth = isSelected ? 2.75 : 1.5;
        imageCtx.globalAlpha = isSelected ? 1 : 0.55;
        imageCtx.beginPath();
        imageCtx.moveTo(p1.x, p1.y);
        imageCtx.lineTo(p2.x, p2.y);
        imageCtx.stroke();

        // Label near line
        const midX = (p1.x + p2.x) * 0.5;
        const midY = (p1.y + p2.y) * 0.5;
        imageCtx.font = "11px ui-monospace, monospace";
        imageCtx.fillStyle = line.color;
        imageCtx.fillText(
          `#${line.id} (ρ=${line.rho.toFixed(0)}, θ=${line.thetaDeg.toFixed(0)}°)`,
          midX + 6,
          midY - 6
        );
        imageCtx.restore();
      }
    }

    // Draw normal vector & rotation handle for selected line
    const sel = getSelectedLine();
    if (sel) {
      const fp = footPoint(sel.rho, sel.thetaDeg);
      const footScreen = imageToScreen(fp.x, fp.y);
      const handleWorld = getRotationHandleWorldPos(sel);
      const handleScreen = imageToScreen(handleWorld.x, handleWorld.y);

      imageCtx.save();

      // Normal vector from origin to foot point
      imageCtx.setLineDash([4, 4]);
      imageCtx.strokeStyle = sel.color;
      imageCtx.lineWidth = 1.5;
      imageCtx.beginPath();
      imageCtx.moveTo(axisOriginScreen.x, axisOriginScreen.y);
      imageCtx.lineTo(footScreen.x, footScreen.y);
      imageCtx.stroke();
      imageCtx.setLineDash([]);

      // Pivot indicator
      if (state.pivotMode === "origin") {
        imageCtx.strokeStyle = "#facc15";
        imageCtx.lineWidth = 2;
        imageCtx.beginPath();
        imageCtx.arc(axisOriginScreen.x, axisOriginScreen.y, 9, 0, Math.PI * 2);
        imageCtx.stroke();
      } else {
        imageCtx.fillStyle = sel.color;
        imageCtx.beginPath();
        imageCtx.arc(footScreen.x, footScreen.y, 4.5, 0, Math.PI * 2);
        imageCtx.fill();
      }

      // Rotation lever & handle
      imageCtx.strokeStyle = "rgba(248, 250, 252, 0.75)";
      imageCtx.lineWidth = 1.5;
      imageCtx.beginPath();
      imageCtx.moveTo(footScreen.x, footScreen.y);
      imageCtx.lineTo(handleScreen.x, handleScreen.y);
      imageCtx.stroke();

      imageCtx.fillStyle = sel.lockTheta ? "#64748b" : "#f8fafc";
      imageCtx.strokeStyle = sel.color;
      imageCtx.lineWidth = 2.5;
      imageCtx.beginPath();
      imageCtx.arc(handleScreen.x, handleScreen.y, 7, 0, Math.PI * 2);
      imageCtx.fill();
      imageCtx.stroke();

      imageCtx.restore();
    }
  }

  // --- Rendering Hough Space (Theta horizontal, Rho vertical) ---
  function getHoughPlotBounds(w, h) {
    const padLeft = 46;
    const padRight = 14;
    const padTop = 12;
    const padBottom = 26;
    return {
      x: padLeft,
      y: padTop,
      w: Math.max(40, w - padLeft - padRight),
      h: Math.max(40, h - padTop - padBottom)
    };
  }

  function getHoughRhoDomain() {
    let minR = -600;
    let maxR = 800;
    for (const l of state.lines) {
      minR = Math.min(minR, l.rhoMin, l.rho);
      maxR = Math.max(maxR, l.rhoMax, l.rho);
    }
    if (minR === maxR) maxR = minR + 100;
    return { minR, maxR };
  }

  function lineToHoughCanvas(line, w, h) {
    const b = getHoughPlotBounds(w, h);
    const { minR, maxR } = getHoughRhoDomain();
    const tx = clamp(line.thetaDeg / 180, 0, 1);
    const ty = clamp((line.rho - minR) / (maxR - minR), 0, 1);
    return {
      cx: b.x + tx * b.w,
      cy: b.y + (1 - ty) * b.h
    };
  }

  function renderHoughSpace() {
    const w = houghCanvas.clientWidth;
    const h = houghCanvas.clientHeight;
    if (!w || !h) return;

    houghCtx.clearRect(0, 0, w, h);
    const b = getHoughPlotBounds(w, h);
    const { minR, maxR } = getHoughRhoDomain();

    houghCtx.save();

    // Plot background & border
    houghCtx.fillStyle = "#0b1120";
    houghCtx.fillRect(b.x, b.y, b.w, b.h);
    houghCtx.strokeStyle = "#334155";
    houghCtx.lineWidth = 1;
    houghCtx.strokeRect(b.x, b.y, b.w, b.h);

    // Theta ticks (0..180 deg)
    houghCtx.fillStyle = "#94a3b8";
    houghCtx.font = "10px ui-monospace, monospace";
    for (const deg of [0, 45, 90, 135, 180]) {
      const px = b.x + (deg / 180) * b.w;
      houghCtx.strokeStyle = "rgba(148, 163, 184, 0.15)";
      houghCtx.beginPath();
      houghCtx.moveTo(px, b.y);
      houghCtx.lineTo(px, b.y + b.h);
      houghCtx.stroke();
      houghCtx.fillText(`${deg}°`, px - 10, b.y + b.h + 13);
    }

    // Rho ticks
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const py = b.y + (1 - frac) * b.h;
      const rVal = minR + frac * (maxR - minR);
      houghCtx.strokeStyle = "rgba(148, 163, 184, 0.15)";
      houghCtx.beginPath();
      houghCtx.moveTo(b.x, py);
      houghCtx.lineTo(b.x + b.w, py);
      houghCtx.stroke();
      houghCtx.fillText(Math.round(rVal), 4, py + 3);
    }

    // Axis labels
    houghCtx.fillStyle = "#cbd5e1";
    houghCtx.fillText("θ (deg)", b.x + b.w * 0.5 - 18, h - 2);

    // Points for each line
    for (const line of state.lines) {
      const pt = lineToHoughCanvas(line, w, h);
      const isSel = line.id === state.selectedId;

      houghCtx.beginPath();
      houghCtx.arc(pt.cx, pt.cy, isSel ? 6.5 : 4.5, 0, Math.PI * 2);
      houghCtx.fillStyle = line.color;
      houghCtx.fill();

      if (isSel) {
        houghCtx.lineWidth = 2;
        houghCtx.strokeStyle = "#ffffff";
        houghCtx.stroke();
      }
    }

    houghCtx.restore();
  }

  function renderAll() {
    renderImagePlane();
    renderHoughSpace();
  }

  // --- UI Synchronization ---
  function syncUI() {
    const line = getSelectedLine();
    if (!line) return;

    activeLineTitleEl.textContent = `Parameters — Line #${line.id}`;
    boundaryBadgeEl.textContent = state.atBoundary ? "At Limit" : "Within Bounds";
    boundaryBadgeEl.classList.toggle("clamped", state.atBoundary);

    rhoNumEl.value = line.rho;
    rhoRangeEl.min = line.rhoMin;
    rhoRangeEl.max = line.rhoMax;
    rhoRangeEl.value = clamp(line.rho, line.rhoMin, line.rhoMax);
    rhoMinInputEl.value = line.rhoMin;
    rhoMaxInputEl.value = line.rhoMax;
    lockRhoEl.checked = line.lockRho;
    rhoNumEl.disabled = line.lockRho;
    rhoRangeEl.disabled = line.lockRho;

    thetaNumEl.value = line.thetaDeg;
    thetaRangeEl.min = line.thetaMin;
    thetaRangeEl.max = line.thetaMax;
    thetaRangeEl.value = clamp(line.thetaDeg, line.thetaMin, line.thetaMax);
    thetaMinInputEl.value = line.thetaMin;
    thetaMaxInputEl.value = line.thetaMax;
    lockThetaEl.checked = line.lockTheta;
    thetaNumEl.disabled = line.lockTheta;
    thetaRangeEl.disabled = line.lockTheta;

    const rad = degToRad(line.thetaDeg);
    const { nx, ny } = normalVector(line.thetaDeg);
    const fp = footPoint(line.rho, line.thetaDeg);

    thetaRadReadoutEl.textContent = rad.toFixed(6);
    normalVecReadoutEl.textContent = `(${nx.toFixed(3)}, ${ny.toFixed(3)})`;
    footPtReadoutEl.textContent = `(${fp.x.toFixed(1)}, ${fp.y.toFixed(1)})`;

    zoomReadoutEl.textContent = `Zoom: ${Math.round(state.view.scale * 100)}%`;

    // Line list
    lineCountEl.textContent = String(state.lines.length);
    delLineBtn.disabled = state.lines.length <= 1;

    linesListEl.innerHTML = "";
    for (const l of state.lines) {
      const item = document.createElement("div");
      item.className = "line-item" + (l.id === line.id ? " active" : "");
      item.addEventListener("click", () => {
        state.selectedId = l.id;
        state.atBoundary = false;
        syncUI();
        renderAll();
      });

      const locks = [];
      if (l.lockRho) locks.push("🔒ρ");
      if (l.lockTheta) locks.push("🔒θ");

      item.innerHTML = `
        <div class="line-left">
          <span class="swatch" style="background:${l.color}"></span>
          <div>
            <div><strong>Line #${l.id}</strong></div>
            <div class="line-meta">ρ=${l.rho.toFixed(1)}, θ=${l.thetaDeg.toFixed(1)}°</div>
          </div>
        </div>
        <span class="line-locks">${locks.join(" ")}</span>
      `;
      linesListEl.appendChild(item);
    }
  }

  // --- Pointer Interactions on Image Plane ---
  let dragMode = null; // "rotate" | "translate" | "pan" | null
  let dragStart = null;

  imageCanvas.addEventListener("pointerdown", (e) => {
    const rect = imageCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const imgPt = screenToImage(sx, sy);
    const line = getSelectedLine();

    // Middle button or Space/Shift pan
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      dragMode = "pan";
      dragStart = { sx, sy, panX: state.view.panX, panY: state.view.panY };
      imageCanvas.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0 || !line) return;

    // 1. Check rotation handle hit
    const handle = getRotationHandleWorldPos(line);
    const handleScreen = imageToScreen(handle.x, handle.y);
    if (Math.hypot(sx - handleScreen.x, sy - handleScreen.y) <= 12 && !line.lockTheta) {
      dragMode = "rotate";
      dragStart = {
        pivotX: state.pivotMode === "origin" ? 0 : handle.footX,
        pivotY: state.pivotMode === "origin" ? 0 : handle.footY,
        initialLine: { ...line }
      };
      imageCanvas.setPointerCapture(e.pointerId);
      return;
    }

    // 2. Check if clicking near any line (select first if another line is closer)
    let hitLine = null;
    const tolImg = 10 / state.view.scale;
    const w = imageCanvas.clientWidth;
    const h = imageCanvas.clientHeight;
    const tl = screenToImage(0, 0);
    const br = screenToImage(w, h);

    for (const l of state.lines) {
      const seg = clipLineToBox(l.rho, l.thetaDeg, tl.x - 100, br.x + 100, tl.y - 100, br.y + 100);
      if (!seg) continue;
      const d = distanceToSegment(imgPt.x, imgPt.y, seg[0].x, seg[0].y, seg[1].x, seg[1].y);
      if (d <= tolImg) {
        hitLine = l;
        if (l.id === line.id) break;
      }
    }

    if (hitLine) {
      if (hitLine.id !== state.selectedId) {
        state.selectedId = hitLine.id;
        syncUI();
      }
      const target = getSelectedLine();
      dragMode = "translate";
      dragStart = {
        startImgX: imgPt.x,
        startImgY: imgPt.y,
        startRho: target.rho
      };
      imageCanvas.setPointerCapture(e.pointerId);
      renderAll();
      return;
    }

    // 3. Otherwise pan workspace
    dragMode = "pan";
    dragStart = { sx, sy, panX: state.view.panX, panY: state.view.panY };
    imageCanvas.setPointerCapture(e.pointerId);
  });

  imageCanvas.addEventListener("pointermove", (e) => {
    const rect = imageCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const imgPt = screenToImage(sx, sy);

    cursorCoordEl.textContent = `Cursor: (${imgPt.x.toFixed(0)}, ${imgPt.y.toFixed(0)})`;

    if (!dragMode || !dragStart) return;

    if (dragMode === "pan") {
      state.view.panX = dragStart.panX + (sx - dragStart.sx);
      state.view.panY = dragStart.panY + (sy - dragStart.sy);
      renderImagePlane();
      return;
    }

    const line = getSelectedLine();
    if (!line) return;

    if (dragMode === "translate") {
      if (line.lockRho) return;
      const dx = imgPt.x - dragStart.startImgX;
      const dy = imgPt.y - dragStart.startImgY;
      const { nx, ny } = normalVector(line.thetaDeg);
      // Pure translation perpendicular to line changes rho by delta_p . n
      const deltaRho = dx * nx + dy * ny;
      updateLineParams(line, dragStart.startRho + deltaRho, line.thetaDeg);
    } else if (dragMode === "rotate") {
      if (line.lockTheta) return;
      const angleRad = Math.atan2(imgPt.y - dragStart.pivotY, imgPt.x - dragStart.pivotX);
      // Handle points along tangent (-sin(theta), cos(theta)), which is theta + 90 deg in image coords
      let newThetaDeg = radToDeg(angleRad) - 90;
      newThetaDeg = ((newThetaDeg % 180) + 180) % 180;

      const rotated = rotateLineAroundPivot(dragStart.initialLine, newThetaDeg, state.pivotMode);
      updateLineParams(line, rotated.rho, rotated.thetaDeg);
    }
  });

  function endDrag(e) {
    if (dragMode && e && imageCanvas.hasPointerCapture(e.pointerId)) {
      imageCanvas.releasePointerCapture(e.pointerId);
    }
    dragMode = null;
    dragStart = null;
  }

  imageCanvas.addEventListener("pointerup", endDrag);
  imageCanvas.addEventListener("pointercancel", endDrag);

  imageCanvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = imageCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = screenToImage(sx, sy);

      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      state.view.scale = clamp(state.view.scale * factor, 0.15, 10);

      // Keep cursor anchored on same image coordinate
      state.view.panX = sx - before.x * state.view.scale;
      state.view.panY = sy - before.y * state.view.scale;

      syncUI();
      renderImagePlane();
    },
    { passive: false }
  );

  // --- Hough Space Click Selection ---
  houghCanvas.addEventListener("click", (e) => {
    const rect = houghCanvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const w = houghCanvas.clientWidth;
    const h = houghCanvas.clientHeight;

    let closest = null;
    let bestDist = 16;
    for (const line of state.lines) {
      const pt = lineToHoughCanvas(line, w, h);
      const d = Math.hypot(cx - pt.cx, cy - pt.cy);
      if (d <= bestDist) {
        bestDist = d;
        closest = line;
      }
    }
    if (closest) {
      state.selectedId = closest.id;
      syncUI();
      renderAll();
    }
  });

  // --- Parameter Controls & Constraints ---
  pivotSelectEl.addEventListener("change", (e) => {
    state.pivotMode = e.target.value;
    renderImagePlane();
  });

  rhoNumEl.addEventListener("input", () => {
    const line = getSelectedLine();
    const val = parseFloat(rhoNumEl.value);
    if (!Number.isNaN(val)) {
      updateLineParams(line, val, line.thetaDeg);
    }
  });

  rhoRangeEl.addEventListener("input", () => {
    const line = getSelectedLine();
    updateLineParams(line, parseFloat(rhoRangeEl.value), line.thetaDeg);
  });

  thetaNumEl.addEventListener("input", () => {
    const line = getSelectedLine();
    const val = parseFloat(thetaNumEl.value);
    if (!Number.isNaN(val)) {
      const rotated = rotateLineAroundPivot(line, val, state.pivotMode);
      updateLineParams(line, rotated.rho, rotated.thetaDeg);
    }
  });

  thetaRangeEl.addEventListener("input", () => {
    const line = getSelectedLine();
    const val = parseFloat(thetaRangeEl.value);
    const rotated = rotateLineAroundPivot(line, val, state.pivotMode);
    updateLineParams(line, rotated.rho, rotated.thetaDeg);
  });

  lockRhoEl.addEventListener("change", () => {
    const line = getSelectedLine();
    line.lockRho = lockRhoEl.checked;
    syncUI();
  });

  lockThetaEl.addEventListener("change", () => {
    const line = getSelectedLine();
    line.lockTheta = lockThetaEl.checked;
    syncUI();
    renderImagePlane();
  });

  function handleConstraintChange() {
    const line = getSelectedLine();
    const rMin = parseFloat(rhoMinInputEl.value);
    const rMax = parseFloat(rhoMaxInputEl.value);
    const tMin = parseFloat(thetaMinInputEl.value);
    const tMax = parseFloat(thetaMaxInputEl.value);

    if (!Number.isNaN(rMin)) line.rhoMin = rMin;
    if (!Number.isNaN(rMax)) line.rhoMax = rMax;
    if (!Number.isNaN(tMin)) line.thetaMin = tMin;
    if (!Number.isNaN(tMax)) line.thetaMax = tMax;

    // Re-clamp current parameters without blocking by locks so constraints are enforced
    updateLineParams(line, line.rho, line.thetaDeg, { skipRhoLock: true, skipThetaLock: true });
  }

  rhoMinInputEl.addEventListener("change", handleConstraintChange);
  rhoMaxInputEl.addEventListener("change", handleConstraintChange);
  thetaMinInputEl.addEventListener("change", handleConstraintChange);
  thetaMaxInputEl.addEventListener("change", handleConstraintChange);

  // --- Line Management ---
  addLineBtn.addEventListener("click", () => {
    const id = nextLineId++;
    const color = PALETTE[(id - 1) % PALETTE.length];
    const newLine = {
      id,
      color,
      rho: 120 + ((id * 45) % 240),
      thetaDeg: (id * 37) % 180,
      rhoMin: -600,
      rhoMax: 800,
      thetaMin: 0,
      thetaMax: 180,
      lockRho: false,
      lockTheta: false
    };
    state.lines.push(newLine);
    state.selectedId = id;
    state.atBoundary = false;
    syncUI();
    renderAll();
  });

  dupLineBtn.addEventListener("click", () => {
    const src = getSelectedLine();
    if (!src) return;
    const id = nextLineId++;
    const copy = {
      ...src,
      id,
      color: PALETTE[(id - 1) % PALETTE.length],
      rho: clamp(src.rho + 25, Math.min(src.rhoMin, src.rhoMax), Math.max(src.rhoMin, src.rhoMax))
    };
    state.lines.push(copy);
    state.selectedId = id;
    syncUI();
    renderAll();
  });

  delLineBtn.addEventListener("click", () => {
    if (state.lines.length <= 1) return;
    state.lines = state.lines.filter((l) => l.id !== state.selectedId);
    state.selectedId = state.lines[0].id;
    state.atBoundary = false;
    syncUI();
    renderAll();
  });

  // --- Background Image & View Controls ---
  bgImageInputEl.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      state.bgImage = img;
      state.bgNatural = { width: img.naturalWidth, height: img.naturalHeight };
      clearBgBtn.disabled = false;
      renderImagePlane();
    };
    img.src = url;
  });

  clearBgBtn.addEventListener("click", () => {
    state.bgImage = null;
    state.bgNatural = null;
    bgImageInputEl.value = "";
    clearBgBtn.disabled = true;
    renderImagePlane();
  });

  resetViewBtn.addEventListener("click", () => {
    state.view = { panX: 80, panY: 60, scale: 1 };
    syncUI();
    renderImagePlane();
  });

  // --- Export JSON ---
  function buildExportPayload() {
    return {
      lines: state.lines.map((l) => ({
        id: l.id,
        rho: Number(l.rho.toFixed(3)),
        theta_deg: Number(l.thetaDeg.toFixed(3)),
        theta_rad: Number(degToRad(l.thetaDeg).toFixed(6)),
        rho_range: [l.rhoMin, l.rhoMax],
        theta_range: [l.thetaMin, l.thetaMax],
        lock_rho: l.lockRho,
        lock_theta: l.lockTheta
      }))
    };
  }

  exportJsonBtn.addEventListener("click", () => {
    copyStatusEl.textContent = "";
    jsonOutputEl.textContent = JSON.stringify(buildExportPayload(), null, 2);
    if (typeof exportModalEl.showModal === "function") {
      exportModalEl.showModal();
    } else {
      alert(jsonOutputEl.textContent);
    }
  });

  closeModalBtn.addEventListener("click", () => exportModalEl.close());

  copyJsonBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(jsonOutputEl.textContent);
      copyStatusEl.textContent = "Copied to clipboard!";
    } catch {
      copyStatusEl.textContent = "Copy failed — select text manually.";
    }
  });

  downloadJsonBtn.addEventListener("click", () => {
    const blob = new Blob([jsonOutputEl.textContent], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "hough-lines.json";
    a.click();
    URL.revokeObjectURL(url);
  });

  // --- Init ---
  window.addEventListener("resize", () => {
    resizeCanvases();
    renderAll();
  });

  resizeCanvases();
  syncUI();
  renderAll();
})();
