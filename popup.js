// ============================================================
// Nine Dots 팝업 로직
//
// 핵심 원리:
//   현재 프로필이 어느 프로젝트인지, 메뉴 데이터가 무엇인지, 메모가 무엇인지
//   모두 chrome.storage.local 에 저장합니다.
//   chrome.storage.local 은 크롬 프로필마다 완전히 분리되므로,
//   같은 확장을 여러 프로필에 설치해도 값이 섞이지 않습니다.
//   chrome.storage.sync 는 구글 계정을 타고 동기화되어 이 분리를 깨뜨리므로
//   절대 쓰지 않습니다.
//
//   config.js 는 v1.2.0 부터 "최초 1회 씨앗" 일 뿐입니다.
//   실제 데이터는 store.js 가 관리합니다.
//
// 화면은 넷: picker(프로젝트 선택) / launcher(격자) / editor(항목 편집) / notes(메모)
// ============================================================

const STORAGE_KEY = "projectKey";   // storage.local 에 저장되는 키 이름
const NOTES_KEY = "notes";          // 메모 목록이 저장되는 키 이름
const COLS = 4;                     // 격자 열 수
const SEARCH_THRESHOLD = 12;        // 항목이 이 수를 "넘으면" 검색창 표시
const NOTES_FILTER_THRESHOLD = 6;   // 메모가 이 수를 "넘으면" 걸러내기 칸 표시
const AUTOSAVE_MS = 300;            // 타이핑이 멈추고 이만큼 지나면 저장
const UNDO_MS = 6000;               // 삭제 되돌리기 버튼이 떠 있는 시간
const DRAG_THRESHOLD = 5;           // 이만큼(px) 움직여야 끌기로 인정 (오작동 방지)

// 아이콘 빠른 선택 (Win + . 로 직접 넣는 게 원칙이지만, 손이 바쁠 때 쓰는 지름길)
const QUICK_EMOJI = ["🔗","🌐","📝","📖","📷","🎬","🎵","▶️","🛒","📊","🧠","⚙️","🗂️","📰","🧰","⭐"];

// DOM 참조
const el = {
  accentBar: document.getElementById("accent-bar"),
  picker: document.getElementById("picker"),
  lostBanner: document.getElementById("lost-banner"),
  pickerOptions: document.getElementById("picker-options"),
  pickerList: document.getElementById("picker-list"),
  launcher: document.getElementById("launcher"),
  projectName: document.getElementById("project-name"),
  toggleEdit: document.getElementById("toggle-edit"),
  editHint: document.getElementById("edit-hint"),
  openNotes: document.getElementById("open-notes"),
  notesBadge: document.getElementById("notes-badge"),
  openOptions: document.getElementById("open-options"),
  searchWrap: document.getElementById("search-wrap"),
  search: document.getElementById("search"),
  content: document.getElementById("content"),
  // 항목 편집 화면
  editor: document.getElementById("editor"),
  editorBack: document.getElementById("editor-back"),
  editorTitle: document.getElementById("editor-title"),
  editorDelete: document.getElementById("editor-delete"),
  fIcon: document.getElementById("f-icon"),
  fLabel: document.getElementById("f-label"),
  fUrl: document.getElementById("f-url"),
  fGroup: document.getElementById("f-group"),
  fFromTab: document.getElementById("f-from-tab"),
  fSave: document.getElementById("f-save"),
  fCancel: document.getElementById("f-cancel"),
  emojiRow: document.getElementById("emoji-row"),
  // 메모 화면
  notes: document.getElementById("notes"),
  notesBack: document.getElementById("notes-back"),
  notesTitle: document.getElementById("notes-title"),
  noteDelete: document.getElementById("note-delete"),
  noteNew: document.getElementById("note-new"),
  notesPane: document.getElementById("notes-pane"),
  notesFilterWrap: document.getElementById("notes-filter-wrap"),
  notesFilter: document.getElementById("notes-filter"),
  notesList: document.getElementById("notes-list"),
  notePane: document.getElementById("note-pane"),
  noteBody: document.getElementById("note-body"),
  noteMeta: document.getElementById("note-meta"),
  // 토스트
  toast: document.getElementById("toast"),
  toastText: document.getElementById("toast-text"),
  toastAction: document.getElementById("toast-action"),
};

// 팝업이 사는 동안 유지하는 상태
const state = {
  screen: "picker",   // "picker" | "launcher" | "editor" | "notes" | "note"
  data: null,         // store.js 가 돌려준 전체 데이터
  projectKey: null,   // 지금 보고 있는 프로젝트 키
  editing: false,     // 편집 모드인가
  filter: "",         // 격자 걸러내기 검색어
  sections: [],       // 렌더된 그룹들 [{ title, tiles: [HTMLElement] }]
  tiles: [],          // 화면에 보이는 타일을 DOM 순서대로 평탄화한 배열
  target: null,       // 편집 화면이 다루는 대상 { mode, groupId, itemId }
  notes: [],          // 메모 목록 [{ id, body, created, updated }]
  activeId: null,     // 편집 중인 메모 id
};

let toastTimer = null;
let saveTimer = null;

// ------------------------------------------------------------
// 시작
// ------------------------------------------------------------
document.addEventListener("DOMContentLoaded", init);

async function init() {
  let saved = {};
  try {
    // 프로젝트 선택과 메모를 한 번에 읽습니다 (storage 왕복 1회)
    saved = await chrome.storage.local.get([STORAGE_KEY, NOTES_KEY]);
  } catch (err) {
    // storage 를 못 읽는 예외 상황에서도 선택 화면은 뜨게 둡니다
    saved = {};
  }

  state.notes = Array.isArray(saved[NOTES_KEY]) ? saved[NOTES_KEY] : [];
  state.data = await Store.load();

  wireOnce();

  const key = saved[STORAGE_KEY];

  if (key && Object.prototype.hasOwnProperty.call(state.data.projects, key)) {
    showLauncher(key);
  } else {
    // 저장된 키가 사라진 경우(프로젝트 삭제 등)에만 안내 배너를 띄웁니다.
    // 최초 실행(저장된 값 자체가 없음)이면 배너 없이 평소 선택 화면만 보여줍니다.
    showPicker(Boolean(key));
  }
}

// 리스너는 팝업이 사는 동안 한 번만 겁니다
function wireOnce() {
  if (el.pickerOptions) el.pickerOptions.addEventListener("click", openOptions);
  el.openOptions.addEventListener("click", openOptions);
  el.toggleEdit.addEventListener("click", function () { setEditing(!state.editing); });
  el.search.addEventListener("input", function () {
    state.filter = el.search.value;
    render();
  });
  document.addEventListener("keydown", onKeyDown);

  wireEditor();
  wireNotes();
}

function openOptions() {
  try {
    chrome.runtime.openOptionsPage(function () {
      if (chrome.runtime.lastError) {
        window.open(chrome.runtime.getURL("options.html"));
      }
    });
  } catch (err) {
    window.open("options.html");
  }
}

// 데이터 저장 — 모든 편집 동작이 마지막에 이걸 부릅니다
async function persistData() {
  try {
    await Store.save(state.data);
  } catch (err) {
    showToast("저장하지 못했습니다. 저장 공간이 가득 찼을 수 있습니다.");
  }
}

function currentProject() {
  return state.data.projects[state.projectKey] || null;
}

// ------------------------------------------------------------
// (1) 프로젝트 선택 화면
// ------------------------------------------------------------
// lostKey = true 이면 "이전 선택을 찾을 수 없음" 배너를 함께 띄웁니다
function showPicker(lostKey) {
  state.screen = "picker";
  el.picker.hidden = false;
  el.launcher.hidden = true;
  el.editor.hidden = true;
  el.notes.hidden = true;
  el.accentBar.hidden = true;
  el.pickerList.textContent = "";
  el.lostBanner.hidden = !lostKey;

  const keys = state.data.order;

  if (keys.length === 0) {
    el.pickerList.appendChild(
      makeEmpty("아직 프로젝트가 없습니다. 설정 페이지에서 프로젝트를 하나 만드세요.")
    );
    return;
  }

  keys.forEach(function (key) {
    const project = state.data.projects[key];
    const card = document.createElement("button");
    card.type = "button";
    card.className = "picker-card";
    card.style.setProperty("--card-accent", project.accent || Store.DEFAULT_ACCENT);

    const swatch = document.createElement("span");
    swatch.className = "picker-swatch";
    card.appendChild(swatch);

    const name = document.createElement("span");
    name.textContent = project.name || key;
    card.appendChild(name);

    const keyLabel = document.createElement("span");
    keyLabel.className = "picker-key";
    keyLabel.textContent = key;
    card.appendChild(keyLabel);

    // 고르면 이 프로필에 저장하고 곧바로 런처로 전환
    card.addEventListener("click", async function () {
      const value = {};
      value[STORAGE_KEY] = key;
      await chrome.storage.local.set(value);
      showLauncher(key);
    });

    el.pickerList.appendChild(card);
  });

  // 첫 카드에 포커스
  const first = el.pickerList.querySelector(".picker-card");
  if (first) first.focus();
}

// ------------------------------------------------------------
// (2) 런처 화면
// ------------------------------------------------------------
function showLauncher(key) {
  state.projectKey = key;
  state.screen = "launcher";

  el.picker.hidden = true;
  el.lostBanner.hidden = true;   // 다시 선택했으므로 안내 배너를 내립니다
  el.editor.hidden = true;
  el.notes.hidden = true;
  el.launcher.hidden = false;
  el.accentBar.hidden = false;

  const project = currentProject();

  // accent 색 주입 — CSS 는 var(--accent) 만 참조합니다
  document.documentElement.style.setProperty("--accent", project.accent || Store.DEFAULT_ACCENT);
  el.projectName.textContent = project.name || key;
  document.title = (project.name || key) + " — Nine Dots";

  updateNotesBadge();
  render();
}

// 편집 모드 켜기/끄기
function setEditing(on) {
  state.editing = on;
  el.toggleEdit.classList.toggle("is-on", on);
  el.toggleEdit.setAttribute("aria-pressed", on ? "true" : "false");
  document.body.classList.toggle("is-editing", on);
  el.editHint.hidden = !on;

  // 편집 중에는 걸러내기를 끕니다.
  // 일부만 보이는 상태에서 끌어 옮기면 화면에 없는 항목의 순서를 잃기 때문입니다.
  if (on && state.filter) {
    state.filter = "";
    el.search.value = "";
  }

  render();
}

// ------------------------------------------------------------
// 격자 렌더링
//   보통 모드: 항목이 있는 그룹만, 숫자 순번과 함께
//   편집 모드: 빈 그룹까지 전부, + 타일과 그룹 도구를 붙여서
// ------------------------------------------------------------
function render() {
  const project = currentProject();
  if (!project) return;

  const q = state.filter.trim().toLowerCase();
  const match = function (item) {
    return !q || String(item.label || "").toLowerCase().indexOf(q) !== -1;
  };

  // 검색창 표시 여부: 이 프로젝트의 항목 수가 12개를 "넘을" 때만.
  // 공용 도구는 이 카운트에서 제외하고, 편집 모드에서는 아예 감춥니다.
  el.searchWrap.hidden = state.editing || Store.countItems(project) <= SEARCH_THRESHOLD;

  el.content.textContent = "";
  state.sections = [];
  state.tiles = [];

  // --- 프로젝트 그룹 ---
  let projectItemCount = 0;

  project.groups.forEach(function (group) {
    const items = group.items.filter(match);
    // 보통 모드에서는 빈 그룹을 아예 렌더하지 않습니다.
    // 편집 모드에서는 남겨 둬야 그 안으로 끌어다 놓을 수 있습니다.
    if (items.length === 0 && !state.editing) return;
    projectItemCount += items.length;
    el.content.appendChild(makeSection(group.title, items, group.id));
  });

  // --- 그룹 추가 버튼 (편집 모드에서만) ---
  if (state.editing) {
    const addGroupBtn = document.createElement("button");
    addGroupBtn.type = "button";
    addGroupBtn.className = "add-group";
    addGroupBtn.textContent = "＋ 그룹 추가";
    addGroupBtn.addEventListener("click", addGroup);
    el.content.appendChild(addGroupBtn);
  }

  // --- 공용 도구 (맨 아래, 구분선과 함께) ---
  const shared = state.data.shared.filter(match);
  if (shared.length > 0 || state.editing) {
    el.content.appendChild(makeSection("공용 도구", shared, "shared"));
  }

  // --- 빈 상태 안내 ---
  if (projectItemCount === 0 && !state.editing) {
    const msg = q
      ? "검색 결과가 없습니다."
      : "아직 메뉴가 없습니다. 위 연필 버튼을 눌러 사이트를 추가하세요.";
    el.content.insertBefore(makeEmpty(msg), el.content.firstChild);
  }

  // --- 숫자키 순번(1~9) 표시 ---
  // 편집 모드에서는 숫자키가 동작하지 않으므로 붙이지 않습니다.
  if (!state.editing) {
    state.tiles.forEach(function (tile, i) {
      if (i < 9) {
        const num = document.createElement("span");
        num.className = "tile-num";
        num.textContent = String(i + 1);
        num.setAttribute("aria-hidden", "true");
        tile.appendChild(num);
      }
    });
  }

  // 팝업이 열리면 첫 항목에 포커스
  // (검색 중이거나 그룹 이름을 고치는 중에는 포커스를 뺏지 않습니다)
  const active = document.activeElement;
  const typing = active && (active.tagName === "INPUT" || active.tagName === "SELECT");
  if (!typing && !state.editing && state.tiles.length > 0) {
    state.tiles[0].focus();
  }
}

// 그룹 하나(제목 + 4열 격자)를 만들어 반환.
// groupId 가 "shared" 면 공용 도구 구획입니다.
function makeSection(title, items, groupId) {
  const isShared = groupId === "shared";
  const section = document.createElement("section");
  section.className = isShared ? "group shared" : "group";
  section.dataset.group = groupId;

  section.appendChild(makeGroupHead(title, groupId));

  const grid = document.createElement("div");
  grid.className = "grid";
  grid.dataset.group = groupId;
  section.appendChild(grid);

  const record = { title: title, tiles: [] };
  const sectionIndex = state.sections.length;

  items.forEach(function (item) {
    const tile = makeTile(item, groupId);
    grid.appendChild(tile);
    tile.dataset.section = String(sectionIndex);
    tile.dataset.pos = String(record.tiles.length);
    tile.dataset.flat = String(state.tiles.length);
    record.tiles.push(tile);
    state.tiles.push(tile);
  });

  // 편집 모드에서는 격자 끝에 "+" 타일이 붙습니다.
  // 드롭 위치를 계산할 때 이 타일은 항상 맨 뒤로 밀어 둡니다.
  if (state.editing) {
    grid.appendChild(makeAddTile(groupId));
  }

  state.sections.push(record);
  return section;
}

// 그룹 제목 줄. 편집 모드에서는 이름 자체가 입력칸이 되고 삭제 버튼이 붙습니다.
function makeGroupHead(title, groupId) {
  const isShared = groupId === "shared";

  if (!state.editing) {
    const heading = document.createElement("h2");
    heading.className = "group-title";
    heading.textContent = title || "";
    return heading;
  }

  const head = document.createElement("div");
  head.className = "group-head";

  if (isShared) {
    // 공용 도구는 이름을 바꾸거나 지울 수 없습니다 — 모든 프로젝트가 함께 쓰는 칸입니다
    const heading = document.createElement("h2");
    heading.className = "group-title";
    heading.textContent = title;
    head.appendChild(heading);

    const badge = document.createElement("span");
    badge.className = "group-note";
    badge.textContent = "이 프로필의 모든 프로젝트 공통";
    head.appendChild(badge);
    return head;
  }

  const input = document.createElement("input");
  input.type = "text";
  input.className = "group-title-input";
  input.value = title || "";
  input.maxLength = 24;
  input.placeholder = "그룹 이름";
  input.setAttribute("aria-label", "그룹 이름");
  input.addEventListener("change", function () { renameGroup(groupId, input.value); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); input.blur(); }
  });
  head.appendChild(input);

  const del = document.createElement("button");
  del.type = "button";
  del.className = "group-x";
  del.title = "그룹 삭제";
  del.setAttribute("aria-label", (title || "이름 없는 그룹") + " 그룹 삭제");
  del.textContent = "×";
  del.addEventListener("click", function () { deleteGroup(groupId); });
  head.appendChild(del);

  return head;
}

// 타일 하나 만들기
function makeTile(item, groupId) {
  const isTodo = !item.url;
  // 보통 모드의 정상 항목은 진짜 링크(<a target="_blank">)입니다 — tabs 권한이 필요 없습니다.
  // 편집 모드에서는 클릭이 "고치기" 로 바뀌므로 항상 버튼으로 만듭니다.
  const asLink = !isTodo && !state.editing;
  const tile = document.createElement(asLink ? "a" : "button");

  tile.className = "tile" + (isTodo ? " is-todo" : "");
  tile.title = item.label || "";
  tile.dataset.id = item.id;
  tile.dataset.group = groupId;

  if (asLink) {
    tile.href = item.url;
    tile.target = "_blank";
    tile.rel = "noopener noreferrer";
    // 새 탭에서 열고 팝업은 닫습니다
    tile.addEventListener("click", function () {
      setTimeout(function () { window.close(); }, 0);
    });
  } else {
    tile.type = "button";
    tile.addEventListener("click", function (e) {
      e.preventDefault();
      if (state.editing) {
        // 끌어 옮긴 직후에 따라오는 클릭은 편집 화면을 열지 않습니다
        if (drag.justDropped) return;
        openItemEditor("edit", groupId, item.id);
      } else {
        showToast("'" + (item.label || "") + "'의 주소가 아직 비어 있습니다. 연필 버튼으로 채워주세요.");
      }
    });
  }

  const icon = document.createElement("span");
  icon.className = "tile-icon";
  icon.textContent = item.icon || Store.DEFAULT_ICON;
  icon.setAttribute("aria-hidden", "true");
  tile.appendChild(icon);

  const label = document.createElement("span");
  label.className = "tile-label";
  label.textContent = item.label || "";
  tile.appendChild(label);

  if (state.editing) {
    // 버튼 안에 버튼을 넣을 수 없어 span 으로 둡니다.
    // 그래서 이 × 는 마우스 전용입니다 — 키보드·스크린리더 사용자는
    // 타일을 열어 편집 화면의 휴지통 버튼으로 지웁니다.
    const del = document.createElement("span");
    del.className = "tile-x";
    del.title = "삭제";
    del.setAttribute("aria-hidden", "true");
    del.textContent = "×";
    // pointerdown 을 막지 않으면 삭제를 누르는 순간 끌기가 시작됩니다
    del.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
    del.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      deleteItem(item.id);
    });
    tile.appendChild(del);

    tile.addEventListener("pointerdown", onTilePointerDown);
  }

  return tile;
}

// 격자 끝의 "+" 타일
function makeAddTile(groupId) {
  const tile = document.createElement("button");
  tile.type = "button";
  tile.className = "tile tile-add";
  tile.dataset.add = "1";
  tile.title = "사이트 추가";
  tile.setAttribute("aria-label", "사이트 추가");

  const icon = document.createElement("span");
  icon.className = "tile-icon";
  icon.textContent = "＋";
  icon.setAttribute("aria-hidden", "true");
  tile.appendChild(icon);

  const label = document.createElement("span");
  label.className = "tile-label";
  label.textContent = "추가";
  tile.appendChild(label);

  tile.addEventListener("click", function () { openItemEditor("new", groupId, null); });
  return tile;
}

function makeEmpty(text) {
  const div = document.createElement("div");
  div.className = "empty";
  div.textContent = text;
  return div;
}

// ============================================================
// (3) 항목 편집 — 추가 · 수정 · 삭제
// ============================================================

function wireEditor() {
  el.editorBack.addEventListener("click", closeItemEditor);
  el.fCancel.addEventListener("click", closeItemEditor);
  el.fSave.addEventListener("click", saveItemEditor);
  el.editorDelete.addEventListener("click", function () {
    const target = state.target;
    if (!target || !target.itemId) return;
    closeItemEditor();
    deleteItem(target.itemId);
  });
  el.fFromTab.addEventListener("click", fillFromActiveTab);

  // 아이콘 빠른 선택
  QUICK_EMOJI.forEach(function (emoji) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "emoji-btn";
    b.textContent = emoji;
    b.addEventListener("click", function () {
      el.fIcon.value = emoji;
      el.fLabel.focus();
    });
    el.emojiRow.appendChild(b);
  });
}

// mode = "new" | "edit"
function openItemEditor(mode, groupId, itemId) {
  state.screen = "editor";
  state.target = { mode: mode, groupId: groupId, itemId: itemId };

  el.launcher.hidden = true;
  el.notes.hidden = true;
  el.editor.hidden = false;

  // 그룹 선택칸 채우기 (여기서 그룹을 바꾸면 항목이 그 그룹으로 옮겨갑니다)
  el.fGroup.textContent = "";
  const project = currentProject();
  project.groups.forEach(function (g) {
    const opt = document.createElement("option");
    opt.value = g.id;
    opt.textContent = g.title || "이름 없는 그룹";
    el.fGroup.appendChild(opt);
  });
  const sharedOpt = document.createElement("option");
  sharedOpt.value = "shared";
  sharedOpt.textContent = "공용 도구 (모든 프로젝트)";
  el.fGroup.appendChild(sharedOpt);
  el.fGroup.value = groupId;

  if (mode === "edit") {
    const found = Store.locate(state.data, state.projectKey, itemId);
    const item = found ? found.item : { icon: "", label: "", url: "" };
    el.editorTitle.textContent = "사이트 수정";
    el.editorDelete.hidden = false;
    el.fIcon.value = item.icon || "";
    el.fLabel.value = item.label || "";
    el.fUrl.value = item.url || "";
  } else {
    el.editorTitle.textContent = "사이트 추가";
    el.editorDelete.hidden = true;
    el.fIcon.value = Store.DEFAULT_ICON;
    el.fLabel.value = "";
    el.fUrl.value = "";
  }

  el.fLabel.focus();
  el.fLabel.select();
}

function closeItemEditor() {
  state.target = null;
  state.screen = "launcher";
  el.editor.hidden = true;
  el.launcher.hidden = false;
}

function saveItemEditor() {
  const target = state.target;
  if (!target) return;

  const label = el.fLabel.value.trim();
  if (!label) {
    showToast("이름을 입력해주세요.");
    el.fLabel.focus();
    return;
  }

  const icon = el.fIcon.value.trim() || Store.DEFAULT_ICON;
  const url = normalizeUrl(el.fUrl.value);
  const toGroup = el.fGroup.value;

  if (target.mode === "new") {
    const list = Store.listOf(state.data, state.projectKey, toGroup);
    if (!list) { showToast("그룹을 찾지 못했습니다."); return; }
    list.push(Store.normItem({ icon: icon, label: label, url: url }));
  } else {
    const found = Store.locate(state.data, state.projectKey, target.itemId);
    if (!found) { showToast("항목을 찾지 못했습니다."); closeItemEditor(); return; }

    found.item.icon = icon;
    found.item.label = label;
    found.item.url = url;

    // 그룹이 바뀌었으면 옮깁니다 (끌어 옮기기와 같은 결과)
    if (toGroup !== found.groupId) {
      const from = Store.listOf(state.data, state.projectKey, found.groupId);
      const to = Store.listOf(state.data, state.projectKey, toGroup);
      if (from && to) {
        from.splice(found.index, 1);
        to.push(found.item);
      }
    }
  }

  persistData();
  closeItemEditor();
  render();
}

// 사람이 "naver.com" 처럼 적어도 열리게 앞에 https:// 를 붙여 줍니다.
// 빈 값은 그대로 빈 값 = "주소 미정" 입니다.
function normalizeUrl(raw) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (url.toUpperCase() === "TODO") return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;   // http: https: chrome: file: …
  return "https://" + url;
}

// 지금 보고 있는 탭의 주소·제목을 그대로 끌어옵니다.
// manifest 의 "activeTab" 권한 덕에, 툴바 아이콘을 눌러 팝업을 연 이 순간에만
// 활성 탭의 url 을 읽을 수 있습니다 (넓은 "tabs" 권한이 필요 없습니다).
function fillFromActiveTab() {
  try {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      const tab = tabs && tabs[0];
      if (!tab || !tab.url) {
        showToast("현재 탭의 주소를 읽지 못했습니다.");
        return;
      }
      el.fUrl.value = tab.url;
      if (!el.fLabel.value.trim() && tab.title) {
        el.fLabel.value = tab.title.slice(0, 20);
      }
      el.fLabel.focus();
    });
  } catch (err) {
    showToast("현재 탭의 주소를 읽지 못했습니다.");
  }
}

// 삭제 — 확인 창 없이 바로 지우되, 몇 초간 되돌릴 수 있게 합니다 (메모와 같은 방식)
function deleteItem(itemId) {
  const found = Store.locate(state.data, state.projectKey, itemId);
  if (!found) return;

  const list = Store.listOf(state.data, state.projectKey, found.groupId);
  list.splice(found.index, 1);
  persistData();
  render();

  showToast("'" + (found.item.label || "항목") + "' 삭제됨", "되돌리기", function () {
    const back = Store.listOf(state.data, state.projectKey, found.groupId);
    if (!back) return;
    back.splice(Math.min(found.index, back.length), 0, found.item);
    persistData();
    render();
  }, UNDO_MS);
}

// ------------------------------------------------------------
// 그룹 추가 · 이름 변경 · 삭제
// ------------------------------------------------------------
function addGroup() {
  const project = currentProject();
  const group = Store.normGroup({ title: "새 그룹", items: [] });
  project.groups.push(group);
  persistData();
  render();

  // 새로 만든 그룹의 이름칸에 바로 커서를 둡니다
  const input = el.content.querySelector('.group[data-group="' + group.id + '"] .group-title-input');
  if (input) { input.focus(); input.select(); }
}

function renameGroup(groupId, title) {
  const project = currentProject();
  const group = project.groups.find(function (g) { return g.id === groupId; });
  if (!group) return;
  const next = String(title || "").trim().slice(0, 24);
  if (group.title === next) return;
  group.title = next;
  persistData();
}

function deleteGroup(groupId) {
  const project = currentProject();
  const index = project.groups.findIndex(function (g) { return g.id === groupId; });
  if (index === -1) return;

  const removed = project.groups[index];
  project.groups.splice(index, 1);
  persistData();
  render();

  const n = removed.items.length;
  const what = "'" + (removed.title || "이름 없는 그룹") + "'" + (n ? " (사이트 " + n + "개)" : "");
  showToast(what + " 삭제됨", "되돌리기", function () {
    project.groups.splice(Math.min(index, project.groups.length), 0, removed);
    persistData();
    render();
  }, UNDO_MS);
}

// ============================================================
// (4) 끌어 옮기기 (drag & drop)
//
// HTML5 DnD 대신 포인터 이벤트로 직접 구현했습니다.
// 팝업 안에서는 자동 스크롤과 즉각적인 자리 미리보기가 필요한데,
// HTML5 DnD 로는 둘 다 제대로 되지 않기 때문입니다.
//
// 원리: 끄는 동안 실제 타일을 DOM 에서 그때그때 옮겨 놓고(자리 미리보기),
//       손을 떼는 순간 화면의 DOM 순서를 그대로 데이터에 옮겨 적습니다.
//       그래서 걸러내기가 켜진 상태에서는 끌기를 막습니다 — 화면에 없는
//       항목까지 데이터에서 사라져 버리기 때문입니다.
// ============================================================

const drag = {
  active: false,
  tile: null,
  ghost: null,
  startX: 0,
  startY: 0,
  offsetX: 0,
  offsetY: 0,
  lastX: 0,
  lastY: 0,
  raf: 0,
  justDropped: false,
};

function onTilePointerDown(e) {
  if (!state.editing) return;
  if (e.button !== undefined && e.button !== 0) return;   // 왼쪽 버튼만
  if (state.filter) return;                               // 걸러내기 중에는 끌지 않습니다

  drag.tile = e.currentTarget;
  drag.startX = e.clientX;
  drag.startY = e.clientY;
  drag.lastX = e.clientX;
  drag.lastY = e.clientY;
  drag.active = false;
  drag.justDropped = false;

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
}

function onPointerMove(e) {
  if (!drag.tile) return;

  drag.lastX = e.clientX;
  drag.lastY = e.clientY;

  if (!drag.active) {
    const moved = Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY);
    if (moved < DRAG_THRESHOLD) return;
    startDrag();
  }

  e.preventDefault();
  moveGhost(e.clientX, e.clientY);
  placeAt(e.clientX, e.clientY);
}

function startDrag() {
  drag.active = true;

  const rect = drag.tile.getBoundingClientRect();
  drag.offsetX = drag.startX - rect.left;
  drag.offsetY = drag.startY - rect.top;

  // 손끝을 따라다니는 반투명 사본. pointer-events:none 이라
  // elementFromPoint 가 이 사본이 아니라 밑에 깔린 타일을 돌려줍니다.
  const ghost = drag.tile.cloneNode(true);
  ghost.className = "tile drag-ghost";
  ghost.style.width = rect.width + "px";
  ghost.style.height = rect.height + "px";
  document.body.appendChild(ghost);
  drag.ghost = ghost;

  drag.tile.classList.add("is-dragging");
  document.body.classList.add("is-dragging-any");

  moveGhost(drag.startX, drag.startY);
  drag.raf = requestAnimationFrame(autoScroll);
}

function moveGhost(x, y) {
  if (!drag.ghost) return;
  drag.ghost.style.left = (x - drag.offsetX) + "px";
  drag.ghost.style.top = (y - drag.offsetY) + "px";
}

// 팝업 위/아래 가장자리에 가까우면 화면을 스스로 밀어 올립니다.
// 팝업은 600px 밖에 안 되므로 이게 없으면 아래 그룹으로 옮길 수가 없습니다.
function autoScroll() {
  if (!drag.active) return;
  const edge = 44;
  const step = 9;
  const y = drag.lastY;

  if (y < edge) {
    scrollPopup(-step);
    placeAt(drag.lastX, drag.lastY);
  } else if (y > window.innerHeight - edge) {
    scrollPopup(step);
    placeAt(drag.lastX, drag.lastY);
  }

  drag.raf = requestAnimationFrame(autoScroll);
}

// 팝업을 위/아래로 조금 밀어 올립니다.
//
// 어느 요소가 실제 스크롤러인지가 헷갈리는 자리입니다.
// CSS 는 body 에 max-height + overflow-y 를 걸었지만, html 의 overflow 가
// visible 이면 body 의 overflow 는 "뷰포트로 전파"되어 body 자신은 스크롤되지
// 않습니다 (실측: body.scrollTop 은 0 에서 꿈쩍도 않고 html 이 움직입니다).
// 그래서 짐작하지 않고, 실제로 값이 변하는 쪽을 찾아 씁니다.
function scrollPopup(amount) {
  const candidates = [document.scrollingElement, document.documentElement, document.body];
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!el) continue;
    const before = el.scrollTop;
    el.scrollTop = before + amount;
    if (el.scrollTop !== before) return;
  }
}

// 지금 손끝 위치에 맞춰 실제 타일을 DOM 안에서 옮깁니다 (자리 미리보기)
function placeAt(x, y) {
  const under = document.elementFromPoint(x, y);
  if (!under || !under.closest) return;

  const overTile = under.closest(".tile");

  // 손끝이 아직 자기 자신 위에 있으면 아무것도 하지 않습니다.
  // 이 줄이 없으면 아래의 "빈 자리" 처리로 흘러가서, 끌기 시작하자마자
  // 타일이 제 그룹의 맨 끝으로 튀어 버립니다.
  if (overTile === drag.tile) return;

  if (overTile && !overTile.dataset.add) {
    const rect = overTile.getBoundingClientRect();
    const after = x > rect.left + rect.width / 2;
    const grid = overTile.parentNode;
    if (after) {
      grid.insertBefore(drag.tile, overTile.nextSibling);
    } else {
      grid.insertBefore(drag.tile, overTile);
    }
    return;
  }

  // 타일이 아닌 빈 자리에 왔다면 그 그룹의 맨 뒤로.
  // "+" 타일은 언제나 마지막이어야 하므로 그 앞에 끼웁니다.
  const section = under.closest(".group");
  if (!section) return;
  const grid = section.querySelector(".grid");
  if (!grid) return;
  const addTile = grid.querySelector('.tile[data-add="1"]');
  if (drag.tile.parentNode === grid && drag.tile.nextSibling === addTile) return;
  grid.insertBefore(drag.tile, addTile);
}

function onPointerUp() {
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);

  if (!drag.active) {
    // 문턱을 못 넘었으면 그냥 클릭이었습니다 — 아무것도 하지 않습니다
    drag.tile = null;
    return;
  }

  if (drag.raf) { cancelAnimationFrame(drag.raf); drag.raf = 0; }
  if (drag.ghost) { drag.ghost.remove(); drag.ghost = null; }
  drag.tile.classList.remove("is-dragging");
  document.body.classList.remove("is-dragging-any");
  drag.active = false;
  drag.tile = null;

  // 손을 뗄 때 뒤따라오는 click 이 편집 화면을 열지 않도록 한 박자 막습니다
  drag.justDropped = true;
  setTimeout(function () { drag.justDropped = false; }, 0);

  commitOrder();
}

// 화면의 DOM 순서를 데이터에 옮겨 적습니다
function commitOrder() {
  if (state.filter) return;   // 걸러내기 중이면 화면이 전체를 보여주지 않으므로 건드리지 않습니다

  const project = currentProject();

  // id → 항목 사전을 먼저 만들어 둡니다 (그룹을 넘나들어도 잃지 않도록)
  const byId = {};
  project.groups.forEach(function (g) {
    g.items.forEach(function (it) { byId[it.id] = it; });
  });
  state.data.shared.forEach(function (it) { byId[it.id] = it; });

  const readGrid = function (groupId) {
    const grid = el.content.querySelector('.grid[data-group="' + groupId + '"]');
    if (!grid) return null;
    const out = [];
    grid.querySelectorAll(".tile[data-id]").forEach(function (tile) {
      const item = byId[tile.dataset.id];
      if (item) out.push(item);
    });
    return out;
  };

  project.groups.forEach(function (g) {
    const next = readGrid(g.id);
    if (next) g.items = next;
  });

  const nextShared = readGrid("shared");
  if (nextShared) state.data.shared = nextShared;

  persistData();
  render();   // dataset.section / pos / flat 을 새 순서로 다시 매깁니다
}

// ============================================================
// (5) 메모
//
// 저장 위치는 chrome.storage.local 의 "notes" 키 하나뿐입니다.
// 프로필마다 완전히 분리되고, 프로젝트를 바꿔도 메모는 그대로 남습니다
// — 메모는 프로젝트가 아니라 "이 프로필"에 속한다고 봅니다.
//
// 형식: [{ id, body, created, updated }]
// 제목 칸은 따로 두지 않습니다. 본문 첫 줄이 곧 제목입니다.
// 목록은 최근 수정순으로 보여줍니다.
// ============================================================

function wireNotes() {
  el.openNotes.addEventListener("click", function () { openNotesList(); });
  el.notesBack.addEventListener("click", function () { goBack(); });
  el.noteNew.addEventListener("click", function () { newNote(); });
  el.noteDelete.addEventListener("click", function () { deleteNote(state.activeId); });

  el.notesFilter.addEventListener("input", function () {
    renderNotesList(el.notesFilter.value);
  });

  // 타이핑이 멈추면 저장. 팝업은 언제든 닫힐 수 있으므로 간격을 짧게 둡니다.
  el.noteBody.addEventListener("input", function () {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveActiveNote, AUTOSAVE_MS);
    updateNoteMeta(true);
  });

  // 팝업 밖을 클릭해 창이 닫히기 직전에 남은 입력을 밀어 넣습니다
  el.noteBody.addEventListener("blur", saveActiveNote);
  window.addEventListener("pagehide", saveActiveNote);
}

// 메모 개수를 런처 헤더 아이콘에 작게 표시
function updateNotesBadge() {
  const n = state.notes.length;
  el.notesBadge.hidden = n === 0;
  el.notesBadge.textContent = n > 99 ? "99+" : String(n);
}

async function persistNotes() {
  updateNotesBadge();   // 런처로 돌아갔을 때 개수가 어긋나지 않게 여기서 같이 갱신
  const value = {};
  value[NOTES_KEY] = state.notes;
  try {
    await chrome.storage.local.set(value);
  } catch (err) {
    showToast("메모를 저장하지 못했습니다. 저장 공간이 가득 찼을 수 있습니다.");
  }
}

// --- 화면 전환 ---

function openNotesList() {
  state.screen = "notes";
  state.activeId = null;
  el.launcher.hidden = true;
  el.picker.hidden = true;
  el.editor.hidden = true;
  el.notes.hidden = false;
  el.notesPane.hidden = false;
  el.notePane.hidden = true;
  el.noteDelete.hidden = true;
  el.noteNew.hidden = false;
  el.notesTitle.textContent = "메모";
  el.notesFilter.value = "";
  renderNotesList("");
}

// 편집기 → 목록 → 런처 순으로 한 단계씩 물러납니다 (← 버튼과 Esc 가 같이 씁니다)
function goBack() {
  if (state.screen === "note") {
    closeEditor();
    openNotesList();
    return;
  }
  state.screen = "launcher";
  el.notes.hidden = true;
  el.launcher.hidden = false;
  updateNotesBadge();
  if (!state.editing && state.tiles.length > 0) state.tiles[0].focus();
}

function openEditor(id) {
  const note = findNote(id);
  if (!note) return;

  state.screen = "note";
  state.activeId = id;

  el.notesPane.hidden = true;
  el.notePane.hidden = false;
  el.noteDelete.hidden = false;
  el.noteNew.hidden = true;
  el.notesTitle.textContent = titleOf(note);

  el.noteBody.value = note.body || "";
  updateNoteMeta(false);
  el.noteBody.focus();
  // 커서를 글 끝에 둡니다 (이어 쓰는 게 보통이므로)
  const end = el.noteBody.value.length;
  el.noteBody.setSelectionRange(end, end);
}

// 편집기를 떠날 때: 남은 입력을 저장하고, 완전히 빈 메모는 조용히 버립니다
function closeEditor() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const note = findNote(state.activeId);
  if (!note) return;

  const body = el.noteBody.value;
  if (body.trim() === "") {
    // 빈 채로 나가면 목록에 빈 껍데기가 쌓이므로 지웁니다
    state.notes = state.notes.filter(function (n) { return n.id !== note.id; });
  } else if (body !== note.body) {
    note.body = body;
    note.updated = Date.now();
  }
  persistNotes();
}

function newNote() {
  const note = {
    id: "n" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    body: "",
    created: Date.now(),
    updated: Date.now(),
  };
  state.notes.unshift(note);
  persistNotes();
  openEditor(note.id);
}

function findNote(id) {
  if (!id) return null;
  for (let i = 0; i < state.notes.length; i++) {
    if (state.notes[i].id === id) return state.notes[i];
  }
  return null;
}

// 편집 중인 메모를 실제로 기록 (자동 저장 타이머와 blur 가 호출)
function saveActiveNote() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (state.screen !== "note") return;
  const note = findNote(state.activeId);
  if (!note) return;
  if (note.body === el.noteBody.value) return;   // 바뀐 게 없으면 쓰기를 건너뜁니다

  note.body = el.noteBody.value;
  note.updated = Date.now();
  el.notesTitle.textContent = titleOf(note);
  persistNotes();
  updateNoteMeta(false);
}

// 삭제 — 확인 대화상자 대신, 바로 지우되 몇 초간 되돌릴 수 있게 합니다
function deleteNote(id) {
  const index = state.notes.findIndex(function (n) { return n.id === id; });
  if (index === -1) return;

  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }

  // 편집 중이었다면 화면의 최신 내용까지 담아 두어야 되돌리기가 온전합니다
  const removed = state.notes[index];
  if (state.screen === "note" && state.activeId === id) {
    removed.body = el.noteBody.value;
  }

  state.notes.splice(index, 1);
  persistNotes();

  if (state.screen === "note") {
    state.activeId = null;
    openNotesList();
  } else {
    renderNotesList(el.notesFilter.value);
  }

  showToast("'" + titleOf(removed) + "' 삭제됨", "되돌리기", function () {
    state.notes.splice(Math.min(index, state.notes.length), 0, removed);
    persistNotes();
    renderNotesList(el.notesFilter.value);
  }, UNDO_MS);
}

// --- 렌더링 ---

function renderNotesList(filterText) {
  const q = (filterText || "").trim().toLowerCase();

  // 걸러내기 칸은 메모가 어느 정도 쌓였을 때만 (검색어가 걸려 있으면 계속 표시)
  el.notesFilterWrap.hidden = state.notes.length <= NOTES_FILTER_THRESHOLD && q === "";

  const list = state.notes
    .slice()
    .sort(function (a, b) { return (b.updated || 0) - (a.updated || 0); })
    .filter(function (n) {
      return !q || String(n.body || "").toLowerCase().indexOf(q) !== -1;
    });

  el.notesList.textContent = "";

  if (list.length === 0) {
    el.notesList.appendChild(makeEmpty(
      q ? "찾는 메모가 없습니다."
        : "아직 메모가 없습니다. 오른쪽 위 + 를 눌러 첫 메모를 만드세요."
    ));
    return;
  }

  list.forEach(function (note) {
    el.notesList.appendChild(makeNoteRow(note));
  });

  const first = el.notesList.querySelector(".note-card");
  if (first && document.activeElement !== el.notesFilter) first.focus();
}

function makeNoteRow(note) {
  const row = document.createElement("div");
  row.className = "note-row";

  const card = document.createElement("button");
  card.type = "button";
  card.className = "note-card";
  card.addEventListener("click", function () { openEditor(note.id); });

  const title = document.createElement("span");
  title.className = "note-card-title";
  title.textContent = titleOf(note);
  card.appendChild(title);

  const line = document.createElement("span");
  line.className = "note-card-line";

  const time = document.createElement("span");
  time.className = "note-card-time";
  time.textContent = formatTime(note.updated);
  line.appendChild(time);

  const preview = previewOf(note);
  if (preview) {
    const p = document.createElement("span");
    p.className = "note-card-preview";
    p.textContent = preview;
    line.appendChild(p);
  }

  card.appendChild(line);
  row.appendChild(card);

  const del = document.createElement("button");
  del.type = "button";
  del.className = "note-x";
  del.title = "삭제";
  del.setAttribute("aria-label", titleOf(note) + " 삭제");
  del.textContent = "×";
  del.addEventListener("click", function (e) {
    e.stopPropagation();
    deleteNote(note.id);
  });
  row.appendChild(del);

  return row;
}

// 편집기 아래 줄: 글자 수와 저장 시각
function updateNoteMeta(dirty) {
  const note = findNote(state.activeId);
  const chars = el.noteBody.value.length;
  if (chars === 0) {
    el.noteMeta.textContent = "새 메모 — 나가면 빈 메모는 저장하지 않습니다";
    return;
  }
  const when = note && note.updated ? formatTime(note.updated) : "";
  el.noteMeta.textContent = dirty
    ? chars + "자 · 입력 중"
    : chars + "자" + (when ? " · " + when + " 저장됨" : "");
}

// 첫 번째 비어 있지 않은 줄을 제목으로 씁니다
function titleOf(note) {
  const lines = String(note.body || "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t) return t.length > 40 ? t.slice(0, 40) + "…" : t;
  }
  return "빈 메모";
}

// 제목 줄 다음의 내용을 한 줄로 눌러 미리보기로 씁니다
function previewOf(note) {
  const lines = String(note.body || "").split("\n");
  let seenTitle = false;
  const rest = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!seenTitle) {
      if (t) seenTitle = true;
      continue;
    }
    if (t) rest.push(t);
  }
  const joined = rest.join(" ");
  return joined.length > 50 ? joined.slice(0, 50) + "…" : joined;
}

// 오늘이면 시:분, 올해면 월/일, 그 밖에는 연도까지
function formatTime(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const two = function (n) { return n < 10 ? "0" + n : String(n); };

  if (d.toDateString() === now.toDateString()) {
    return two(d.getHours()) + ":" + two(d.getMinutes());
  }
  if (d.getFullYear() === now.getFullYear()) {
    return (d.getMonth() + 1) + "월 " + d.getDate() + "일";
  }
  return d.getFullYear() + ". " + (d.getMonth() + 1) + ". " + d.getDate();
}

// ------------------------------------------------------------
// 키보드 조작
//   런처: 방향키 = 격자 이동 / Enter = 열기 / 1~9 = 즉시 열기
//         Ctrl+E = 편집 모드 / Ctrl+M = 메모
//         Esc = 편집 모드면 빠져나가고, 검색어가 있으면 지우고, 아니면 팝업을 닫음
//   편집 화면: Enter = 저장 / Esc = 취소
//   메모: Esc = 편집기 → 목록 → 런처 순으로 한 단계씩 물러남
//         N = 새 메모 / Ctrl+Enter = 저장하고 목록으로
// ------------------------------------------------------------
function onKeyDown(e) {
  if (state.screen === "editor") {
    onEditorKeyDown(e);
    return;
  }

  // 메모 화면에서는 런처용 단축키(숫자·글자)가 타이핑을 가로채면 안 됩니다
  if (state.screen === "notes" || state.screen === "note") {
    onNotesKeyDown(e);
    return;
  }

  if (e.key === "Escape") {
    // 편집 모드였다면 첫 Esc 는 편집 모드만 끕니다
    if (state.editing) {
      e.preventDefault();
      setEditing(false);
      return;
    }
    // 검색 중이었다면 첫 Esc 는 검색어만 지웁니다 (포커스는 검색창에 유지)
    if (el.search.value !== "") {
      e.preventDefault();
      el.search.value = "";
      state.filter = "";
      render();
      el.search.focus();
      return;
    }
    window.close();
    return;
  }

  // Ctrl+E = 편집 모드 토글 (한글 자판일 때의 키도 함께 받습니다)
  if (e.ctrlKey && !e.altKey && (e.key === "e" || e.key === "E" || e.key === "ㄷ")) {
    e.preventDefault();
    setEditing(!state.editing);
    return;
  }

  // Ctrl+M = 메모 열기. 맨글자 M 을 쓰지 않는 이유는 검색창이 있는 프로젝트에서
  // 검색어 첫 글자를 삼켜버리기 때문입니다.
  if (e.ctrlKey && !e.altKey && (e.key === "m" || e.key === "M" || e.key === "ㅡ")) {
    e.preventDefault();
    openNotesList();
    return;
  }

  const active = document.activeElement;

  // 그룹 이름을 고치는 중이면 아래 단축키가 타이핑을 가로채면 안 됩니다
  if (active && active.tagName === "INPUT" && active !== el.search) return;

  // 검색창 안에서의 특수 처리
  if (active === el.search) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (state.tiles.length > 0) state.tiles[0].focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (state.tiles.length > 0) state.tiles[0].click();
    }
    return;
  }

  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;

  // 숫자키 1~9 : 화면에 보이는 순서대로 즉시 열기 (편집 모드에서는 끔)
  if (plain && !state.editing && e.key >= "1" && e.key <= "9" && e.key.length === 1) {
    const idx = Number(e.key) - 1;
    if (state.tiles[idx]) {
      e.preventDefault();
      state.tiles[idx].click();
    }
    return;
  }

  // 방향키 이동
  if (e.key.indexOf("Arrow") === 0) {
    const current = document.activeElement;
    if (current && current.classList && current.classList.contains("tile")) {
      const next = neighborOf(current, e.key);
      if (next) {
        e.preventDefault();
        next.focus();
      }
      return;
    }
    // 타일에 포커스가 없으면 첫 타일로
    if (state.tiles.length > 0) {
      e.preventDefault();
      state.tiles[0].focus();
    }
    return;
  }

  // 일반 글자 입력은 검색창으로 (검색창이 보일 때만).
  // preventDefault 를 하지 않아야 누른 글자가 그대로 입력됩니다.
  if (plain && !el.searchWrap.hidden && e.key.length === 1) {
    el.search.focus();
  }
}

function onEditorKeyDown(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    closeItemEditor();
    return;
  }
  // 입력칸 안에서 Enter 는 저장 (select 는 제외 — 목록을 여닫는 데 Enter 를 씁니다)
  if (e.key === "Enter" && document.activeElement !== el.fGroup) {
    e.preventDefault();
    saveItemEditor();
  }
}

function onNotesKeyDown(e) {
  if (e.key === "Escape") {
    e.preventDefault();
    // 목록에서 걸러내기를 쓰던 중이면 먼저 검색어만 지웁니다
    if (state.screen === "notes" && el.notesFilter.value !== "") {
      el.notesFilter.value = "";
      renderNotesList("");
      el.notesFilter.focus();
      return;
    }
    goBack();
    return;
  }

  if (state.screen === "note") {
    // Ctrl+Enter = 저장하고 목록으로 (본문 안에서 Enter 는 줄바꿈 그대로)
    if (e.ctrlKey && e.key === "Enter") {
      e.preventDefault();
      goBack();
    }
    return;
  }

  // --- 여기부터는 메모 목록 화면 ---

  // N = 새 메모. 걸러내기 칸에 타이핑 중일 때는 글자 그대로 들어가야 하므로 제외합니다.
  // (Ctrl+N 은 크롬이 새 창 열기로 가로채므로 쓰지 않습니다)
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (plain && document.activeElement !== el.notesFilter &&
      (e.key === "n" || e.key === "N" || e.key === "ㅜ")) {
    e.preventDefault();
    newNote();
    return;
  }

  // 목록에서 위/아래로 메모 이동
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const cards = Array.prototype.slice.call(el.notesList.querySelectorAll(".note-card"));
    if (cards.length === 0) return;
    const at = cards.indexOf(document.activeElement);
    if (at === -1) {
      e.preventDefault();
      cards[0].focus();
      return;
    }
    const next = e.key === "ArrowDown" ? at + 1 : at - 1;
    if (next >= 0 && next < cards.length) {
      e.preventDefault();
      cards[next].focus();
    }
  }
}

// 어떤 줄(rowStart 로 시작)에서 col 열에 해당하는 타일을 고른다.
// 그 줄이 4칸을 다 채우지 못해 col 자리가 비어 있으면,
// 빈 칸으로 튀지 않도록 그 줄에 실제로 있는 마지막 항목에 붙인다.
function tileInRow(tiles, rowStart, col) {
  if (rowStart < 0 || rowStart >= tiles.length) return null;
  const lastInRow = Math.min(rowStart + COLS - 1, tiles.length - 1);
  return tiles[Math.min(rowStart + col, lastInRow)] || null;
}

// 방향키에 따른 이웃 타일 계산 (그룹 경계를 넘어서도 자연스럽게 이동)
function neighborOf(tile, key) {
  const s = Number(tile.dataset.section);
  const p = Number(tile.dataset.pos);
  const flat = Number(tile.dataset.flat);
  const col = p % COLS;
  const row = Math.floor(p / COLS);
  const tiles = state.sections[s] ? state.sections[s].tiles : [];

  // 좌우는 화면에 보이는 순서대로 한 칸씩 (그룹 경계도 그대로 통과)
  if (key === "ArrowRight") return state.tiles[flat + 1] || null;
  if (key === "ArrowLeft") return state.tiles[flat - 1] || null;

  if (key === "ArrowDown") {
    // 같은 그룹의 아랫줄 → 없으면 다음 그룹의 첫 줄
    const below = tileInRow(tiles, (row + 1) * COLS, col);
    if (below) return below;
    const next = state.sections[s + 1];
    if (!next || next.tiles.length === 0) return null;
    return tileInRow(next.tiles, 0, col);
  }

  if (key === "ArrowUp") {
    // 같은 그룹의 윗줄 → 없으면 이전 그룹의 마지막 줄
    if (row > 0) return tileInRow(tiles, (row - 1) * COLS, col);
    const prev = state.sections[s - 1];
    if (!prev || prev.tiles.length === 0) return null;
    const lastRowStart = Math.floor((prev.tiles.length - 1) / COLS) * COLS;
    return tileInRow(prev.tiles, lastRowStart, col);
  }

  return null;
}

// ------------------------------------------------------------
// 안내 메시지
//   actionLabel / onAction 을 주면 오른쪽에 행동 버튼이 하나 붙습니다
//   (삭제 되돌리기에 씁니다)
// ------------------------------------------------------------
function showToast(text, actionLabel, onAction, ms) {
  el.toastText.textContent = text;
  el.toast.hidden = false;

  // 이전 클릭 핸들러를 확실히 떼어내기 위해 버튼을 새로 갈아 끼웁니다
  const fresh = el.toastAction.cloneNode(false);
  el.toastAction.replaceWith(fresh);
  el.toastAction = fresh;

  if (actionLabel && typeof onAction === "function") {
    el.toastAction.hidden = false;
    el.toastAction.textContent = actionLabel;
    el.toastAction.addEventListener("click", function () {
      hideToast();
      onAction();
    });
  } else {
    el.toastAction.hidden = true;
  }

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms || 3200);
}

function hideToast() {
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  el.toast.hidden = true;
  el.toastAction.hidden = true;
}
