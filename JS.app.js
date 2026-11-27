/* ScoreBit (Scorebit.com) — Real-Time Sports Scoreboard & Secure Data Store */

// --- 1. SECURE DATA STORE & CRYPTO HELPERS ---
const STORAGE_KEY = "scorebit_datastore_v1";
const SESSION_KEY = "scorebit_session_v1";
const $ = (id) => document.getElementById(id);

async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

function generateSalt() {
  const arr = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

const DataStore = {
  data: { users: {} },
  serverConnected: false,
  async init() {
    const local = localStorage.getItem(STORAGE_KEY);
    if (local) this.data = JSON.parse(local);
    try {
      const res = await fetch("/api/store");
      if (res.ok) {
        const remote = await res.json();
        if (remote?.users) this.data = remote;
        this.serverConnected = true;
      }
    } catch { this.serverConnected = false; }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
  },
  async save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    const user = getCurrentUser();
    if (window.FirebaseBridge?.ready && user?.firebaseUid) {
      try { await window.FirebaseBridge.saveUserDoc(user.firebaseUid, user); } catch {}
    }
    if (!this.serverConnected) return;
    try {
      await fetch("/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.data)
      });
    } catch { /* fallback to localStorage if server stops */ }
  }
};

// --- 2. DREAM11-STYLE AUTHENTICATION ---
let currentUserEmail = localStorage.getItem(SESSION_KEY) || null;
let authMode = "login";
const getCurrentUser = () => (currentUserEmail ? DataStore.data.users[currentUserEmail] || null : null);

async function registerUser(name, email, password) {
  const key = email.trim().toLowerCase();
  if (DataStore.data.users[key]) throw new Error("Account already exists. Please Sign In.");
  const salt = generateSalt();
  const passwordHash = await sha256(`${salt}:${password}`);
  DataStore.data.users[key] = {
    name: name.trim() || "Player", email: key, salt, passwordHash,
    points: 1000, favorites: [], picks: {}, createdAt: new Date().toISOString()
  };
  await DataStore.save();
  currentUserEmail = key;
  localStorage.setItem(SESSION_KEY, key);
}

async function loginUser(email, password) {
  const key = email.trim().toLowerCase();
  const user = DataStore.data.users[key];
  if (!user) throw new Error("No account found with this email/mobile.");
  if ((await sha256(`${user.salt}:${password}`)) !== user.passwordHash) throw new Error("Incorrect password.");
  currentUserEmail = key;
  localStorage.setItem(SESSION_KEY, key);
}

function logoutUser() {
  currentUserEmail = null;
  localStorage.removeItem(SESSION_KEY);
  renderAccountUI();
  renderMatches();
}

// --- 3. REAL-TIME SPORTS ENGINE (LIVE SIM + ESPN PUBLIC API) ---
const state = {
  sportFilter: "all", search: "", paused: false, apiMode: false, flashedIds: new Set(),
  commentary: ["ScoreBit Match Center live across Cricket, Football, Basketball & Tennis."],
  matches: [
    {
      id: "cric-1", sport: "cricket", league: "ICC T20 Series", status: "LIVE",
      teamA: { code: "IND", name: "India", runs: 164, wickets: 3, overs: 16, balls: 2 },
      teamB: { code: "AUS", name: "Australia", runs: 158, wickets: 7, overs: 20, balls: 0 },
      note: "India chasing 159 • Live T20"
    },
    {
      id: "cric-2", sport: "cricket", league: "Premier T20 League", status: "LIVE",
      teamA: { code: "MI", name: "Mumbai", runs: 112, wickets: 2, overs: 12, balls: 4 },
      teamB: { code: "CSK", name: "Chennai", runs: 0, wickets: 0, overs: 0, balls: 0 },
      note: "1st Innings • Run Rate 8.84"
    },
    {
      id: "foot-1", sport: "football", league: "Champions League", status: "LIVE",
      teamA: { code: "RMA", name: "Real Madrid", score: 2 },
      teamB: { code: "MCI", name: "Man City", score: 1 },
      minute: 71, note: "71' • Possession 52% - 48%"
    },
    {
      id: "bask-1", sport: "basketball", league: "NBA Regular", status: "LIVE",
      teamA: { code: "LAL", name: "LA Lakers", score: 89 },
      teamB: { code: "GSW", name: "Warriors", score: 86 },
      note: "Q4 04:18 • Live Court"
    },
    {
      id: "ten-1", sport: "tennis", league: "ATP Masters 1000", status: "LIVE",
      teamA: { code: "ALC", name: "C. Alcaraz", sets: 1, games: 4, pts: "30" },
      teamB: { code: "SIN", name: "J. Sinner", sets: 1, games: 3, pts: "15" },
      note: "Set 3 • Hard Court"
    }
  ]
};

function addCommentary(msg) {
  const time = new Date().toLocaleTimeString([], { hour12: false });
  state.commentary = [`[${time}] ${msg}`, ...state.commentary].slice(0, 15);
  $("liveTicker").textContent = msg;
  $("lastUpdated").textContent = time;
}

function tickSimulation() {
  if (state.paused || state.apiMode) return;
  state.flashedIds.clear();
  for (const m of state.matches.filter(() => Math.random() > 0.35)) {
    state.flashedIds.add(m.id);
    if (m.sport === "cricket") {
      const ev = [0, 1, 1, 2, 4, 6, "W"][Math.floor(Math.random() * 7)];
      if (++m.teamA.balls >= 6) { m.teamA.overs += 1; m.teamA.balls = 0; }
      if (ev === "W") {
        m.teamA.wickets = Math.min(10, m.teamA.wickets + 1);
        addCommentary(`WICKET! ${m.teamA.name} (${m.teamA.runs}/${m.teamA.wickets})`);
      } else {
        m.teamA.runs += ev;
        if (ev >= 4) addCommentary(`${ev === 6 ? "SIX!" : "FOUR!"} ${m.teamA.name} at ${m.teamA.runs}/${m.teamA.wickets}`);
      }
      const rr = (m.teamA.runs / Math.max(0.1, m.teamA.overs + m.teamA.balls / 6)).toFixed(2);
      m.note = `CRR: ${rr} • Overs ${m.teamA.overs}.${m.teamA.balls}`;
    } else if (m.sport === "football") {
      m.minute = m.minute >= 90 ? 1 : m.minute + 1;
      if (Math.random() < 0.14) {
        const s = Math.random() < 0.5 ? m.teamA : m.teamB;
        s.score += 1;
        addCommentary(`GOAL! ${s.name} at ${m.minute}' (${m.teamA.score}-${m.teamB.score})`);
      }
      m.note = `${m.minute}' • Live Match Clock`;
    } else if (m.sport === "basketball") {
      const t = Math.random() < 0.5 ? m.teamA : m.teamB;
      const pts = Math.random() < 0.35 ? 3 : 2;
      t.score += pts;
      if (pts === 3) addCommentary(`3-POINTER! ${t.name} (${m.teamA.score}-${m.teamB.score})`);
    } else if (m.sport === "tennis") {
      const steps = ["0", "15", "30", "40"];
      const w = Math.random() < 0.5 ? m.teamA : m.teamB;
      const idx = steps.indexOf(w.pts);
      if (idx === 3) {
        w.games += 1; m.teamA.pts = "0"; m.teamB.pts = "0";
        addCommentary(`GAME ${w.name}! Set 3: ${m.teamA.games}-${m.teamB.games}`);
      } else w.pts = steps[idx + 1];
    }
  }
  renderMatches();
  renderCommentary();
}

async function fetchEspnLive() {
  const feeds = [
    { url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard", sport: "football", league: "Premier League" },
    { url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard", sport: "basketball", league: "NBA Live" }
  ];
  const fetched = [];
  for (const f of feeds) {
    try {
      const json = await (await fetch(f.url)).json();
      for (const ev of (json.events || []).slice(0, 4)) {
        const comp = ev.competitions?.[0];
        if (!comp) continue;
        const [home, away] = comp.competitors;
        fetched.push({
          id: `espn-${ev.id}`, sport: f.sport, league: f.league,
          status: ev.status?.type?.shortDetail || "LIVE",
          teamA: { code: home.team.abbreviation, name: home.team.shortDisplayName, score: Number(home.score || 0) },
          teamB: { code: away.team.abbreviation, name: away.team.shortDisplayName, score: Number(away.score || 0) },
          note: ev.status?.type?.description || "ESPN Live Feed"
        });
      }
    } catch { /* fallback handled below */ }
  }
  if (fetched.length) {
    state.matches = fetched;
    addCommentary(`Synced ${fetched.length} matches from ESPN Public API.`);
  } else addCommentary("ESPN API unreachable; keeping real-time simulation active.");
  renderMatches();
  renderCommentary();
}

// --- 4. UI RENDERING & USER ACTIONS ---
const SPORT_URLS = {
  cricket: "https://www.espncricinfo.com/live-cricket-score",
  football: "https://www.espn.com/soccer/scoreboard",
  basketball: "https://www.espn.com/nba/scoreboard",
  tennis: "https://www.espn.com/tennis/scoreboard"
};

function formatScore(m, side) {
  const t = m[side];
  if (m.sport === "cricket") return `${t.runs}/${t.wickets} (${t.overs}.${t.balls})`;
  if (m.sport === "tennis") return `${t.sets} Sets • ${t.games}G (${t.pts})`;
  return `${t.score}`;
}

function renderMatches() {
  const user = getCurrentUser();
  const q = state.search.trim().toLowerCase();
  const visible = state.matches.filter((m) =>
    (state.sportFilter === "all" || m.sport === state.sportFilter) &&
    (!q || `${m.league} ${m.teamA.name} ${m.teamB.name}`.toLowerCase().includes(q))
  );
  $("matchCount").textContent = `${visible.length} matches`;
  $("matchesGrid").innerHTML = visible.map((m) => {
    const starred = user?.favorites.includes(m.id) ? "starred" : "";
    const picked = user?.picks[m.id];
    const flash = state.flashedIds.has(m.id) ? "flash" : "";
    const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(`${m.teamA.name} vs ${m.teamB.name} live score`)}`;
    return `<article class="match-card ${flash}">
      <div class="match-top"><span class="league-tag">${m.sport} &bull; ${m.league}</span><span class="live-pill">${m.status}</span></div>
      <div class="team-row"><div class="team-name"><span class="team-badge">${m.teamA.code}</span>${m.teamA.name}</div><div class="team-score">${formatScore(m, "teamA")}</div></div>
      <div class="team-row"><div class="team-name"><span class="team-badge">${m.teamB.code}</span>${m.teamB.name}</div><div class="team-score">${formatScore(m, "teamB")}</div></div>
      <div class="match-meta"><span>${m.note || ""}</span><span><a href="${googleUrl}" target="_blank" rel="noopener noreferrer" class="small-link">Google &#8599;</a> &bull; <a href="${SPORT_URLS[m.sport] || "https://www.espn.com/"}" target="_blank" rel="noopener noreferrer" class="small-link">ESPN &#8599;</a></span></div>
      <div class="match-actions">
        <button class="pick-btn ${picked === m.teamA.code ? "selected" : ""}" onclick="pickWinner('${m.id}','${m.teamA.code}')">Pick ${m.teamA.code}</button>
        <button class="pick-btn ${picked === m.teamB.code ? "selected" : ""}" onclick="pickWinner('${m.id}','${m.teamB.code}')">Pick ${m.teamB.code}</button>
        <button class="star-btn ${starred}" onclick="toggleFavorite('${m.id}')" title="Save to Watchlist">&#9733;</button>
      </div></article>`;
  }).join("");
}

const renderCommentary = () => {
  $("commentaryList").innerHTML = state.commentary.map((c) => `<li>${c}</li>`).join("");
};

function renderAccountUI() {
  const user = getCurrentUser();
  const loggedIn = Boolean(user);
  $("loggedOutView").classList.toggle("hidden", loggedIn);
  $("loggedInView").classList.toggle("hidden", !loggedIn);
  $("authOpenBtn").textContent = loggedIn ? `${user.name} (${user.points} pts)` : "Sign In / Join";
  if (loggedIn) {
    $("userAvatar").textContent = user.name[0].toUpperCase();
    $("userName").textContent = user.name;
    $("userEmail").textContent = user.email;
    $("userPoints").textContent = user.points;
    $("favCount").textContent = user.favorites.length;
    $("pickCount").textContent = Object.keys(user.picks).length;
    $("storageMode").textContent = window.FirebaseBridge?.ready && user.firebaseUid ? "Firebase+Local" : (DataStore.serverConnected ? "Server+Local" : "Local");
  }
  const picks = user ? [...Object.entries(user.picks).map(([id, c]) => `<li><strong>Pick:</strong> ${c} (${id})</li>`), ...user.favorites.map((id) => `<li><strong>&#9733; Watchlist:</strong> ${id}</li>`)] : [];
  $("picksList").innerHTML = picks.length ? picks.join("") : `<li class="muted small">Sign in and pick a winner or star a match to save it here.</li>`;
  $("storeInspector").textContent = JSON.stringify(DataStore.data, null, 2);
}

window.pickWinner = async (matchId, teamCode) => {
  const user = getCurrentUser();
  if (!user) return $("authModal").classList.remove("hidden");
  if (!user.picks[matchId] && user.points >= 50) user.points -= 50; // 50pt Dream11 contest entry
  user.picks[matchId] = teamCode;
  await DataStore.save();
  addCommentary(`${user.name} locked ScoreBit Pick: ${teamCode} (${matchId})`);
  renderAccountUI();
  renderMatches();
};

window.toggleFavorite = async (matchId) => {
  const user = getCurrentUser();
  if (!user) return $("authModal").classList.remove("hidden");
  const idx = user.favorites.indexOf(matchId);
  idx >= 0 ? user.favorites.splice(idx, 1) : user.favorites.push(matchId);
  await DataStore.save();
  renderAccountUI();
  renderMatches();
};

// --- 5. EVENTS & STARTUP ---
$("authOpenBtn").onclick = $("sidebarSignInBtn").onclick = () => $("authModal").classList.remove("hidden");
$("closeModalBtn").onclick = () => $("authModal").classList.add("hidden");
$("logoutBtn").onclick = logoutUser;

document.querySelectorAll(".auth-tab").forEach((btn) => {
  btn.onclick = () => {
    authMode = btn.dataset.auth;
    document.querySelectorAll(".auth-tab").forEach((b) => b.classList.toggle("active", b === btn));
    $("nameField").classList.toggle("hidden", authMode === "login");
    $("authSubmitBtn").textContent = authMode === "login" ? "Sign In Securely" : "Create Secure Account";
    $("authError").classList.add("hidden");
  };
});

$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  $("authError").classList.add("hidden");
  try {
    const email = $("inputEmail").value, pass = $("inputPassword").value;
    if (authMode === "register") await registerUser($("inputName").value, email, pass);
    else await loginUser(email, pass);
    $("authModal").classList.add("hidden");
    renderAccountUI();
    renderMatches();
  } catch (err) {
    $("authError").textContent = err.message;
    $("authError").classList.remove("hidden");
  }
};

$("googleSignInBtn").onclick = async () => {
  $("authError").classList.add("hidden");
  try {
    const gUser = await window.FirebaseBridge.signInWithGoogle();
    const key = gUser.email.toLowerCase();
    const cloud = await window.FirebaseBridge.loadUserDoc(gUser.uid);
    DataStore.data.users[key] = cloud || DataStore.data.users[key] || {
      name: gUser.displayName || "Google Player", email: key, firebaseUid: gUser.uid,
      points: 1000, favorites: [], picks: {}, createdAt: new Date().toISOString()
    };
    DataStore.data.users[key].firebaseUid = gUser.uid;
    currentUserEmail = key;
    localStorage.setItem(SESSION_KEY, key);
    await DataStore.save();
    $("authModal").classList.add("hidden");
    renderAccountUI();
    renderMatches();
  } catch (err) {
    $("authError").textContent = err.message;
    $("authError").classList.remove("hidden");
  }
};

$("demoUserBtn").onclick = async () => {
  const demo = "demo@scorebit.com";
  if (!DataStore.data.users[demo]) await registerUser("Demo Captain", demo, "demo1234");
  else { currentUserEmail = demo; localStorage.setItem(SESSION_KEY, demo); }
  $("authModal").classList.add("hidden");
  renderAccountUI();
  renderMatches();
};

$("sportTabs").onclick = (e) => {
  if (!e.target.dataset.sport) return;
  state.sportFilter = e.target.dataset.sport;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === e.target));
  renderMatches();
};
$("searchInput").oninput = (e) => { state.search = e.target.value; renderMatches(); };
$("pauseBtn").onclick = (e) => { state.paused = !state.paused; e.target.textContent = state.paused ? "Resume Feed" : "Pause Feed"; };
$("modeToggleBtn").onclick = async () => {
  state.apiMode = !state.apiMode;
  $("modeLabel").textContent = state.apiMode ? "ESPN Live API" : "Live Sim";
  if (state.apiMode) await fetchEspnLive();
};
$("toggleInspectorBtn").onclick = (e) => {
  e.target.textContent = $("storeInspector").classList.toggle("hidden") ? "Show JSON" : "Hide JSON";
};

(async function startApp() {
  await DataStore.init();
  await window.FirebaseBridge?.init();
  renderMatches();
  renderCommentary();
  renderAccountUI();
  setInterval(tickSimulation, 2500);
})();
