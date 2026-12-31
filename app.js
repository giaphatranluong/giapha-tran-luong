// app.js (Phan 1/2 - Ban moi) - Che do Khach an 4 cot + Dang nhap tai Tab 3 + Cache cuc bo

const CFG = window.APP_CONFIG || {};
const LS_AUTH_KEY = (CFG.CACHE_PREFIX || "giapha_") + "auth";
const LS_DATA_KEY = (CFG.CACHE_PREFIX || "giapha_") + "payload";
const LS_GUEST_KEY = (CFG.CACHE_PREFIX || "giapha_") + "guest_payload";

const state = {
  auth: null,        // null = Khach | { type: "GOOGLE", id_token } | { type: "PIN", phone, pin }
  session: null,     // { isGuest, ho_id, member_id, vai_tro, ... }
  directory: [],
  byId: {},
  childrenMap: {},
  branches: [],
  defaultRootId: "",
  currentRootId: "",
  showSpouses: true,
  activeTab: "tabTree",
  adminPerms: [],
  adminPermsLoaded: false
};

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", () => {
  registerServiceWorker();
  if (CFG.APP_TITLE) document.title = CFG.APP_TITLE;
  bindCoreEvents();
  bootApp();
});

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function bindCoreEvents() {
  // Nut chuyen nhanh sang Tab 3 de dang nhap
  $("btnGoLoginTab").addEventListener("click", () => switchTab("tabProfile"));

  // Form dang nhap du phong SDT + PIN trong Tab 3
  $("togglePinLoginBtn").addEventListener("click", () => {
    $("pinLoginForm").classList.toggle("hidden");
    $("loginError").classList.add("hidden");
  });

  $("pinLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const phone = $("pinPhone").value.trim();
    const pin = $("pinCode").value.trim();
    if (!phone || !pin) return;
    await performLogin({ type: "PIN", phone, pin });
  });

  // Chuyen 3 tab day
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Dong bottom sheet
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.close).classList.add("hidden"));
  });
  document.querySelectorAll(".sheet-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.classList.add("hidden");
    });
  });

  // Thanh ngu canh & Doi nhanh
  $("btnMyBranch").addEventListener("click", () => {
    if (state.defaultRootId) selectRoot(state.defaultRootId);
  });

  $("toggleSpouse").addEventListener("change", (e) => {
    state.showSpouses = e.target.checked;
    $("treeCanvas").classList.toggle("hide-spouses", !state.showSpouses);
  });

  $("branchSelect").addEventListener("change", (e) => {
    if (e.target.value) selectRoot(e.target.value);
  });

  // Tim kiem
  const searchInput = $("searchInput");
  const searchResults = $("searchResults");
  searchInput.addEventListener("input", () => renderSearchDropdown(searchInput.value));
  searchInput.addEventListener("focus", () => {
    if (searchInput.value.trim()) renderSearchDropdown(searchInput.value);
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) searchResults.classList.add("hidden");
  });

  // Lam moi & Dang xuat o Tab 3
  $("btnGuestRefresh").addEventListener("click", () => syncGuest(state.currentRootId, { silent: false }));
  $("btnRefreshData").addEventListener("click", async () => {
    if (state.auth) await syncAuthenticated(state.auth, state.currentRootId, { silent: false });
  });
  $("btnLogout").addEventListener("click", logout);

  // Admin: Quan ly phan quyen & Sua thanh vien (ham o Phan 2/2)
  $("btnAddPerm").addEventListener("click", () => openPermModal(null));
  $("permEmail").addEventListener("input", () => {
    if (!$("permEmail").value.trim()) $("permRole").value = "XEM";
  });
  $("permForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    await submitPermForm();
  });
  $("btnDeletePerm").addEventListener("click", async () => {
    const rowNum = Number($("permRowNum").value || 0);
    if (rowNum >= 2 && confirm("Xác nhận xóa dòng phân quyền này khỏi hệ thống?")) {
      await deletePermRow(rowNum);
    }
  });
  $("memberEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    await submitMemberEditForm();
  });
}

// Khoi dong: neu co phien da dang nhap -> doc cache & dong bo; chua dang nhap -> vao thang che do Khach
function bootApp() {
  const savedAuth = readJsonLS(LS_AUTH_KEY);
  const savedPayload = readJsonLS(LS_DATA_KEY);

  if (savedAuth && savedPayload && savedPayload.session && savedPayload.tree) {
    state.auth = savedAuth;
    applyServerPayload(savedPayload, savedPayload.tree.current_root_id);
    syncAuthenticated(savedAuth, state.currentRootId, { silent: true });
    return;
  }

  const savedGuest = readJsonLS(LS_GUEST_KEY);
  if (savedGuest && savedGuest.session && savedGuest.tree) {
    applyServerPayload(savedGuest, savedGuest.tree.current_root_id);
    syncGuest(state.currentRootId, { silent: true });
  } else {
    syncGuest("", { silent: false });
  }
}

async function syncGuest(rootId, { silent }) {
  if (silent) {
    $("syncBadge").classList.remove("hidden");
  } else {
    setLoading(true, "Đang tải cây gia phả...");
  }
  try {
    const data = await callGasApi({ action: "publicBootstrap", root_id: rootId || "" });
    localStorage.setItem(LS_GUEST_KEY, JSON.stringify(data));
    applyServerPayload(data, rootId || data.tree.default_root_id);
    if (!silent) showToast("Đã tải dữ liệu gia phả");
  } catch (err) {
    if (!silent) showToast("Lỗi tải dữ liệu: " + (err.message || err));
  } finally {
    $("syncBadge").classList.add("hidden");
    if (!silent) setLoading(false);
  }
}

async function syncAuthenticated(authObj, rootId, { silent }) {
  if (silent) {
    $("syncBadge").classList.remove("hidden");
  } else {
    setLoading(true, "Đang đồng bộ dữ liệu đầy đủ...");
  }
  try {
    const data = await callGasApi(buildAuthBody("bootstrap", authObj, rootId));
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    applyServerPayload(data, rootId || data.tree.default_root_id);
    if (!silent) showToast("Đã đồng bộ dữ liệu mới nhất");
  } catch (err) {
    const msg = err.message || "";
    if (msg.includes("AUTH_INVALID_TOKEN") || msg.includes("AUTH_LOCKED")) {
      showToast("Phiên đăng nhập hết hạn, đã chuyển về chế độ Khách.");
      logout();
    } else if (!silent) {
      showToast("Lỗi đồng bộ: " + msg);
    }
  } finally {
    $("syncBadge").classList.add("hidden");
    if (!silent) setLoading(false);
  }
}

function initGoogleSignIn(attempt = 0) {
  const container = $("googleBtnContainer");
  if (!container) return;
  if (!CFG.GOOGLE_CLIENT_ID || CFG.GOOGLE_CLIENT_ID.includes("DIEN_GOOGLE_CLIENT_ID")) {
    container.innerHTML = "<small style='color:#b91c1c'>Chưa cấu hình GOOGLE_CLIENT_ID trong config.js</small>";
    return;
  }
  if (window.google && window.google.accounts && window.google.accounts.id) {
    window.google.accounts.id.initialize({
      client_id: CFG.GOOGLE_CLIENT_ID,
      callback: async (response) => {
        if (response && response.credential) {
          await performLogin({ type: "GOOGLE", id_token: response.credential });
        }
      }
    });
    container.innerHTML = "";
    window.google.accounts.id.renderButton(container, {
      theme: "outline", size: "medium", text: "signin_with", shape: "pill", width: 220
    });
    return;
  }
  if (attempt < 25) setTimeout(() => initGoogleSignIn(attempt + 1), 200);
}

async function performLogin(authObj) {
  $("loginError").classList.add("hidden");
  setLoading(true, "Đang xác thực tài khoản...");
  try {
    const data = await callGasApi(buildAuthBody("login", authObj, ""));
    state.auth = authObj;
    state.adminPermsLoaded = false;
    localStorage.setItem(LS_AUTH_KEY, JSON.stringify(authObj));
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    applyServerPayload(data, data.tree.default_root_id);
    switchTab("tabTree");
    showToast("Đăng nhập thành công");
  } catch (err) {
    $("loginError").textContent = err.message || "Đăng nhập thất bại.";
    $("loginError").classList.remove("hidden");
  } finally {
    setLoading(false);
  }
}

async function logout() {
  localStorage.removeItem(LS_AUTH_KEY);
  localStorage.removeItem(LS_DATA_KEY);
  state.auth = null;
  state.adminPerms = [];
  state.adminPermsLoaded = false;
  if (window.google && window.google.accounts && window.google.accounts.id) {
    window.google.accounts.id.disableAutoSelect();
  }
  await syncGuest("", { silent: false });
  showToast("Đã đăng xuất về chế độ Khách");
}

function buildAuthBody(action, authObj, rootId) {
  const body = { action, root_id: rootId || "" };
  if (authObj && authObj.type === "GOOGLE") body.id_token = authObj.id_token;
  if (authObj && authObj.type === "PIN") {
    body.phone = authObj.phone;
    body.pin = authObj.pin;
  }
  return body;
}

async function callGasApi(payload) {
  const res = await fetch(CFG.GAS_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  const json = await res.json();
  if (!json || !json.ok) throw new Error((json && json.error) || "Lỗi máy chủ Google Apps Script");
  return json.data;
}

function applyServerPayload(data, keepRootId) {
  state.session = data.session || { isGuest: true, vai_tro: "GUEST" };
  const isGuest = Boolean(state.session.isGuest || !state.auth);

  $("guestNoticeBar").classList.toggle("hidden", !isGuest);
  $("btnMyBranch").textContent = isGuest ? "Về gốc họ" : "Về nhánh tôi";

  const tree = data.tree || {};
  state.directory = tree.directory || [];
  state.branches = tree.branches || [];
  state.defaultRootId = tree.default_root_id || "";

  state.byId = {};
  state.directory.forEach((m) => { state.byId[m.id] = m; });

  state.childrenMap = {};
  state.directory.forEach((m) => {
    if (m.loai_thanh_vien !== "CHINH_TOC") return;
    const pid = getBloodParentId(m);
    if (pid) {
      if (!state.childrenMap[pid]) state.childrenMap[pid] = [];
      state.childrenMap[pid].push(m);
    }
  });
  Object.keys(state.childrenMap).forEach((pid) => {
    state.childrenMap[pid].sort((a, b) => (a.thu_tu_con || 999) - (b.thu_tu_con || 999));
  });

  populateBranchSelect();
  const targetRoot = (keepRootId && state.byId[keepRootId]) ? keepRootId : (tree.current_root_id || state.defaultRootId);
  selectRoot(targetRoot);
  renderProfileTab();
}

function getBloodParentId(member) {
  if (!member || member.loai_thanh_vien !== "CHINH_TOC") return "";
  if (member.cha_id && state.byId[member.cha_id] && state.byId[member.cha_id].loai_thanh_vien === "CHINH_TOC") return member.cha_id;
  if (member.me_id && state.byId[member.me_id] && state.byId[member.me_id].loai_thanh_vien === "CHINH_TOC") return member.me_id;
  return "";
}

function populateBranchSelect() {
  const sel = $("branchSelect");
  sel.innerHTML = '<option value="">-- Chọn nhánh tham khảo --</option>';
  state.branches.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.root_id;
    opt.textContent = b.label;
    sel.appendChild(opt);
  });
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("hidden", p.id !== tabId);
    p.classList.toggle("active", p.id === tabId);
  });
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabId);
  });
  if (tabId === "tabAnniversary") renderAnniversaryTab();
  if (tabId === "tabProfile") renderProfileTab();
}

function renderSearchDropdown(rawQuery) {
  const box = $("searchResults");
  const q = normalizeText(rawQuery);
  if (!q) { box.classList.add("hidden"); return; }

  const matches = state.directory.filter((m) =>
    normalizeText(m.ho_ten).includes(q) || normalizeText(m.ten_toc).includes(q) || normalizeText(m.id).includes(q)
  ).slice(0, 15);

  if (matches.length === 0) {
    box.innerHTML = '<div class="search-item"><small>Không tìm thấy thành viên nào</small></div>';
    box.classList.remove("hidden");
    return;
  }

  box.innerHTML = "";
  matches.forEach((m) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "search-item";
    const sub = (m.ten_toc ? m.ten_toc + " • " : "") + "Đời " + (m.doi || "?") + (m.loai_thanh_vien === "DAU_RE" ? " (Dâu/Rể)" : "");
    btn.innerHTML = `<span><strong>${esc(m.ho_ten)}</strong><br><small>${esc(sub)}</small></span><small>${esc(m.id)}</small>`;
    btn.addEventListener("click", () => {
      box.classList.add("hidden");
      $("searchInput").value = "";
      if (m.loai_thanh_vien === "CHINH_TOC") selectRoot(m.id);
      else openMemberDetail(m.id);
    });
    box.appendChild(btn);
  });
  box.classList.remove("hidden");
}

function selectRoot(targetId) {
  let rootNode = state.byId[targetId];
  if (!rootNode) return;
  if (rootNode.loai_thanh_vien === "DAU_RE") {
    const spIds = splitCsv(rootNode.vo_chong_id);
    const bloodSpouse = spIds.find((id) => state.byId[id] && state.byId[id].loai_thanh_vien === "CHINH_TOC");
    if (!bloodSpouse) { openMemberDetail(rootNode.id); return; }
    rootNode = state.byId[bloodSpouse];
  }
  state.currentRootId = rootNode.id;
  $("contextTitle").textContent = (rootNode.ten_toc || rootNode.ho_ten) + " (Đời " + rootNode.doi + ")";
  renderBreadcrumb(rootNode.id);
  renderTree5Levels(rootNode.id);
  if (state.activeTab === "tabAnniversary") renderAnniversaryTab();
}

function renderBreadcrumb(rootId) {
  const bar = $("breadcrumbBar");
  const chain = [];
  const visited = {};
  let currId = rootId;

  while (currId && state.byId[currId] && !visited[currId]) {
    visited[currId] = true;
    const node = state.byId[currId];
    const pid = getBloodParentId(node);
    const sibs = pid ? (state.childrenMap[pid] || []) : [];
    chain.unshift({ node, siblings: sibs });
    currId = pid;
  }

  bar.innerHTML = "";
  chain.forEach((item, idx) => {
    if (idx > 0) {
      const sep = document.createElement("span");
      sep.className = "crumb-sep";
      sep.textContent = "›";
      bar.appendChild(sep);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "crumb-btn" + (item.node.id === rootId ? " current" : "");
    btn.textContent = item.node.ten_toc || item.node.ho_ten;
    btn.addEventListener("click", () => openAncestorMenu(item.node, item.siblings));
    bar.appendChild(btn);
  });
  bar.parentElement.scrollLeft = bar.parentElement.scrollWidth;
}

function openAncestorMenu(node, siblings) {
  $("ancestorSheetTitle").textContent = (node.ten_toc ? node.ten_toc + " — " : "") + node.ho_ten + " (Đời " + node.doi + ")";
  const jumpBtn = $("btnJumpToAncestor");
  jumpBtn.textContent = "Xem cây 5 đời từ " + (node.ten_toc || node.ho_ten);
  jumpBtn.onclick = () => {
    $("ancestorSheet").classList.add("hidden");
    selectRoot(node.id);
  };

  const list = $("ancestorSiblingsList");
  list.innerHTML = "";
  if (!siblings || siblings.length <= 1) {
    list.innerHTML = '<small style="color:var(--text-muted)">Không có anh/em ruột ghi nhận cùng cha/mẹ.</small>';
  } else {
    siblings.forEach((sib) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sibling-btn" + (sib.id === node.id ? " is-current" : "");
      btn.innerHTML = `<span>${esc(sib.ho_ten)} ${sib.ten_toc ? "(" + esc(sib.ten_toc) + ")" : ""}</span><small>${sib.id === node.id ? "Đang chọn" : "Rẽ ngang →"}</small>`;
      btn.addEventListener("click", () => {
        $("ancestorSheet").classList.add("hidden");
        selectRoot(sib.id);
      });
      list.appendChild(btn);
    });
  }
  $("ancestorSheet").classList.remove("hidden");
}

function splitCsv(val) { return val ? String(val).split(",").map((s) => s.trim()).filter(Boolean) : []; }
function readJsonLS(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function setLoading(show, text) {
  if (text) $("loadingText").textContent = text;
  $("globalLoading").classList.toggle("hidden", !show);
}
function showToast(msg) {
  const el = $("toastBar");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
}
function esc(str) {
  return String(str || "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}
function normalizeText(str) {
  return String(str || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

// app.js (Phan 2/2 - Ban moi) - Cay 5 bac, Che do Khach, Sua thanh vien & Quan ly PhanQuyen

function getTreeWindow(rootId) {
  const levels = [];
  const inTree = {};
  if (!rootId || !state.byId[rootId]) return { levels, inTree };

  levels.push([rootId]);
  inTree[rootId] = true;

  for (let depth = 1; depth < 5; depth++) {
    const prev = levels[depth - 1];
    const next = [];
    prev.forEach((pid) => {
      (state.childrenMap[pid] || []).forEach((kid) => {
        if (!inTree[kid.id]) {
          inTree[kid.id] = true;
          next.push(kid.id);
        }
      });
    });
    if (next.length === 0) break;
    levels.push(next);
  }
  return { levels, inTree };
}

function renderTree5Levels(rootId) {
  const canvas = $("treeCanvas");
  canvas.innerHTML = "";
  canvas.classList.toggle("hide-spouses", !state.showSpouses);

  const { levels } = getTreeWindow(rootId);
  if (levels.length === 0) {
    canvas.innerHTML = "<p>Không có dữ liệu nhánh này.</p>";
    return;
  }

  levels.forEach((ids, idx) => {
    const row = document.createElement("div");
    row.className = "level-row";

    const firstPerson = state.byId[ids[0]];
    const header = document.createElement("div");
    header.className = "level-header";
    header.textContent = `Bậc ${idx + 1} • Đời ${firstPerson ? firstPerson.doi : "?"} (${ids.length} người)`;
    row.appendChild(header);

    const cardsWrap = document.createElement("div");
    cardsWrap.className = "level-cards";

    ids.forEach((id) => {
      const person = state.byId[id];
      if (!person) return;
      const spouses = splitCsv(person.vo_chong_id).map((sid) => state.byId[sid]).filter(Boolean);

      if (idx <= 1) {
        const group = document.createElement("div");
        group.className = "pair-group";
        group.appendChild(createMemberCard(person, false, null));

        const maxDirect = 2;
        spouses.slice(0, maxDirect).forEach((sp) => {
          const conn = document.createElement("div");
          conn.className = "spouse-connector";
          group.appendChild(conn);
          group.appendChild(createMemberCard(sp, true, person));
        });

        if (spouses.length > maxDirect) {
          const extraWrap = document.createElement("div");
          extraWrap.className = "pair-group hidden";
          spouses.slice(maxDirect).forEach((sp) => {
            const conn = document.createElement("div");
            conn.className = "spouse-connector";
            extraWrap.appendChild(conn);
            extraWrap.appendChild(createMemberCard(sp, true, person));
          });
          const moreBtn = document.createElement("button");
          moreBtn.type = "button";
          moreBtn.className = "spouse-more-btn";
          moreBtn.textContent = `+${spouses.length - maxDirect}`;
          moreBtn.addEventListener("click", () => {
            extraWrap.classList.remove("hidden");
            moreBtn.classList.add("hidden");
          });
          group.appendChild(moreBtn);
          group.appendChild(extraWrap);
        }
        cardsWrap.appendChild(group);
      } else {
        cardsWrap.appendChild(createCompactCard(person, spouses));
      }
    });

    row.appendChild(cardsWrap);
    canvas.appendChild(row);
  });
}

function createMemberCard(person, isSpouse, partner) {
  const isDead = person.trang_thai === "Đã mất";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "member-card" + (isSpouse ? " is-spouse" : "") + (isDead ? " is-deceased" : "");

  let roleLabel = "";
  if (isSpouse) {
    roleLabel = person.gioi_tinh === "Nam" ? "Chồng" : "Vợ";
    if (partner && partner.doi <= 2) roleLabel = person.gioi_tinh === "Nam" ? "Ông" : "Bà";
  }

  const deathLine = isDead ? `<span class="lotus-mark">✿ ${esc(person.ngay_mat_am || "Đã mất")}</span>` : "";

  btn.innerHTML = `
    <div class="card-top">
      ${buildAvatarHtml(person, "")}
      <div class="card-title-wrap">
        <div class="card-name">${esc(person.ho_ten)}</div>
        ${person.ten_toc ? `<div class="card-toc">${esc(person.ten_toc)}</div>` : ""}
      </div>
    </div>
    <div class="card-meta">
      <span>${isSpouse ? `<span class="badge-role">${roleLabel}</span>` : `Đời ${esc(person.doi)}`}</span>
      ${deathLine}
    </div>
  `;
  btn.addEventListener("click", () => openMemberDetail(person.id));
  return btn;
}

function createCompactCard(person, spouses) {
  const isDead = person.trang_thai === "Đã mất";
  const card = document.createElement("div");
  card.className = "member-card card-compact" + (isDead ? " is-deceased" : "");

  const mainBtn = document.createElement("button");
  mainBtn.type = "button";
  mainBtn.style.cssText = "text-align:left;width:100%;display:flex;flex-direction:column;gap:5px;";
  mainBtn.innerHTML = `
    <div class="card-top">
      ${buildAvatarHtml(person, "")}
      <div class="card-title-wrap">
        <div class="card-name">${esc(person.ho_ten)}</div>
        ${person.ten_toc ? `<div class="card-toc">${esc(person.ten_toc)}</div>` : ""}
      </div>
    </div>
    <div class="card-meta">
      <span>Đời ${esc(person.doi)}</span>
      ${isDead ? `<span class="lotus-mark">✿ ${esc(person.ngay_mat_am || "Đã mất")}</span>` : ""}
    </div>
  `;
  mainBtn.addEventListener("click", () => openMemberDetail(person.id));
  card.appendChild(mainBtn);

  if (spouses.length > 0) {
    const spBox = document.createElement("div");
    spBox.className = "compact-spouses";
    spouses.forEach((sp) => {
      const spDead = sp.trang_thai === "Đã mất";
      const spBtn = document.createElement("button");
      spBtn.type = "button";
      spBtn.className = "compact-spouse-row" + (spDead ? " is-deceased" : "");
      const role = sp.gioi_tinh === "Nam" ? "Chồng" : "Vợ";
      spBtn.innerHTML = `
        ${buildAvatarHtml(sp, "sm")}
        <span style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          ${role}: ${esc(sp.ho_ten)} ${spDead ? "✿" : ""}
        </span>
      `;
      spBtn.addEventListener("click", () => openMemberDetail(sp.id));
      spBox.appendChild(spBtn);
    });
    card.appendChild(spBox);
  }
  return card;
}

function buildAvatarHtml(person, sizeClass) {
  const initial = getInitialLetter(person.ho_ten);
  if (person.anh_drive_id) {
    const imgUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(person.anh_drive_id)}&sz=w120`;
    return `<div class="avatar-circle ${sizeClass}"><img src="${imgUrl}" alt="" onerror="this.parentNode.textContent='${esc(initial)}'" /></div>`;
  }
  return `<div class="avatar-circle ${sizeClass}">${esc(initial)}</div>`;
}

function getInitialLetter(fullName) {
  const parts = String(fullName || "?").trim().split(/\s+/);
  return (parts[parts.length - 1] || "?").charAt(0).toUpperCase();
}

// Chi tiet thanh vien (An 4 cot khi la Khach; Hien nut Sua cho ADMIN)
function openMemberDetail(memberId) {
  const m = state.byId[memberId];
  if (!m) return;

  const isGuest = Boolean(!state.auth || (state.session && state.session.isGuest));
  const isAdmin = Boolean(!isGuest && state.session && state.session.vai_tro === "ADMIN");
  const isDead = m.trang_thai === "Đã mất";
  const isDauRe = m.loai_thanh_vien === "DAU_RE";

  $("detailAvatar").outerHTML = buildAvatarHtml(m, "").replace('<div class="avatar-circle ', '<div id="detailAvatar" class="avatar-circle ');
  $("detailName").textContent = m.ho_ten;
  $("detailSubBadge").textContent = isDauRe
    ? (m.gioi_tinh === "Nam" ? "Rể (Ngoại tộc)" : "Dâu (Ngoại tộc)")
    : `Chính tộc • Đời ${m.doi}`;

  const actions = $("detailQuickActions");
  actions.innerHTML = "";

  if (!isGuest && !isDead && m.so_dt) {
    const callA = document.createElement("a");
    callA.className = "btn-call";
    callA.href = "tel:" + m.so_dt.replace(/\s+/g, "");
    callA.textContent = "📞 Gọi " + m.so_dt;
    actions.appendChild(callA);
  }

  if (!isDauRe && m.id !== state.currentRootId) {
    const treeBtn = document.createElement("button");
    treeBtn.type = "button";
    treeBtn.className = "btn-primary";
    treeBtn.textContent = "Xem cây 5 đời từ người này";
    treeBtn.addEventListener("click", () => {
      $("detailSheet").classList.add("hidden");
      selectRoot(m.id);
    });
    actions.appendChild(treeBtn);
  }

  if (isAdmin) {
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn-edit";
    editBtn.textContent = "✎ Chỉnh sửa";
    editBtn.addEventListener("click", () => {
      $("detailSheet").classList.add("hidden");
      openMemberEditModal(m.id);
    });
    actions.appendChild(editBtn);
  }

  const rows = [
    ["Mã TV", m.id],
    ["Tên tộc", m.ten_toc || "—"],
    ["Giới tính", m.gioi_tinh || "—"],
    ["Nhánh", m.nhanh || "—"],
    ["Trạng thái", isDead ? "✿ Đã mất" : "Còn sống"]
  ];

  if (isGuest) {
    rows.push(["Ngày/Năm sinh", "🔒 Đăng nhập để xem"]);
    if (isDead) rows.push(["Ngày giỗ (Âm lịch)", "🔒 Đăng nhập để xem"]);
    else rows.push(["Số điện thoại", "🔒 Đăng nhập để xem"]);
  } else {
    if (isDead) rows.push(["Ngày giỗ (Âm lịch)", m.ngay_mat_am || "Không rõ ngày giỗ"]);
    if (m.ngay_sinh) rows.push(["Ngày/Năm sinh", m.ngay_sinh]);
    if (!isDead && m.so_dt) rows.push(["Số điện thoại", m.so_dt]);
  }

  if (!isDauRe) {
    const cha = state.byId[m.cha_id];
    const me = state.byId[m.me_id];
    if (cha) rows.push(["Cha", cha.ho_ten]);
    if (me) rows.push(["Mẹ", me.ho_ten]);
  }

  const spouses = splitCsv(m.vo_chong_id).map((id) => state.byId[id]).filter(Boolean);
  if (spouses.length > 0) rows.push(["Vợ / Chồng", spouses.map((s) => s.ho_ten).join(", ")]);
  if (m.ghi_chu) rows.push(["Ghi chú", m.ghi_chu]);

  $("detailInfoList").innerHTML = rows.map(([k, v]) =>
    `<div class="info-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`
  ).join("");

  $("detailSheet").classList.remove("hidden");
}

function openMemberEditModal(memberId) {
  const m = state.byId[memberId];
  if (!m) return;
  $("memberEditTitle").textContent = "Sửa: " + m.ho_ten + " (" + m.id + ")";
  $("editMemberId").value = m.id;
  $("editHoTen").value = m.ho_ten || "";
  $("editTenToc").value = m.ten_toc || "";
  $("editGioiTinh").value = m.gioi_tinh === "Nữ" ? "Nữ" : "Nam";
  $("editDoi").value = m.doi || "";
  $("editNhanh").value = m.nhanh || "";
  $("editTrangThai").value = m.trang_thai === "Đã mất" ? "Đã mất" : "Còn sống";
  $("editThuTuCon").value = m.thu_tu_con && m.thu_tu_con < 999 ? m.thu_tu_con : "";
  $("editNgaySinh").value = m.ngay_sinh || "";
  $("editNgayMatAm").value = m.ngay_mat_am || "";
  $("editSoDt").value = m.so_dt || "";
  $("editAnhDriveId").value = m.anh_drive_id || "";
  $("editGhiChu").value = m.ghi_chu || "";
  $("editLoaiTv").value = m.loai_thanh_vien === "DAU_RE" ? "DAU_RE" : "CHINH_TOC";
  $("editChaId").value = m.cha_id || "";
  $("editMeId").value = m.me_id || "";
  $("editVoChongId").value = m.vo_chong_id || "";
  $("memberEditSheet").classList.remove("hidden");
}

async function submitMemberEditForm() {
  const payload = buildAuthBody("updateMember", state.auth, state.currentRootId);
  payload.current_root_id = state.currentRootId;
  payload.id = $("editMemberId").value.trim();
  payload.ho_ten = $("editHoTen").value.trim();
  payload.ten_toc = $("editTenToc").value.trim();
  payload.gioi_tinh = $("editGioiTinh").value;
  payload.doi = $("editDoi").value.trim();
  payload.nhanh = $("editNhanh").value.trim();
  payload.trang_thai = $("editTrangThai").value;
  payload.thu_tu_con = $("editThuTuCon").value.trim();
  payload.ngay_sinh = $("editNgaySinh").value.trim();
  payload.ngay_mat_am = $("editNgayMatAm").value.trim();
  payload.so_dt = $("editSoDt").value.trim();
  payload.anh_drive_id = $("editAnhDriveId").value.trim();
  payload.ghi_chu = $("editGhiChu").value.trim();
  payload.loai_thanh_vien = $("editLoaiTv").value;
  payload.cha_id = $("editChaId").value.trim();
  payload.me_id = $("editMeId").value.trim();
  payload.vo_chong_id = $("editVoChongId").value.trim();

  setLoading(true, "Đang lưu thông tin lên Sheet...");
  try {
    const res = await callGasApi(payload);
    const fullPayload = { session: state.session, tree: res.tree };
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(fullPayload));
    applyServerPayload(fullPayload, state.currentRootId);
    $("memberEditSheet").classList.add("hidden");
    showToast("Đã cập nhật thông tin thành viên");
  } catch (err) {
    alert(err.message || "Không thể lưu thay đổi.");
  } finally {
    setLoading(false);
  }
}

// Tab 2: Ngay gio
function renderAnniversaryTab() {
  const isGuest = Boolean(!state.auth || (state.session && state.session.isGuest));
  const root = state.byId[state.currentRootId];
  $("anniversaryScopeDesc").textContent = root
    ? `Phạm vi từ: ${root.ten_toc || root.ho_ten} (Đời ${root.doi}) — Sắp xếp theo tháng âm lịch`
    : "Sắp xếp theo tháng âm lịch";

  const { levels } = getTreeWindow(state.currentRootId);
  const scopeSet = {};
  levels.flat().forEach((id) => {
    const p = state.byId[id];
    if (!p) return;
    scopeSet[p.id] = p;
    splitCsv(p.vo_chong_id).forEach((sid) => {
      if (state.byId[sid]) scopeSet[sid] = state.byId[sid];
    });
  });

  const deceased = Object.values(scopeSet).filter((m) => m.trang_thai === "Đã mất");
  const listEl = $("anniversaryList");
  listEl.innerHTML = "";

  if (isGuest) {
    const box = document.createElement("div");
    box.className = "guest-anniv-box";
    box.innerHTML = `
      <p style="margin:0 0 8px;">Chế độ <strong>Khách</strong> đang ẩn chi tiết ngày giỗ âm lịch.</p>
      <button type="button" class="btn-primary" id="btnAnnivGoLogin">Đăng nhập tại Tab Cá nhân để xem ngày giỗ</button>
    `;
    listEl.appendChild(box);
    box.querySelector("#btnAnnivGoLogin").addEventListener("click", () => switchTab("tabProfile"));
  }

  if (deceased.length === 0) {
    listEl.innerHTML += '<p style="color:var(--text-muted);text-align:center;">Không có thành viên đã mất trong phạm vi đang xem.</p>';
    return;
  }

  const todayLunar = getApproxLunarToday();
  const items = deceased.map((m) => {
    const parsed = isGuest ? null : parseLunarDayMonth(m.ngay_mat_am);
    const sortKey = parsed ? (parsed.month * 100 + parsed.day) : 9999;
    const daysAway = parsed ? calcLunarDaysDiff(todayLunar, parsed) : 999;
    return { member: m, parsed, sortKey, daysAway };
  });
  items.sort((a, b) => a.sortKey - b.sortKey);

  items.forEach(({ member, parsed, daysAway }) => {
    const isUpcoming = !isGuest && parsed && daysAway >= 0 && daysAway <= 30;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "anniv-card" + (isUpcoming ? " upcoming" : "");
    btn.innerHTML = `
      <div class="anniv-date-box">
        ${isGuest ? "🔒 Ẩn" : (parsed ? `${esc(member.ngay_mat_am)}<br><small>ÂL</small>` : "Chưa rõ")}
      </div>
      <div style="flex:1;min-width:0;">
        <strong>${esc(member.ho_ten)}</strong> ${member.ten_toc ? `(${esc(member.ten_toc)})` : ""}
        <div style="font-size:12.5px;color:var(--text-muted);">
          Đời ${esc(member.doi)} • ${member.loai_thanh_vien === "DAU_RE" ? "Dâu/Rể" : "Chính tộc"}
          ${isUpcoming ? `<strong style="color:var(--primary);margin-left:6px;">• ${daysAway === 0 ? "Hôm nay!" : `Còn ~${daysAway} ngày`}</strong>` : ""}
        </div>
      </div>
    `;
    btn.addEventListener("click", () => openMemberDetail(member.id));
    listEl.appendChild(btn);
  });
}

function parseLunarDayMonth(str) {
  if (!str) return null;
  const match = String(str).trim().match(/^(\d{1,2})\s*[\/\-]\s*(\d{1,2})/);
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { day, month };
}

function getApproxLunarToday() {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { calendar: "chinese", month: "numeric", day: "numeric" }).formatToParts(new Date());
    const m = parseInt(parts.find((p) => p.type === "month").value, 10);
    const d = parseInt(parts.find((p) => p.type === "day").value, 10);
    if (!isNaN(m) && !isNaN(d)) return { month: m, day: d };
  } catch {}
  const now = new Date();
  return { month: now.getMonth() + 1, day: now.getDate() };
}

function calcLunarDaysDiff(fromLM, targetLM) {
  let diff = ((targetLM.month - 1) * 30 + targetLM.day) - ((fromLM.month - 1) * 30 + fromLM.day);
  if (diff < 0) diff += 360;
  return diff;
}

// Tab 3: Ca nhan / Dang nhap / Quan tri
function renderProfileTab() {
  const s = state.session;
  const isGuest = Boolean(!state.auth || !s || s.isGuest);

  $("guestLoginCard").classList.toggle("hidden", !isGuest);
  $("loggedInProfileCard").classList.toggle("hidden", isGuest);

  if (isGuest) {
    $("adminPermSection").classList.add("hidden");
    initGoogleSignIn();
    return;
  }

  const avatarEl = $("profileAvatar");
  if (s.avatar_url) avatarEl.innerHTML = `<img src="${esc(s.avatar_url)}" alt="" />`;
  else avatarEl.textContent = getInitialLetter(s.display_name);

  $("profileName").textContent = s.display_name || s.member_id;
  $("profileMeta").textContent = `Quyền: ${s.vai_tro} • ${s.authType === "GOOGLE" ? "Google OAuth" : "SĐT + PIN dự phòng"}`;

  const rows = [
    ["Mã dòng họ", s.ho_id],
    ["Mã thành viên", s.member_id],
    ["Tên tộc / Đời", (s.self_ten_toc || "—") + (s.self_doi ? ` (Đời ${s.self_doi})` : "")],
    ["Email đăng nhập", s.email || "Không dùng (Tài khoản PIN)"]
  ];
  $("profileDetails").innerHTML = rows.map(([k, v]) =>
    `<div class="info-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`
  ).join("");

  syncAdminPermUi();
}

// Quan ly PhanQuyen cho ADMIN trong Tab 3
function syncAdminPermUi() {
  const sec = $("adminPermSection");
  if (!state.session || state.session.vai_tro !== "ADMIN") {
    sec.classList.add("hidden");
    state.adminPerms = [];
    state.adminPermsLoaded = false;
    return;
  }
  sec.classList.remove("hidden");
  if (state.activeTab === "tabProfile" && !state.adminPermsLoaded) {
    loadAdminPermissions();
  }
}

async function loadAdminPermissions() {
  const listEl = $("adminPermList");
  listEl.innerHTML = '<small style="color:var(--text-muted)">Đang tải danh sách phân quyền...</small>';
  try {
    const data = await callGasApi(buildAuthBody("listPermissions", state.auth, ""));
    state.adminPerms = data.items || [];
    state.adminPermsLoaded = true;
    renderAdminPermList();
  } catch (err) {
    listEl.innerHTML = `<div class="alert-error">${esc(err.message || "Không tải được phân quyền")}</div>`;
  }
}

function renderAdminPermList() {
  const listEl = $("adminPermList");
  if (!state.adminPerms || state.adminPerms.length === 0) {
    listEl.innerHTML = '<small style="color:var(--text-muted)">Chưa có tài khoản phân quyền nào.</small>';
    return;
  }
  listEl.innerHTML = "";
  state.adminPerms.forEach((item) => {
    const mem = state.byId[item.member_id];
    const memLabel = mem ? `${mem.ho_ten} (${item.member_id})` : item.member_id;
    const contactLabel = item.email ? item.email : `SĐT: ${item.so_dt_du_phong} • PIN: ${item.ma_pin_du_phong}`;
    const isLocked = item.trang_thai_tk === "KHOA";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "perm-item" + (isLocked ? " is-locked" : "");
    btn.innerHTML = `
      <div class="perm-item-top">
        <strong>${esc(memLabel)}</strong>
        <div class="perm-badges">
          <span class="perm-badge ${item.vai_tro === "ADMIN" ? "admin" : ""}">${esc(item.vai_tro)}</span>
          ${isLocked ? '<span class="perm-badge locked">KHÓA</span>' : ""}
        </div>
      </div>
      <small style="color:var(--text-muted)">${esc(contactLabel)}</small>
      ${item.ghi_chu ? `<small style="color:var(--text-muted)">Ghi chú: ${esc(item.ghi_chu)}</small>` : ""}
    `;
    btn.addEventListener("click", () => openPermModal(item));
    listEl.appendChild(btn);
  });
}

function openPermModal(item) {
  const sel = $("permMemberSelect");
  sel.innerHTML = '<option value="">-- Chọn thành viên --</option>';
  state.directory.slice().sort((a, b) => (a.doi - b.doi) || a.ho_ten.localeCompare(b.ho_ten)).forEach((m) => {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = `Đời ${m.doi || "?"} - ${m.ho_ten} (${m.id})${m.loai_thanh_vien === "DAU_RE" ? " [Dâu/Rể]" : ""}`;
    sel.appendChild(opt);
  });

  if (item) {
    $("permSheetTitle").textContent = "Sửa phân quyền";
    $("permRowNum").value = item._rowNum || 0;
    sel.value = item.member_id || "";
    $("permEmail").value = item.email || "";
    $("permPhone").value = item.so_dt_du_phong || "";
    $("permPin").value = item.ma_pin_du_phong || "";
    $("permRole").value = item.vai_tro === "ADMIN" ? "ADMIN" : "XEM";
    $("permStatus").value = item.trang_thai_tk === "KHOA" ? "KHOA" : "HOAT_DONG";
    $("permNote").value = item.ghi_chu || "";
    $("btnDeletePerm").classList.remove("hidden");
  } else {
    $("permSheetTitle").textContent = "Thêm tài khoản mới";
    $("permRowNum").value = 0;
    sel.value = "";
    $("permEmail").value = "";
    $("permPhone").value = "";
    $("permPin").value = "";
    $("permRole").value = "XEM";
    $("permStatus").value = "HOAT_DONG";
    $("permNote").value = "";
    $("btnDeletePerm").classList.add("hidden");
  }
  $("permSheet").classList.remove("hidden");
}

async function submitPermForm() {
  const payload = buildAuthBody("savePermission", state.auth, "");
  payload.row_num = Number($("permRowNum").value || 0);
  payload.member_id = $("permMemberSelect").value.trim();
  payload.email = $("permEmail").value.trim().toLowerCase();
  payload.so_dt_du_phong = $("permPhone").value.trim();
  payload.ma_pin_du_phong = $("permPin").value.trim();
  payload.vai_tro = payload.email ? $("permRole").value : "XEM";
  payload.trang_thai_tk = $("permStatus").value;
  payload.ghi_chu = $("permNote").value.trim();

  setLoading(true, "Đang lưu phân quyền vào Sheet...");
  try {
    const data = await callGasApi(payload);
    state.adminPerms = data.items || [];
    state.adminPermsLoaded = true;
    renderAdminPermList();
    $("permSheet").classList.add("hidden");
    showToast("Đã lưu phân quyền");
  } catch (err) {
    alert(err.message || "Không thể lưu phân quyền.");
  } finally {
    setLoading(false);
  }
}

async function deletePermRow(rowNum) {
  const payload = buildAuthBody("deletePermission", state.auth, "");
  payload.row_num = rowNum;
  setLoading(true, "Đang xóa tài khoản...");
  try {
    const data = await callGasApi(payload);
    state.adminPerms = data.items || [];
    state.adminPermsLoaded = true;
    renderAdminPermList();
    $("permSheet").classList.add("hidden");
    showToast("Đã xóa tài khoản phân quyền");
  } catch (err) {
    alert(err.message || "Không thể xóa tài khoản.");
  } finally {
    setLoading(false);
  }
}
