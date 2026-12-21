import {
  STATUS_TEXT,
  advancePlayback,
  buildReplay,
  cellName,
  conflictingCells,
  createPlayback,
  describeEvent,
  hasCandidate,
  parsePuzzle,
} from "./replay.js";

const $ = (id) => document.getElementById(id);

const LOG_LINES = 12;
const ALGORITHMS = [
  ["backtracking", "Quay lui"],
  ["min_conflicts", "Min-Conflicts"],
  ["simulated_annealing", "Simulated Annealing"],
];
const INFERENCES = [
  ["none", "Không (quay lui thuần)"],
  ["fc", "Forward Checking"],
  ["ac3", "AC-3 (MAC)"],
];
const VAR_ORDERS = [
  ["static", "Thứ tự cố định"],
  ["mrv", "MRV + Degree"],
];
const VALUE_ORDERS = [
  ["static", "Tăng dần"],
  ["lcv", "LCV"],
];
const BACKJUMPS = [
  ["chronological", "Quay lui thường"],
  ["cbj", "CBJ"],
];
const REPRESENTATIONS = [
  ["box", "Hoán vị trong khối"],
  ["cell", "Từng ô 1..9"],
];

// ---------------------------------------------------------------- bảng nhập đề

const inputCells = [];

function borderClasses(cell, base) {
  const classes = [base];
  if (cell % 9 === 2 || cell % 9 === 5) classes.push("border-right");
  const row = Math.floor(cell / 9);
  if (row === 2 || row === 5) classes.push("border-bottom");
  return classes.join(" ");
}

function buildInputGrid() {
  const grid = $("input-grid");
  for (let cell = 0; cell < 81; cell += 1) {
    const input = document.createElement("input");
    input.className = borderClasses(cell, "input-cell");
    input.inputMode = "numeric";
    input.setAttribute("aria-label", `Ô ${cellName(cell)}`);
    input.addEventListener("input", (event) => {
      // Số vừa gõ thắng số cũ, nên gõ đè được mà không cần xóa trước.
      const typed = (event.data ?? "").replace(/[^1-9]/g, "");
      const kept = input.value.replace(/[^1-9]/g, "");
      input.value = (typed || kept).slice(-1);
      clearInputMarks();
      markCustomPuzzle();
      setStatus("puzzle-status", "");
      resetRuns();
    });
    input.addEventListener("keydown", (event) => moveFocus(event, cell));
    grid.append(input);
    inputCells.push(input);
  }
}

function moveFocus(event, cell) {
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -9, ArrowDown: 9 }[event.key];
  if (delta === undefined) return;
  const target = cell + delta;
  if (target < 0 || target >= 81) return;
  event.preventDefault();
  inputCells[target].focus();
}

function readPuzzle() {
  return inputCells.map((input) => input.value || ".").join("");
}

function writePuzzle(text) {
  parsePuzzle(text).forEach((value, cell) => {
    inputCells[cell].value = value ? String(value) : "";
  });
  clearInputMarks();
  resetRuns();
}

function clearInputMarks() {
  for (const input of inputCells) input.classList.remove("conflict");
}

function markCustomPuzzle() {
  $("sample-select").value = "";
}

function readInteger(text, min, max) {
  const value = Number(text);
  if (text.trim() === "" || !Number.isInteger(value) || value < min || value > max) return null;
  return value;
}

function setStatus(id, text, isError = false) {
  const element = $(id);
  element.textContent = text;
  element.classList.toggle("error", isError);
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const detail = Array.isArray(data?.detail)
      ? data.detail.map((item) => item.msg).join("; ")
      : data?.detail;
    throw new Error(detail ?? `Máy chủ gặp lỗi (mã ${response.status}).`);
  }
  return data;
}

async function loadSamples() {
  const select = $("sample-select");
  const response = await fetch("/api/samples");
  const samples = await response.json();
  const custom = document.createElement("option");
  custom.value = "";
  custom.textContent = "Đề tự nhập hoặc tự sinh";
  custom.hidden = true;
  select.append(custom);
  for (const sample of samples) {
    const option = document.createElement("option");
    option.value = sample.puzzle;
    option.textContent = sample.name;
    select.append(option);
  }
  select.addEventListener("change", () => {
    writePuzzle(select.value);
    setStatus("puzzle-status", "");
  });
  if (samples.length) {
    select.value = samples[0].puzzle;
    writePuzzle(samples[0].puzzle);
  }
}

async function generatePuzzle() {
  const clues = readInteger($("clue-input").value, 17, 70);
  if (clues === null) {
    setStatus("puzzle-status", "Số ô cho sẵn phải là số nguyên từ 17 đến 70.", true);
    return;
  }
  setStatus("puzzle-status", "Đang sinh đề...");
  $("generate-btn").disabled = true;
  try {
    const data = await postJson("/api/generate", { clues });
    writePuzzle(data.puzzle);
    markCustomPuzzle();
    setStatus(
      "puzzle-status",
      `Đã sinh đề ${data.clues} ô cho sẵn (seed ${data.seed}), có đúng một lời giải.`,
    );
  } catch (error) {
    setStatus("puzzle-status", error.message, true);
  } finally {
    $("generate-btn").disabled = false;
  }
}

// Trả true khi đề hợp lệ, tức có đúng một lời giải. Chỉ đề hợp lệ mới được chạy thuật toán.
async function analyzePuzzle() {
  clearInputMarks();
  setStatus("puzzle-status", "Đang kiểm tra đề...");
  try {
    const data = await postJson("/api/analyze", { puzzle: readPuzzle() });
    if (data.conflicts.length) {
      for (const [a, b] of data.conflicts) {
        inputCells[a].classList.add("conflict");
        inputCells[b].classList.add("conflict");
      }
      const pairs = data.conflicts.map(([a, b]) => `${cellName(a)}-${cellName(b)}`).join(", ");
      setStatus("puzzle-status", `Đề không hợp lệ: các ô cho sẵn trùng số ${pairs}.`, true);
      return false;
    }
    if (data.solution_count === 1) {
      setStatus("puzzle-status", `${data.clues} ô cho sẵn. Đề hợp lệ: có đúng một lời giải.`);
      return true;
    }
    let verdict = "Chưa kết luận được đề có hợp lệ không trong giới hạn thời gian.";
    if (data.solution_count === 0) {
      verdict = "Đề không hợp lệ: vô nghiệm (không có ô trùng số nhưng không có lời giải nào).";
    } else if (data.solution_count === 2) {
      verdict = "Đề không hợp lệ: có từ hai lời giải trở lên.";
    }
    setStatus("puzzle-status", `${data.clues} ô cho sẵn. ${verdict}`, true);
    return false;
  } catch (error) {
    setStatus("puzzle-status", error.message, true);
    return false;
  }
}

// ---------------------------------------------------------------- cấu hình

function selectHtml(name, choices, selected) {
  const options = choices
    .map(([value, text]) => `<option value="${value}"${value === selected ? " selected" : ""}>${text}</option>`)
    .join("");
  return `<select name="${name}">${options}</select>`;
}

function buildConfig(fieldset, defaults) {
  fieldset.insertAdjacentHTML(
    "beforeend",
    `<label>Thuật toán ${selectHtml("algorithm", ALGORITHMS, defaults.algorithm)}</label>
     <div class="option-group bt-options">
       <label>Suy diễn ${selectHtml("inference", INFERENCES, defaults.inference)}</label>
       <label>Chọn biến ${selectHtml("var_order", VAR_ORDERS, defaults.var_order)}</label>
       <label>Chọn giá trị ${selectHtml("value_order", VALUE_ORDERS, defaults.value_order)}</label>
       <label>Khi thất bại ${selectHtml("backjump", BACKJUMPS, defaults.backjump)}</label>
     </div>
     <div class="option-group ls-options">
       <label class="mc-only">Biểu diễn ${selectHtml("representation", REPRESENTATIONS, "box")}</label>
       <label>Số bước tối đa <input name="max_steps" type="number" min="1" max="200000" value="20000" /></label>
       <label>Seed <input name="seed" type="number" min="0" placeholder="ngẫu nhiên" /></label>
     </div>`,
  );
  const field = (name) => fieldset.querySelector(`[name="${name}"]`);
  const sync = () => {
    const algorithm = field("algorithm").value;
    fieldset.querySelector(".bt-options").hidden = algorithm !== "backtracking";
    fieldset.querySelector(".ls-options").hidden = algorithm === "backtracking";
    fieldset.querySelector(".mc-only").hidden = algorithm !== "min_conflicts";
  };
  field("algorithm").addEventListener("change", sync);
  sync();
  const legend = fieldset.querySelector("legend").textContent;
  const readLocal = () => {
    const stepsText = field("max_steps").value;
    const seedText = field("seed").value;
    const maxSteps = stepsText.trim() === "" ? 20000 : readInteger(stepsText, 1, 200000);
    if (maxSteps === null) {
      throw new Error(`${legend}: số bước tối đa phải là số nguyên từ 1 đến 200000.`);
    }
    if (seedText.trim() === "") return { maxSteps, seed: null };
    const seed = readInteger(seedText, 0, Number.MAX_SAFE_INTEGER);
    if (seed === null) {
      throw new Error(`${legend}: seed phải là số nguyên từ 0 trở lên, hoặc để trống.`);
    }
    return { maxSteps, seed };
  };
  return () => {
    const algorithm = field("algorithm").value;
    const local = algorithm === "backtracking" ? { maxSteps: 20000, seed: null } : readLocal();
    return {
      algorithm,
      backtracking: {
        inference: field("inference").value,
        var_order: field("var_order").value,
        value_order: field("value_order").value,
        backjump: field("backjump").value,
      },
      local: {
        representation: field("representation").value,
        max_steps: local.maxSteps,
        seed: local.seed,
      },
    };
  };
}

// ---------------------------------------------------------------- bảng phát lại

function createPanel(article) {
  article.innerHTML = `<h3 class="panel-title">Chưa chạy</h3>
    <p class="panel-result"></p>
    <div class="controls">
      <button type="button" data-action="first">Về đầu</button>
      <button type="button" data-action="prev">Lùi 1</button>
      <button type="button" data-action="play" class="primary">Phát</button>
      <button type="button" data-action="next">Tiến 1</button>
      <button type="button" data-action="last">Tới cuối</button>
    </div>
    <div class="controls">
      <input class="progress-input" type="range" min="0" max="0" value="0" aria-label="Thanh tiến độ" />
      <span class="progress-label muted">Chưa chạy</span>
    </div>
    <div class="board"></div>
    <table class="stats"><tbody></tbody></table>
    <canvas class="cost-chart" width="440" height="120" hidden></canvas>
    <ol class="log"></ol>
    <p class="notice" hidden></p>`;
  const board = article.querySelector(".board");
  const cells = [];
  for (let cell = 0; cell < 81; cell += 1) {
    const div = document.createElement("div");
    const value = document.createElement("span");
    value.className = "value";
    const candidates = document.createElement("div");
    candidates.className = "cands";
    const candidateSpans = [];
    for (let digit = 1; digit <= 9; digit += 1) {
      const span = document.createElement("span");
      span.textContent = String(digit);
      candidates.append(span);
      candidateSpans.push(span);
    }
    div.append(value, candidates);
    board.append(div);
    cells.push({ div, value, candidateSpans });
  }
  const panel = {
    article,
    cells,
    title: article.querySelector(".panel-title"),
    result: article.querySelector(".panel-result"),
    playButton: article.querySelector('[data-action="play"]'),
    progress: article.querySelector(".progress-input"),
    progressLabel: article.querySelector(".progress-label"),
    stats: article.querySelector(".stats tbody"),
    chart: article.querySelector(".cost-chart"),
    log: article.querySelector(".log"),
    notice: article.querySelector(".notice"),
    playback: createPlayback(),
    replay: null,
    response: null,
    puzzle: null,
  };
  const onClick = (action, handler) =>
    article.querySelector(`[data-action="${action}"]`).addEventListener("click", handler);
  onClick("play", () => togglePlay(panel));
  onClick("first", () => setIndex(panel, 0));
  onClick("prev", () => setIndex(panel, panel.playback.index - 1));
  onClick("next", () => setIndex(panel, panel.playback.index + 1));
  onClick("last", () => setIndex(panel, panelLength(panel)));
  panel.progress.addEventListener("input", (event) => {
    stop(panel);
    setIndex(panel, Number(event.target.value));
  });
  return panel;
}

function loadPanel(panel, response) {
  panel.response = response;
  panel.puzzle = parsePuzzle(response.puzzle);
  panel.replay = buildReplay(panel.puzzle, response.events);
  panel.title.textContent = response.label;
  panel.result.textContent = resultText(response);
  panel.chart.hidden = response.algorithm === "backtracking";
  panel.notice.hidden = !response.trace_truncated;
  panel.notice.textContent = response.trace_truncated
    ? `Vết chỉ ghi ${response.events.length - 1} sự kiện đầu, nên bàn cờ, bảng số và nhật ký ở đây chỉ tính phần đã ghi. Kết quả đầy đủ là dòng tóm tắt ngay dưới tên thuật toán.`
    : "";
}

function resultText(response) {
  const { stats } = response;
  const status = STATUS_TEXT[response.status] ?? response.status;
  const time = `${stats.time_ms.toFixed(1)} ms (đo khi có ghi vết, không dùng để so hiệu năng)`;
  if (response.algorithm === "backtracking") {
    return `${status}. ${stats.nodes} nút, ${stats.backtracks} lần quay lui, ${stats.prunes} giá trị bị cắt, ${time}.`;
  }
  return `${status}. ${stats.steps} bước, ${stats.restarts} lần khởi động lại/nâng nhiệt, h cuối = ${stats.final_cost}, ${time}.`;
}

function eventHighlights(event) {
  const map = new Map();
  if (!event) return map;
  switch (event.type) {
    case "assign":
    case "set":
      map.set(event.cell, "ev-assign");
      break;
    case "prune":
      map.set(event.cell, "ev-prune");
      break;
    case "wipeout":
      map.set(event.cell, "ev-wipeout");
      break;
    case "unassign":
      map.set(event.cell, "ev-backtrack");
      break;
    case "backjump":
      for (const cell of event.conflict) map.set(cell, "ev-conflict-set");
      map.set(event.cell, "ev-backjump");
      break;
    case "swap":
      map.set(event.a, "ev-assign");
      map.set(event.b, "ev-assign");
      break;
    default:
      break;
  }
  return map;
}

function renderPanel(panel, index) {
  if (!panel.replay) return;
  const state = panel.replay.seek(index);
  const event = state.index > 0 ? panel.replay.events[state.index - 1] : null;
  const isLocal = panel.response.algorithm !== "backtracking";
  const conflicts = isLocal ? conflictingCells(state.values) : new Set();
  const highlights = eventHighlights(event);
  panel.cells.forEach((view, cell) => {
    const value = state.values[cell];
    const classes = [borderClasses(cell, "cell")];
    if (panel.puzzle[cell]) classes.push("given");
    else if (value) classes.push("filled");
    if (conflicts.has(cell)) classes.push("conflict");
    if (highlights.has(cell)) classes.push(highlights.get(cell));
    const showCandidates = !value && !isLocal;
    if (showCandidates) classes.push("show-cands");
    view.div.className = classes.join(" ");
    view.value.textContent = value ? String(value) : "";
    if (!showCandidates) return;
    view.candidateSpans.forEach((span, k) => {
      const digit = k + 1;
      span.classList.toggle("on", hasCandidate(state.candidates[cell], digit));
      const justPruned = event?.type === "prune" && event.cell === cell && event.value === digit;
      span.classList.toggle("just-pruned", justPruned);
    });
  });
  renderStats(panel, state.index);
  renderLog(panel, state.index);
  if (isLocal) renderChart(panel, state.index);
}

function renderStats(panel, index) {
  const s = panel.replay.statsAt(index);
  const isLocal = panel.response.algorithm !== "backtracking";
  const rows = isLocal
    ? [
        ["Sự kiện", `${index} / ${panel.replay.length}`],
        ["h (số vi phạm) hiện tại", s.cost ?? "-"],
        ["Nhiệt độ T", s.temperature === null ? "-" : s.temperature.toFixed(3)],
        ["Khởi động lại / nâng nhiệt", s.restarts],
      ]
    : [
        ["Sự kiện", `${index} / ${panel.replay.length}`],
        ["Số nút (phép gán)", s.nodes],
        ["Số lần quay lui", s.backtracks],
        ["Giá trị bị FC/AC-3 cắt", s.prunes],
        ["Số lần CBJ nhảy qua", s.backjumps],
      ];
  panel.stats.replaceChildren(
    ...rows.map(([label, value]) => {
      const tr = document.createElement("tr");
      const a = document.createElement("td");
      const b = document.createElement("td");
      a.textContent = label;
      b.textContent = String(value);
      tr.append(a, b);
      return tr;
    }),
  );
}

function renderLog(panel, index) {
  const start = Math.max(0, index - LOG_LINES);
  const items = [];
  for (let i = start; i < index; i += 1) {
    const li = document.createElement("li");
    li.textContent = `${i + 1}. ${describeEvent(panel.replay.events[i])}`;
    if (i === index - 1) li.className = "current";
    items.push(li);
  }
  panel.log.replaceChildren(...items);
}

function renderChart(panel, index) {
  const canvas = panel.chart;
  const ctx = canvas.getContext("2d");
  const costs = panel.replay.series.cost;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!costs.length) return;
  const maxCost = Math.max(1, ...costs.filter((c) => c !== null));
  const x = (i) => (i / Math.max(1, costs.length - 1)) * (width - 10) + 5;
  const y = (c) => height - 14 - (c / maxCost) * (height - 24);
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  const stride = Math.max(1, Math.floor(costs.length / width));
  for (let i = 0; i < costs.length; i += stride) {
    if (costs[i] === null) continue;
    if (i === 0) ctx.moveTo(x(i), y(costs[i]));
    else ctx.lineTo(x(i), y(costs[i]));
  }
  ctx.stroke();
  ctx.strokeStyle = "#dc2626";
  ctx.beginPath();
  ctx.moveTo(x(Math.max(0, index - 1)), 0);
  ctx.lineTo(x(Math.max(0, index - 1)), height);
  ctx.stroke();
  ctx.fillStyle = "#616e7c";
  ctx.font = "11px sans-serif";
  ctx.fillText(`h theo từng sự kiện (max ${maxCost})`, 8, height - 2);
}

// ---------------------------------------------------------------- điều khiển phát lại

// Mỗi bàn cờ có nút và thanh tiến độ riêng, vì hai cấu hình thường có số sự kiện rất khác nhau.
const panels = [];

function panelLength(panel) {
  return panel.replay ? panel.replay.length : 0;
}

function eventsPerSecond() {
  const slider = Number($("speed-input").value);
  return Math.max(1, Math.round(10 ** ((slider / 100) * 3.4)));
}

function setIndex(panel, index) {
  const total = panelLength(panel);
  panel.playback.index = Math.max(0, Math.min(total, index));
  panel.progress.max = String(total);
  panel.progress.value = String(panel.playback.index);
  panel.progressLabel.textContent = total
    ? `Sự kiện ${panel.playback.index} / ${total}`
    : "Chưa chạy";
  renderPanel(panel, panel.playback.index);
}

function stop(panel) {
  panel.playback.playing = false;
  panel.playButton.textContent = "Phát";
}

function stopAll() {
  for (const panel of panels) stop(panel);
}

function resetPanel(index) {
  const article = index === 0 ? $("panel-a") : $("panel-b");
  panels[index] = createPanel(article);
  if (index === 1) article.hidden = true;
}

// Đề đã đổi thì kết quả cũ không còn đúng với đề trên bảng, nên xóa đi.
function resetRuns() {
  stopAll();
  resetPanel(0);
  resetPanel(1);
  setStatus("run-status", "");
}

function tick(panel, now) {
  if (!panel.playback.playing) return;
  const before = panel.playback.index;
  advancePlayback(panel.playback, now, eventsPerSecond(), panelLength(panel));
  if (panel.playback.index !== before) setIndex(panel, panel.playback.index);
  if (!panel.playback.playing) {
    stop(panel);
    return;
  }
  requestAnimationFrame((time) => tick(panel, time));
}

function togglePlay(panel) {
  if (panel.playback.playing) {
    stop(panel);
    return;
  }
  const total = panelLength(panel);
  if (!total) return;
  if (panel.playback.index >= total) setIndex(panel, 0);
  panel.playback.playing = true;
  panel.playback.last = performance.now();
  panel.playback.carry = 0;
  panel.playButton.textContent = "Dừng";
  requestAnimationFrame((time) => tick(panel, time));
}

async function runSolvers(getters) {
  stopAll();
  const compare = $("compare-toggle").checked;
  const puzzle = readPuzzle();
  const configs = compare ? getters : getters.slice(0, 1);
  $("run-btn").disabled = true;
  setStatus("run-status", "Đang kiểm tra đề...");
  try {
    if (!(await analyzePuzzle())) {
      setStatus(
        "run-status",
        "Chưa chạy: đề phải có đúng một lời giải. Hãy sửa đề, chọn đề mẫu hoặc bấm Sinh đề.",
        true,
      );
      return;
    }
    setStatus("run-status", "Đang chạy...");
    const responses = await Promise.all(
      configs.map((get) => postJson("/api/solve", { puzzle, ...get(), trace: true })),
    );
    responses.forEach((response, k) => {
      loadPanel(panels[k], response);
      setIndex(panels[k], 0);
    });
    panels[1].article.hidden = !compare;
    setStatus("run-status", "Xong. Bấm Phát để xem từng bước, hoặc kéo thanh tiến độ.");
  } catch (error) {
    setStatus("run-status", error.message, true);
  } finally {
    $("run-btn").disabled = false;
  }
}

function wireControls(getters) {
  $("generate-btn").addEventListener("click", generatePuzzle);
  $("analyze-btn").addEventListener("click", analyzePuzzle);
  $("clear-btn").addEventListener("click", () => {
    writePuzzle(".".repeat(81));
    markCustomPuzzle();
    setStatus("puzzle-status", "");
  });
  $("compare-toggle").addEventListener("change", (event) => {
    $("config-b").hidden = !event.target.checked;
    stop(panels[1]);
    resetPanel(1);
  });
  $("run-btn").addEventListener("click", () => runSolvers(getters));
  const updateSpeed = () => {
    $("speed-label").textContent = `${eventsPerSecond()} sự kiện/giây`;
  };
  $("speed-input").addEventListener("input", updateSpeed);
  updateSpeed();
}

function main() {
  buildInputGrid();
  const getters = [
    buildConfig($("config-a"), {
      algorithm: "backtracking",
      inference: "ac3",
      var_order: "mrv",
      value_order: "static",
      backjump: "chronological",
    }),
    buildConfig($("config-b"), {
      algorithm: "backtracking",
      inference: "fc",
      var_order: "static",
      value_order: "static",
      backjump: "chronological",
    }),
  ];
  resetPanel(0);
  resetPanel(1);
  wireControls(getters);
  loadSamples().catch((error) => setStatus("puzzle-status", error.message, true));
}

main();
