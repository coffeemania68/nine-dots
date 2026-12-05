// ============================================================
// Nine Dots 옵션 페이지 로직
//
// 하는 일 셋:
//   1. 이 프로필이 어느 프로젝트를 볼지 고르기
//   2. 프로젝트 자체를 만들고 · 이름과 색을 고치고 · 지우기
//   3. 데이터 내보내기 / 불러오기 / config.js 기본값으로 되돌리기
//
// 메뉴 항목(사이트)의 추가·수정·정렬은 여기가 아니라 팝업의 편집 모드에서 합니다.
//
// 저장 위치는 chrome.storage.local — 크롬 프로필마다 완전히 분리됩니다.
// (chrome.storage.sync 는 구글 계정을 타고 동기화되므로 쓰지 않습니다)
//
// 모든 변경은 누르는 즉시 저장됩니다. 따로 저장 버튼이 없습니다.
// ============================================================

const STORAGE_KEY = "projectKey";

const listEl = document.getElementById("list");
const addProjectEl = document.getElementById("add-project");
const statusEl = document.getElementById("status");
const accentBar = document.getElementById("accent-bar");
const exportEl = document.getElementById("export");
const importEl = document.getElementById("import");
const importFileEl = document.getElementById("import-file");
const resetEl = document.getElementById("reset");
const resetWarnEl = document.getElementById("reset-warn");

let data = null;        // 전체 데이터 (store.js 형식)
let current = null;     // 지금 선택된 프로젝트 키
let statusTimer = null;
let resetArmed = false; // 되돌리기는 두 번 눌러야 실행됩니다

document.addEventListener("DOMContentLoaded", init);

async function init() {
  let saved = {};
  try {
    saved = await chrome.storage.local.get(STORAGE_KEY);
  } catch (err) {
    saved = {};
  }
  current = saved[STORAGE_KEY] || null;
  data = await Store.load();

  renderList();
  applyAccent(current);

  addProjectEl.addEventListener("click", addProject);
  exportEl.addEventListener("click", exportJson);
  importEl.addEventListener("click", function () { importFileEl.click(); });
  importFileEl.addEventListener("change", importJson);
  resetEl.addEventListener("click", resetToConfig);

  // 되돌리기 경고를 띄워 놓고 다른 곳을 누르면 무장을 풉니다
  document.addEventListener("click", function (e) {
    if (resetArmed && e.target !== resetEl) disarmReset();
  });
}

// quiet = true 면 "저장됨" 을 띄우지 않습니다.
// 저장은 await 뒤에 끝나므로, 그냥 두면 이 문구가 곧바로 이어지는
// "삭제됨 · 되돌리기" 안내를 덮어써 버립니다.
async function persist(quiet) {
  await Store.save(data);
  if (!quiet) setStatus("저장됨");
}

// ------------------------------------------------------------
// 프로젝트 목록
// ------------------------------------------------------------
function renderList() {
  listEl.textContent = "";

  if (data.order.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "프로젝트가 하나도 없습니다. 아래 버튼으로 하나 만드세요.";
    listEl.appendChild(empty);
    return;
  }

  data.order.forEach(function (key) {
    listEl.appendChild(makeCard(key));
  });
}

function makeCard(key) {
  const project = data.projects[key];
  const accent = project.accent || Store.DEFAULT_ACCENT;

  const card = document.createElement("div");
  card.className = "card";
  card.style.setProperty("--card-accent", accent);
  if (key === current) card.classList.add("is-selected");

  // --- 선택 라디오 ---
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "project";
  radio.id = "r-" + key;
  radio.value = key;
  radio.checked = key === current;
  radio.addEventListener("change", function () { selectProject(key); });
  card.appendChild(radio);

  // --- 색 고르기 (동그란 스와치가 곧 color input) ---
  const color = document.createElement("input");
  color.type = "color";
  color.className = "swatch-input";
  color.value = toHex(accent);
  color.title = "대표 색";
  color.setAttribute("aria-label", (project.name || key) + " 대표 색");
  color.addEventListener("input", function () {
    project.accent = color.value;
    card.style.setProperty("--card-accent", color.value);
    if (key === current) applyAccent(key);
  });
  // persist 를 그대로 넘기면 Event 객체가 quiet 인자로 들어가 버립니다
  color.addEventListener("change", function () { persist(); });
  card.appendChild(color);

  // --- 이름 ---
  const name = document.createElement("input");
  name.type = "text";
  name.className = "card-name";
  name.value = project.name || key;
  name.maxLength = 30;
  name.setAttribute("aria-label", "프로젝트 이름");
  name.addEventListener("change", function () {
    project.name = name.value.trim().slice(0, 30) || key;
    name.value = project.name;
    persist();
  });
  card.appendChild(name);

  // --- 항목 수 ---
  const count = document.createElement("label");
  count.className = "card-count";
  count.htmlFor = radio.id;
  count.textContent = "메뉴 " + Store.countItems(project) + "개";
  card.appendChild(count);

  // --- 키 ---
  const keyLabel = document.createElement("span");
  keyLabel.className = "card-key";
  keyLabel.textContent = key;
  card.appendChild(keyLabel);

  // --- 삭제 ---
  const del = document.createElement("button");
  del.type = "button";
  del.className = "card-x";
  del.textContent = "×";
  del.title = "프로젝트 삭제";
  del.setAttribute("aria-label", (project.name || key) + " 삭제");
  del.addEventListener("click", function () { deleteProject(key); });
  card.appendChild(del);

  return card;
}

async function selectProject(key) {
  current = key;
  const value = {};
  value[STORAGE_KEY] = key;
  await chrome.storage.local.set(value);
  applyAccent(key);
  renderList();
  setStatus("이 프로필의 프로젝트: " + (data.projects[key].name || key));
}

function addProject() {
  // 키는 사람이 읽을 수 있게 두되, 겹치지 않도록 뒤에 짧은 꼬리표를 붙입니다.
  // 한 번 정해진 키는 바꾸지 않습니다 — 이 프로필의 선택값이 그 철자를 가리키기 때문입니다.
  const key = "project-" + Math.random().toString(36).slice(2, 7);
  data.projects[key] = Store.normProject({
    name: "새 프로젝트",
    accent: Store.DEFAULT_ACCENT,
    groups: [{ title: "제작", items: [] }],
  }, key);
  data.order.push(key);
  persist();
  renderList();

  const input = listEl.querySelector(".card:last-child .card-name");
  if (input) { input.focus(); input.select(); }
}

function deleteProject(key) {
  const project = data.projects[key];
  const index = data.order.indexOf(key);
  if (index === -1) return;

  const removed = project;
  delete data.projects[key];
  data.order.splice(index, 1);

  // 지금 보고 있던 프로젝트를 지웠다면 선택을 비웁니다.
  // 팝업은 다음에 열릴 때 선택 화면을 띄웁니다.
  if (current === key) {
    current = null;
    chrome.storage.local.remove(STORAGE_KEY);
  }

  persist(true);
  renderList();

  setStatus("'" + (removed.name || key) + "' 삭제됨", "되돌리기", function () {
    data.projects[key] = removed;
    data.order.splice(Math.min(index, data.order.length), 0, key);
    persist(true);
    renderList();
  });
}

function applyAccent(key) {
  const project = key ? data.projects[key] : null;
  const accent = project && project.accent ? project.accent : Store.DEFAULT_ACCENT;
  accentBar.style.background = accent;
  document.documentElement.style.setProperty("--accent", accent);
}

// <input type="color"> 는 #rrggbb 만 받습니다. 그 밖의 표기는 기본색으로 떨어뜨립니다.
function toHex(value) {
  const v = String(value || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    return "#" + v[1] + v[1] + v[2] + v[2] + v[3] + v[3];
  }
  return Store.DEFAULT_ACCENT;
}

// ------------------------------------------------------------
// 데이터 내보내기 · 불러오기 · 되돌리기
// ------------------------------------------------------------

// 메뉴 데이터만 담습니다. 메모는 개인 기록이라 일부러 빼 둡니다.
function exportJson() {
  const text = JSON.stringify(data, null, 2);
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);

  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement("a");
  a.href = url;
  a.download = "nine-dots-" + stamp + ".json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);

  setStatus("내보냈습니다");
}

function importJson(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function () {
    let parsed;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch (err) {
      setStatus("파일을 읽지 못했습니다 — JSON 형식이 아닙니다");
      return;
    }

    const next = Store.normData(parsed);
    if (next.order.length === 0) {
      setStatus("불러온 파일에 프로젝트가 없습니다");
      return;
    }

    const before = data;
    data = next;

    // 보고 있던 프로젝트가 새 데이터에 없으면 선택을 비웁니다
    if (current && !Object.prototype.hasOwnProperty.call(data.projects, current)) {
      current = null;
      chrome.storage.local.remove(STORAGE_KEY);
    }

    persist(true);
    renderList();
    applyAccent(current);

    setStatus("불러왔습니다 (프로젝트 " + next.order.length + "개)", "되돌리기", function () {
      data = before;
      persist(true);
      renderList();
      applyAccent(current);
    });
  };
  reader.readAsText(file);

  e.target.value = "";   // 같은 파일을 다시 골라도 change 가 뜨도록
}

// 되돌리기는 실수로 누르기 쉬우므로 두 번 눌러야 실행됩니다
function resetToConfig() {
  if (!resetArmed) {
    resetArmed = true;
    resetEl.textContent = "정말 되돌릴까요? 한 번 더 누르세요";
    resetEl.classList.add("is-armed");
    resetWarnEl.hidden = false;
    return;
  }

  const before = data;
  data = Store.seed();
  disarmReset();

  if (current && !Object.prototype.hasOwnProperty.call(data.projects, current)) {
    current = null;
    chrome.storage.local.remove(STORAGE_KEY);
  }

  persist(true);
  renderList();
  applyAccent(current);

  setStatus("config.js 의 내용으로 되돌렸습니다", "되돌리기", function () {
    data = before;
    persist(true);
    renderList();
    applyAccent(current);
  });
}

function disarmReset() {
  resetArmed = false;
  resetEl.textContent = "config.js 기본값으로 되돌리기";
  resetEl.classList.remove("is-armed");
  resetWarnEl.hidden = true;
}

// ------------------------------------------------------------
// 상태 줄
//   actionLabel / onAction 을 주면 오른쪽에 되돌리기 버튼이 붙습니다
// ------------------------------------------------------------
function setStatus(text, actionLabel, onAction) {
  statusEl.textContent = text;

  if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }

  if (actionLabel && typeof onAction === "function") {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "undo";
    btn.textContent = actionLabel;
    btn.addEventListener("click", function () {
      setStatus("되돌렸습니다");
      onAction();
    });
    statusEl.appendChild(btn);
    statusTimer = setTimeout(function () { statusEl.textContent = ""; }, 8000);
    return;
  }

  if (text) {
    statusTimer = setTimeout(function () { statusEl.textContent = ""; }, 3000);
  }
}
