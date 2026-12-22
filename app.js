// app.js (Phan 1/2) - Auth, Cache cuc bo, API, Dieu huong 3 Tab, Tim kiem & Dai truy nguoc

const CFG = window.APP_CONFIG || {};
const LS_AUTH_KEY = (CFG.CACHE_PREFIX || "giapha_") + "auth";
const LS_DATA_KEY = (CFG.CACHE_PREFIX || "giapha_") + "payload";

const state = {
  auth: null,        // { type: "GOOGLE", id_token } | { type: "PIN", phone, pin }
  session: null,     // { ho_id, member_id, vai_tro, display_name, ... }
  directory: [],     // Danh sach toan ho
  byId: {},          // Map id -> member
  childrenMap: {},   // Map bloodParentId -> array of CHINH_TOC children
  branches: [],      // Danh sach nhanh tham khao
  defaultRootId: "",
  currentRootId: "",
  showSpouses: true,
  activeTab: "tabTree"
};

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", () => {
  registerServiceWorker();
  if (CFG.APP_TITLE) {
    document.title = CFG.APP_TITLE;
    $("loginAppTitle").textContent = CFG.APP_TITLE;
  }
  bindCoreEvents();
  bootFromCacheOrLogin();
});

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function bindCoreEvents() {
  // Mo/dong form dang nhap du phong SDT + PIN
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

  // Dong bottom sheet bang nut X hoac cham ra nen toi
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
    const val = e.target.value;
    if (val) selectRoot(val);
  });

  // Tim kiem theo ho_ten, ten_toc, id
  const searchInput = $("searchInput");
  const searchResults = $("searchResults");
  searchInput.addEventListener("input", () => renderSearchDropdown(searchInput.value));
  searchInput.addEventListener("focus", () => {
    if (searchInput.value.trim()) renderSearchDropdown(searchInput.value);
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) searchResults.classList.add("hidden");
  });

  // Tab Ca nhan: Lam moi & Dang xuat
  $("btnRefreshData").addEventListener("click", async () => {
    if (!state.auth) return;
    await syncWithServer(state.auth, state.currentRootId, { silent: false });
  });
  $("btnLogout").addEventListener("click", logout);
}

// Doc cache cuc bo truoc -> vao thang giao dien -> dong bo ngam GAS API
function bootFromCacheOrLogin() {
  const savedAuth = readJsonLS(LS_AUTH_KEY);
  const savedPayload = readJsonLS(LS_DATA_KEY);

  if (savedAuth && savedPayload && savedPayload.session && savedPayload.tree) {
    state.auth = savedAuth;
    applyServerPayload(savedPayload, savedPayload.tree.current_root_id);
    showAppScreen();
    syncWithServer(savedAuth, state.currentRootId, { silent: true });
  } else {
    showLoginScreen();
  }
}

function showLoginScreen() {
  $("appScreen").classList.add("hidden");
  $("loginScreen").classList.remove("hidden");
  $("loginError").classList.add("hidden");
  initGoogleSignIn();
}

function showAppScreen() {
  $("loginScreen").classList.add("hidden");
  $("appScreen").classList.remove("hidden");
}

// Khoi tao nut Google Identity Services (GIS)
function initGoogleSignIn(attempt = 0) {
  const container = $("googleBtnContainer");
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
      theme: "outline", size: "medium", text: "signin_with", shape: "pill", width: 280
    });
    return;
  }
  if (attempt < 25) {
    setTimeout(() => initGoogleSignIn(attempt + 1), 200);
  }
}

async function performLogin(authObj) {
  $("loginError").classList.add("hidden");
  setLoading(true, "Đang xác thực tài khoản...");
  try {
    const data = await callGasApi(buildAuthBody("login", authObj, ""));
    state.auth = authObj;
    localStorage.setItem(LS_AUTH_KEY, JSON.stringify(authObj));
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    applyServerPayload(data, data.tree.default_root_id);
    showAppScreen();
    showToast("Đăng nhập thành công");
  } catch (err) {
    $("loginError").textContent = err.message || "Đăng nhập thất bại.";
    $("loginError").classList.remove("hidden");
  } finally {
    setLoading(false);
  }
}

async function syncWithServer(authObj, rootId, { silent }) {
  if (silent) {
    $("syncBadge").classList.remove("hidden");
  } else {
    setLoading(true, "Đang đồng bộ dữ liệu mới nhất...");
  }

  try {
    const data = await callGasApi(buildAuthBody("bootstrap", authObj, rootId));
    localStorage.setItem(LS_DATA_KEY, JSON.stringify(data));
    applyServerPayload(data, rootId || data.tree.default_root_id);
    if (!silent) showToast("Đã cập nhật dữ liệu mới nhất");
  } catch (err) {
    const msg = err.message || "";
    if (msg.includes("AUTH_INVALID_TOKEN") || msg.includes("AUTH_LOCKED")) {
      showToast("Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.");
      if (!silent) logout();
    } else if (!silent) {
      showToast("Lỗi đồng bộ: " + msg);
    }
  } finally {
    $("syncBadge").classList.add("hidden");
    if (!silent) setLoading(false);
  }
}

function buildAuthBody(action, authObj, rootId) {
  const body = { action, root_id: rootId || "" };
  if (authObj.type === "GOOGLE") body.id_token = authObj.id_token;
  if (authObj.type === "PIN") {
    body.phone = authObj.phone;
    body.pin = authObj.pin;
  }
  return body;
}

async function callGasApi(payload) {
  // Gui text/plain de tranh CORS preflight OPTIONS khi goi GAS tu GitHub Pages
  const res = await fetch(CFG.GAS_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  const json = await res.json();
  if (!json || !json.ok) {
    throw new Error((json && json.error) || "Lỗi máy chủ Google Apps Script");
  }
  return json.data;
}

function logout() {
  localStorage.removeItem(LS_AUTH_KEY);
  localStorage.removeItem(LS_DATA_KEY);
  state.auth = null;
  state.session = null;
  state.directory = [];
  state.byId = {};
  state.childrenMap = {};
  if (window.google && window.google.accounts && window.google.accounts.id) {
    window.google.accounts.id.disableAutoSelect();
  }
  showLoginScreen();
}

function applyServerPayload(data, keepRootId) {
  state.session = data.session;
  const tree = data.tree || {};
  state.directory = tree.directory || [];
  state.branches = tree.branches || [];
  state.defaultRootId = tree.default_root_id || "";

  // Lap index cuc bo de cat cay 5 bac, tim kiem va ngay gio tuc thi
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
  if (member.cha_id && state.byId[member.cha_id] && state.byId[member.cha_id].loai_thanh_vien === "CHINH_TOC") {
    return member.cha_id;
  }
  if (member.me_id && state.byId[member.me_id] && state.byId[member.me_id].loai_thanh_vien === "CHINH_TOC") {
    return member.me_id;
  }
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

// Tim kiem theo ho_ten, ten_toc, id
function renderSearchDropdown(rawQuery) {
  const box = $("searchResults");
  const q = normalizeText(rawQuery);
  if (!q) {
    box.classList.add("hidden");
    return;
  }
  const matches = state.directory.filter((m) => {
    return normalizeText(m.ho_ten).includes(q) ||
           normalizeText(m.ten_toc).includes(q) ||
           normalizeText(m.id).includes(q);
  }).slice(0, 15);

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
    const sub = (m.ten_toc ? m.ten_toc + " • " : "") + "Đời " + (m.doi || "?") +
                (m.loai_thanh_vien === "DAU_RE" ? " (Dâu/Rể)" : "");
    btn.innerHTML = `<span><strong>${esc(m.ho_ten)}</strong><br><small>${esc(sub)}</small></span><small>${esc(m.id)}</small>`;
    btn.addEventListener("click", () => {
      box.classList.add("hidden");
      $("searchInput").value = "";
      if (m.loai_thanh_vien === "CHINH_TOC") {
        selectRoot(m.id);
      } else {
        openMemberDetail(m.id);
      }
    });
    box.appendChild(btn);
  });
  box.classList.remove("hidden");
}

function selectRoot(targetId) {
  let rootNode = state.byId[targetId];
  if (!rootNode) return;
  // Chan khong cho DAU_RE lam root
  if (rootNode.loai_thanh_vien === "DAU_RE") {
    const spIds = splitCsv(rootNode.vo_chong_id);
    const bloodSpouse = spIds.find((id) => state.byId[id] && state.byId[id].loai_thanh_vien === "CHINH_TOC");
    if (!bloodSpouse) {
      openMemberDetail(rootNode.id);
      return;
    }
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

// Tien ich chung
function splitCsv(val) {
  return val ? String(val).split(",").map((s) => s.trim()).filter(Boolean) : [];
}
function readJsonLS(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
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

// app.js (Phan 2/2) - Ve cay 5 bac, Da hon nhan, Chi tiet thanh vien, Ngay gio & Ca nhan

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
        // Bac 1 va Bac 2: Xep cap ben canh bang duong noi ngang dut manh
        const group = document.createElement("div");
        group.className = "pair-group";
        group.appendChild(createMemberCard(person, false, null));

        const maxDirect = 2; // Hien toi da 2 vo/chong truc tiep, nhieu hon thu gon +N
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
        // Bac 3-5: Compact Pair Card (the gop tiet kiem chieu ngang dien thoai)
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

  const avatarHtml = buildAvatarHtml(person, "");
  const deathLine = isDead ? `<span class="lotus-mark">✿ ${esc(person.ngay_mat_am || "Đã mất")}</span>` : "";

  btn.innerHTML = `
    <div class="card-top">
      ${avatarHtml}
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

// Bottom sheet chi tiet thanh vien
function openMemberDetail(memberId) {
  const m = state.byId[memberId];
  if (!m) return;

  const isDead = m.trang_thai === "Đã mất";
  const isDauRe = m.loai_thanh_vien === "DAU_RE";

  $("detailAvatar").outerHTML = buildAvatarHtml(m, "").replace('<div class="avatar-circle ', '<div id="detailAvatar" class="avatar-circle ');
  $("detailName").textContent = m.ho_ten;
  $("detailSubBadge").textContent = isDauRe
    ? (m.gioi_tinh === "Nam" ? "Rể (Ngoại tộc)" : "Dâu (Ngoại tộc)")
    : `Chính tộc • Đời ${m.doi}`;

  const actions = $("detailQuickActions");
  actions.innerHTML = "";

  // Quy tac Song/Mat: Con song moi hien nut Goi dien
  if (!isDead && m.so_dt) {
    const callA = document.createElement("a");
    callA.className = "btn-call";
    callA.href = "tel:" + m.so_dt.replace(/\s+/g, "");
    callA.textContent = "📞 Gọi " + m.so_dt;
    actions.appendChild(callA);
  }

  // Quy tac DAU_RE: An nut "Xem cay 5 doi tu nguoi nay"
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

  const rows = [
    ["Mã TV", m.id],
    ["Tên tộc", m.ten_toc || "—"],
    ["Giới tính", m.gioi_tinh || "—"],
    ["Nhánh", m.nhanh || "—"],
    ["Trạng thái", isDead ? "✿ Đã mất" : "Còn sống"]
  ];
  if (isDead) {
    rows.push(["Ngày giỗ (Âm lịch)", m.ngay_mat_am || "Không rõ ngày giỗ"]);
  }
  if (m.ngay_sinh) rows.push(["Ngày/Năm sinh", m.ngay_sinh]);

  // Khong hien truy nguoc cha/me cua nguoi DAU_RE de tranh keo nham ho ngoai
  if (!isDauRe) {
    const cha = state.byId[m.cha_id];
    const me = state.byId[m.me_id];
    if (cha) rows.push(["Cha", cha.ho_ten]);
    if (me) rows.push(["Mẹ", me.ho_ten]);
  }

  const spouses = splitCsv(m.vo_chong_id).map((id) => state.byId[id]).filter(Boolean);
  if (spouses.length > 0) {
    rows.push(["Vợ / Chồng", spouses.map((s) => s.ho_ten).join(", ")]);
  }
  if (m.ghi_chu) rows.push(["Ghi chú", m.ghi_chu]);

  $("detailInfoList").innerHTML = rows.map(([k, v]) =>
    `<div class="info-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`
  ).join("");

  $("detailSheet").classList.remove("hidden");
}

// Tab 2: Ngay gio trong pham vi dang xem
function renderAnniversaryTab() {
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
  const todayLunar = getApproxLunarToday();

  const items = deceased.map((m) => {
    const parsed = parseLunarDayMonth(m.ngay_mat_am);
    const sortKey = parsed ? (parsed.month * 100 + parsed.day) : 9999;
    const daysAway = parsed ? calcLunarDaysDiff(todayLunar, parsed) : 999;
    return { member: m, parsed, sortKey, daysAway };
  });

  items.sort((a, b) => a.sortKey - b.sortKey);

  const listEl = $("anniversaryList");
  listEl.innerHTML = "";
  if (items.length === 0) {
    listEl.innerHTML = '<p style="color:var(--text-muted);text-align:center;">Không có ngày giỗ nào trong phạm vi đang xem.</p>';
    return;
  }

  items.forEach(({ member, parsed, daysAway }) => {
    const isUpcoming = parsed && daysAway >= 0 && daysAway <= 30;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "anniv-card" + (isUpcoming ? " upcoming" : "");
    btn.innerHTML = `
      <div class="anniv-date-box">
        ${parsed ? `${esc(member.ngay_mat_am)}<br><small>ÂL</small>` : "Chưa rõ"}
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
    const parts = new Intl.DateTimeFormat("en-US", {
      calendar: "chinese", month: "numeric", day: "numeric"
    }).formatToParts(new Date());
    const m = parseInt(parts.find((p) => p.type === "month").value, 10);
    const d = parseInt(parts.find((p) => p.type === "day").value, 10);
    if (!isNaN(m) && !isNaN(d)) return { month: m, day: d };
  } catch {}
  const now = new Date();
  return { month: now.getMonth() + 1, day: now.getDate() };
}

function calcLunarDaysDiff(fromLM, targetLM) {
  const f = (fromLM.month - 1) * 30 + fromLM.day;
  const t = (targetLM.month - 1) * 30 + targetLM.day;
  let diff = t - f;
  if (diff < 0) diff += 360;
  return diff;
}

// Tab 3: Ca nhan / Thoat
function renderProfileTab() {
  const s = state.session;
  if (!s) return;

  const avatarEl = $("profileAvatar");
  if (s.avatar_url) {
    avatarEl.innerHTML = `<img src="${esc(s.avatar_url)}" alt="" />`;
  } else {
    avatarEl.textContent = getInitialLetter(s.display_name);
  }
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
}

// app.js (Bo sung Admin) - Quan ly PhanQuyen truc tiep tren Tab 3 (chi ADMIN)

state.adminPerms = [];
state.adminPermsLoaded = false;

// Mo rong renderProfileTab de tu dong dong bo khoi Phan quyen cho ADMIN
const _baseRenderProfileTab = renderProfileTab;
renderProfileTab = function () {
  _baseRenderProfileTab();
  syncAdminPermUi();
};

document.addEventListener("DOMContentLoaded", () => {
  const btnAdd = $("btnAddPerm");
  const form = $("permForm");
  const btnDel = $("btnDeletePerm");
  const emailInput = $("permEmail");

  if (btnAdd) btnAdd.addEventListener("click", () => openPermModal(null));

  if (emailInput) {
    emailInput.addEventListener("input", () => {
      if (!emailInput.value.trim()) $("permRole").value = "XEM";
    });
  }

  if (form) {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await submitPermForm();
    });
  }

  if (btnDel) {
    btnDel.addEventListener("click", async () => {
      const rowNum = Number($("permRowNum").value || 0);
      if (rowNum < 2) return;
      if (!confirm("Xác nhận xóa dòng phân quyền này khỏi hệ thống?")) return;
      await deletePermRow(rowNum);
    });
  }
});

function syncAdminPermUi() {
  const sec = $("adminPermSection");
  if (!sec) return;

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
  if (!state.auth || !listEl) return;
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
  if (!listEl) return;

  if (!state.adminPerms || state.adminPerms.length === 0) {
    listEl.innerHTML = '<small style="color:var(--text-muted)">Chưa có tài khoản phân quyền nào.</small>';
    return;
  }

  listEl.innerHTML = "";
  state.adminPerms.forEach((item) => {
    const mem = state.byId[item.member_id];
    const memLabel = mem ? `${mem.ho_ten} (${item.member_id})` : item.member_id;
    const contactLabel = item.email
      ? item.email
      : `SĐT: ${item.so_dt_du_phong} • PIN: ${item.ma_pin_du_phong}`;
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

  const sorted = state.directory.slice().sort((a, b) => (a.doi - b.doi) || a.ho_ten.localeCompare(b.ho_ten));
  sorted.forEach((m) => {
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