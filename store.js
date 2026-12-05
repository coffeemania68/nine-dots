// ============================================================
// Nine Dots 데이터 저장소
//
// v1.2.0 부터 메뉴 데이터의 주인은 config.js 가 아니라
// chrome.storage.local 의 "data" 키입니다.
//
//   config.js  = 처음 한 번 부어 넣는 씨앗(기본값)
//   storage    = 실제로 화면에 뜨는 데이터. 팝업에서 편집한 결과가 여기 쌓입니다.
//
// storage.local 은 크롬 프로필마다 완전히 분리되므로, 꿈부적 프로필에서
// 타일을 지워도 쇼핑 어필 프로필에는 아무 영향이 없습니다.
// (chrome.storage.sync 는 구글 계정을 타고 동기화되어 이 분리를 깨뜨리므로 쓰지 않습니다)
//
// 저장 형식:
//   {
//     version: 2,
//     order:    ["dream-talisman", ...],          // 프로젝트 표시 순서
//     projects: { "<key>": { name, accent, groups: [ { id, title, items: [...] } ] } },
//     shared:   [ { id, icon, label, url } ]      // 공용 도구
//   }
//
// url 이 빈 문자열이면 "주소 미정"(예전의 "TODO")입니다.
// ============================================================

(function (global) {
  "use strict";

  var DATA_KEY = "data";
  var DATA_VERSION = 2;
  var DEFAULT_ACCENT = "#7C6BF0";
  var DEFAULT_ICON = "🔗";

  // id 는 드래그 정렬·삭제·되돌리기의 기준입니다. 한 번 붙으면 바뀌지 않습니다.
  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function normItem(raw) {
    raw = raw || {};
    var url = String(raw.url == null ? "" : raw.url).trim();
    // 예전 config.js 의 "TODO" 표기를 빈 주소로 흡수합니다
    if (url.toUpperCase() === "TODO") url = "";
    return {
      id: raw.id || uid("i"),
      icon: String(raw.icon || DEFAULT_ICON).slice(0, 8),
      label: String(raw.label || "").slice(0, 40),
      url: url,
    };
  }

  function normGroup(raw) {
    raw = raw || {};
    return {
      id: raw.id || uid("g"),
      title: String(raw.title || "").slice(0, 24),
      items: (Array.isArray(raw.items) ? raw.items : []).map(normItem),
    };
  }

  function normProject(raw, key) {
    raw = raw || {};
    return {
      name: String(raw.name || key || "이름 없음").slice(0, 30),
      accent: String(raw.accent || DEFAULT_ACCENT),
      groups: (Array.isArray(raw.groups) ? raw.groups : []).map(normGroup),
    };
  }

  // 저장된 값이 깨져 있어도 화면이 죽지 않도록 통째로 다시 빚어 냅니다
  function normData(raw) {
    raw = raw || {};
    var projects = {};
    var src = raw.projects && typeof raw.projects === "object" ? raw.projects : {};
    Object.keys(src).forEach(function (key) {
      projects[key] = normProject(src[key], key);
    });

    // order 는 projects 의 키와 항상 일치시켜 둡니다
    var order = Array.isArray(raw.order) ? raw.order.filter(function (k) {
      return Object.prototype.hasOwnProperty.call(projects, k);
    }) : [];
    Object.keys(projects).forEach(function (k) {
      if (order.indexOf(k) === -1) order.push(k);
    });

    return {
      version: DATA_VERSION,
      order: order,
      projects: projects,
      shared: (Array.isArray(raw.shared) ? raw.shared : []).map(normItem),
    };
  }

  // config.js 로부터 초기 데이터 만들기 (최초 실행 · 되돌리기에서 씁니다)
  function seed() {
    var src = typeof PROJECTS === "undefined" ? {} : (PROJECTS || {});
    var tools = typeof SHARED_TOOLS === "undefined" ? [] : (SHARED_TOOLS || []);
    return normData({ projects: src, order: Object.keys(src), shared: tools });
  }

  async function load() {
    var saved = {};
    try {
      saved = await chrome.storage.local.get(DATA_KEY);
    } catch (err) {
      saved = {};
    }

    if (!saved[DATA_KEY]) {
      // 최초 실행: config.js 를 그대로 옮겨 담고 바로 저장합니다.
      // 이 시점 이후로 config.js 를 고쳐도 화면에는 반영되지 않습니다
      // (설정 페이지의 "기본값으로 되돌리기" 를 눌러야 다시 부어집니다).
      var fresh = seed();
      await save(fresh);
      return fresh;
    }

    return normData(saved[DATA_KEY]);
  }

  async function save(data) {
    var value = {};
    value[DATA_KEY] = data;
    await chrome.storage.local.set(value);
  }

  // --- 조회 도우미 ---

  // groupId 가 "shared" 면 공용 도구 배열을, 아니면 그 그룹의 items 배열을 돌려줍니다.
  // 배열 자체(참조)를 주므로 push/splice 가 그대로 데이터에 반영됩니다.
  function listOf(data, projectKey, groupId) {
    if (groupId === "shared") return data.shared;
    var project = data.projects[projectKey];
    if (!project) return null;
    for (var i = 0; i < project.groups.length; i++) {
      if (project.groups[i].id === groupId) return project.groups[i].items;
    }
    return null;
  }

  // 항목 하나가 어디에 있는지 찾기 → { groupId, index, item }
  function locate(data, projectKey, itemId) {
    var project = data.projects[projectKey];
    if (project) {
      for (var g = 0; g < project.groups.length; g++) {
        var items = project.groups[g].items;
        for (var i = 0; i < items.length; i++) {
          if (items[i].id === itemId) {
            return { groupId: project.groups[g].id, index: i, item: items[i] };
          }
        }
      }
    }
    for (var s = 0; s < data.shared.length; s++) {
      if (data.shared[s].id === itemId) {
        return { groupId: "shared", index: s, item: data.shared[s] };
      }
    }
    return null;
  }

  function countItems(project) {
    var n = 0;
    (project && project.groups ? project.groups : []).forEach(function (g) {
      n += (g.items || []).length;
    });
    return n;
  }

  global.Store = {
    DATA_KEY: DATA_KEY,
    DATA_VERSION: DATA_VERSION,
    DEFAULT_ACCENT: DEFAULT_ACCENT,
    DEFAULT_ICON: DEFAULT_ICON,
    uid: uid,
    normItem: normItem,
    normGroup: normGroup,
    normProject: normProject,
    normData: normData,
    seed: seed,
    load: load,
    save: save,
    listOf: listOf,
    locate: locate,
    countItems: countItems,
  };
})(this);
