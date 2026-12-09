/// <reference path="./kino.d.ts" />
// Movp-Yxhel — plugin Kino delgado (QuickJS, módulo ES único, sin `require`, sin red al cargar, sin secretos).
// La implementación (MoviePlus 17.5 firmado, catálogo, tokens, sesión, claves) vive en TU servidor (laptop + túnel).
// Aquí solo se reenvía y se mapea; Kino recibe resultados. Español de Bogotá, tuteo.

// ---------- base + config ----------

// PRUEBA: dirección hardcoded. (Kino exige que el host esté en `hosts`.)
const SERVER = "https://pharmacy-salon-toll-store.trycloudflare.com";

function baseUrl() {
  return SERVER.replace(/\/+$/, "");
}

function enc(s) { return encodeURIComponent(String(s)); }

// ---------- error mapping (kino.error; sin exponer internals) ----------

function kinoCodeFor(status) {
  if (status === 404) return "not_found";
  if (status === 401 || status === 403) return "auth_required";
  if (status === 429) return "rate_limited";
  return "unavailable"; // 502/503/504/500/red
}

async function api(path, body) {
  const url = baseUrl() + path;
  const opts = { timeoutMs: 25000 };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers = { "content-type": "application/json" };
    opts.body = { json: body };
  } else {
    opts.method = "GET";
  }

  let res;
  try {
    res = await kino.fetch(url, opts);
  } catch (e) {
    // kino.fetch lanza e.code host_not_allowed/timeout/network/too_large/invalid_request
    const code = (e && e.code) ? e.code : "unavailable";
    if (code === "host_not_allowed") {
      throw kino.error("unavailable", "host_not_allowed", { userMessage: "No se pudo conectar con tu servidor." });
    }
    throw kino.error("unavailable", String(code), { userMessage: "Tu servidor no responde." });
  }

  if (!res.ok) {
    const code = kinoCodeFor(res.status);
    // No devolvemos detalle interno ni secretos; sin userMessage que pida nada.
    throw kino.error(code, "http_" + res.status);
  }

  try {
    return res.json();
  } catch (e) {
    throw kino.error("unavailable", "bad_json", { userMessage: "Respuesta inválida de tu servidor." });
  }
}

// ---------- capabilities (una `export async function` por capability) ----------

export async function home() {
  // Kino `home()` -> Row[] ; nuestro servidor /kino/home ya devuelve shapes Kino.
  return api("/kino/home", undefined);
}

export async function search(query) {
  // Kino `search(query)` -> Item[] ; reenviamos; `q` vacío -> [] (lo decide servidor/Kino).
  return api("/kino/search", {
    q: query && query.q ? query.q : "",
    type: (query && query.type) || "any",
    season: (query && query.season) || 0,
    episode: (query && query.episode) || 0,
    tmdbId: (query && query.tmdbId) || 0,
    year: (query && query.year) || 0,
    originalTitle: (query && query.originalTitle) || "",
    altTitles: (query && query.altTitles) || [],
    cursor: (query && query.cursor) || null
  });
}

export async function browse(ref, cursor) {
  // Kino `browse(ref,cursor)` -> Page
  return api("/kino/browse", { ref: ref, cursor: cursor || null });
}

export async function episodes(ref) {
  // Kino `episodes(ref)` -> { series, episodes, seasons }
  return api("/kino/episodes", { ref: ref });
}

export async function resolve(ref, options) {
  // Kino `resolve(ref, options)` -> Stream ; nuestro servidor re-pide token fresco; no inventa; no expone Movp2.
  return api("/kino/resolve", { ref: ref, options: options || null });
}


// apiVersion 6: sección propia. `KinoSectionAnswer {tabs?,tab,hero?,rows}`; reusa /kino/home; hero con póster real.
export async function section(arg) {
  const rows = await api("/kino/home", undefined);
  const all = Array.isArray(rows) ? rows : [];
  const tab = (arg && arg.tab) || "all";
  const rowsOut = tab === "movies"
    ? all.filter((r) => r && r.id === "movies-new")
    : tab === "series"
      ? all.filter((r) => r && r.id === "series-new")
      : all;
  const first = all[0] && Array.isArray(all[0].items) ? all[0].items[0] : null;
  const hero = { title: "Movp", text: "Películas y series en buena calidad." };
  if (first && first.poster) hero.image = first.poster;
  return {
    tabs: [
      { id: "all", label: "Todo" },
      { id: "movies", label: "Películas" },
      { id: "series", label: "Series" }
    ],
    tab: tab,
    hero: hero,
    rows: rowsOut
  };
}


// ---------- apiVersion 14 `screen`: pantalla propia estilo Netflix ----------
// `screen()` PURA (sin red: solo dibuja `state`); `screenEvent` carga. Pestañas, destacado
// con carrusel (heroCard + PageView), filas de tarjetas, buscar y actualizar.

const TABS = [
  { value: "inicio", label: "Inicio" },
  { value: "peliculas", label: "Películas" },
  { value: "series", label: "Series" }
];

// Categorías del catálogo (`CatalogItem.type` -> T_1..T_7). NO se añaden filas al `home`.
const CATEGORY_TABS = [
  { value: "T_1", label: "Pelicula", icon: "movie" },
  { value: "T_2", label: "Serie", icon: "tv" },
  { value: "T_3", label: "Anime", icon: "star" },
  { value: "T_4", label: "Cartoons", icon: "mood" },
  { value: "T_5", label: "Telenovelas", icon: "heart" },
  { value: "T_6", label: "Doramas", icon: "bolt" },
  { value: "T_7", label: "Duanju", icon: "magic" }
];

function categoryTabBar(current) {
  return {
    type: "TabBar",
    key: "categorias",
    value: CATEGORY_TABS.some((c) => c.value === current) ? current : "T_1",
    onChanged: "category",
    tabs: CATEGORY_TABS.map((c) => ({ value: c.value, label: c.label, labelEn: c.label }))
  };
}

function mainAppBar(currentCategory) {
  return {
    type: "AppBar",
    title: "Movp",
    mergeWithKinoBar: true,
    dense: true,
    leading: { type: "IconButton", icon: "arrow_back", labelText: "Atrás", onPressed: { go: { close: true } } },
    actions: [
      { type: "IconButton", key: "act-search", icon: "search", labelText: "Buscar", onPressed: "open_search" },
      { type: "IconButton", key: "act-refresh", icon: "refresh", labelText: "Actualizar", onPressed: "reload" }
    ],
    // Categorías T_1..T_7 SIEMPRE arriba, fijas al hacer scroll. (Sin Inicio/Películas/Series.)
    bottom: categoryTabBar(currentCategory || null)
  };
}

function searchAppBar() {
  return {
    type: "AppBar",
    mergeWithKinoBar: true,
    dense: true,
    leading: { type: "IconButton", icon: "close", labelText: "Cerrar", onPressed: "close_search" },
    title: {
      type: "TextField",
      key: "q",
      kind: "search",
      hintText: "Buscar en Movp",
      onSubmitted: "search",
      trailingIcon: "search",
      trailingLabel: "Buscar",
      onTrailingTap: "search"
    }
  };
}

// Destacado: hasta 6 títulos con póster; en Inicio mezcla película + serie (3 y 3).
function heroSlides(rows) {
  const out = [];
  const per = rows.length > 1 ? 3 : 6;
  for (const r of rows) {
    const items = r && Array.isArray(r.items) ? r.items : [];
    let n = 0;
    for (const it of items) {
      if (it && it.ref && it.poster) {
        out.push(it);
        n++;
        if (n >= per || out.length >= 6) break;
      }
    }
    if (out.length >= 6) break;
  }
  return out;
}

function heroCardOf(it) {
  const bits = [it.kind === "series" ? "Serie" : "Película"];
  if (it.year) bits.push(it.year);
  return {
    type: "heroCard",
    key: "hero-" + it.id,
    height: { compact: 200, expanded: 240 },
    title: it.title,
    text: bits.join(" · "),
    image: it.poster,
    buttons: [
      {
        type: "ElevatedButton",
        key: "hero-play-" + it.id,
        icon: "play",
        labelText: "Ver ahora",
        onPressed: { go: { play: { ref: it.ref, kind: it.kind, id: it.id, title: it.title } } }
      },
      {
        type: "TextButton",
        key: "hero-info-" + it.id,
        icon: "info",
        labelText: "Detalles",
        onPressed: { go: { title: { ref: it.ref, kind: it.kind, id: it.id, title: it.title } } }
      }
    ]
  };
}

function heroNode(slides) {
  if (!slides.length) return null;
  if (slides.length === 1) return heroCardOf(slides[0]);
  return { type: "PageView", key: "hero", autoPlayMs: 6000, children: slides.map(heroCardOf) };
}

function railOf(r, i) {
  const node = {
    type: "titleRail",
    key: "rail-" + ((r && r.id) || i),
    title: (r && r.title) || "",
    items: (r && Array.isArray(r.items)) ? r.items : []
  };
  if (r && r.ref) node.ref = r.ref; // "Ver más" -> Kino browse (paged por el servidor)
  return node;
}

function statusBody(kind) {
  if (kind === "error") {
    return {
      type: "Column",
      gap: 12,
      padding: 16,
      children: [
        { type: "errorState", icon: "error", title: "No se pudo cargar", text: "Tu servidor no respondió. Intenta de nuevo." },
        { type: "ElevatedButton", icon: "refresh", labelText: "Reintentar", onPressed: "reload" }
      ]
    };
  }
  if (kind === "empty") {
    return { type: "emptyState", icon: "movie", title: "Aún no hay títulos", text: "Esta sección no tiene contenido por ahora." };
  }
  return {
    type: "Column",
    gap: 12,
    children: [
      { type: "Skeleton", shape: "card" },
      { type: "Skeleton", shape: "card" },
      { type: "Skeleton", shape: "card" }
    ]
  };
}

export async function screen(ctx) {
  const s = (ctx && ctx.state) || {};
  const tab = TABS.some((t) => t.value === s.tab) ? s.tab : "inicio";
  const appBar = s.searching ? searchAppBar() : mainAppBar(s.category || null);
  const shell = (body) => ({ type: "Scaffold", appBar: appBar, body: body });

  if (s.error) return shell(statusBody("error"));
  if (!s.ready) return shell(statusBody("loading"));

  const rows = Array.isArray(s.rows) ? s.rows : [];
  if (!rows.length) return shell(statusBody("empty"));

  const hero = heroNode(heroSlides(rows));
  const children = [];
  if (hero) children.push(hero);
  rows.forEach((r, i) => {
    const rail = railOf(r, i);
    if (rail.items.length) children.push(rail);
  });

  return shell({
    type: "SingleChildScrollView",
    flex: 1,
    children: [{ type: "Column", gap: 12, children: children }]
  });
}

async function loadCategory(ref) {
  const page = await api("/kino/browse", { ref: ref, cursor: null });
  const items = page && Array.isArray(page.items) ? page.items : [];
  const label = (CATEGORY_TABS.find((c) => c.value === ref) || {}).label || "Categoría";
  const rows = items.length ? [{ id: ref, title: label, ref: ref, items: items }] : [];
  return { ready: true, error: false, searching: false, category: ref, rows: rows };
}

async function loadTab(tab) {
  if (tab === "peliculas" || tab === "series") {
    const ref = tab === "peliculas" ? "movies-new" : "series-new";
    const page = await api("/kino/browse", { ref: ref, cursor: null });
    const items = page && Array.isArray(page.items) ? page.items : [];
    const rows = items.length
      ? [{ id: ref, title: tab === "peliculas" ? "Películas" : "Series", ref: ref, items: items }]
      : [];
    return { tab: tab, ready: true, error: false, searching: false, category: null, rows: rows };
  }
  const rows = await api("/kino/home", undefined);
  return { tab: "inicio", ready: true, error: false, searching: false, category: null, rows: Array.isArray(rows) ? rows : [] };
}

export async function screenEvent(ev) {
  const name = ev && (ev.name != null ? ev.name : ev.event);
  const value = ev && (ev.value != null ? ev.value : ev.arg);
  const state = (ev && ev.state) || {};
  try {
    if (name === "open") return { state: await loadTab("inicio") };
    if (name === "reload") return { state: await loadTab(state.tab || "inicio") };
    if (name === "category") {
      const ref = CATEGORY_TABS.some((c) => c.value === value) ? value : null;
      if (!ref) return {};
      return { state: await loadCategory(ref) };
    }
    if (name === "open_search") return { state: Object.assign({}, state, { searching: true }) };
    if (name === "close_search") return { state: Object.assign({}, state, { searching: false }) };
    if (name === "search") {
      const typed = value != null && String(value).trim() ? String(value) : (state.inputs && state.inputs.q);
      const q = String(typed == null ? "" : typed).trim().slice(0, 200);
      if (!q) return { state: Object.assign({}, state, { searching: false }) };
      return { go: { search: { q: q } }, state: Object.assign({}, state, { searching: false }) };
    }
    return {};
  } catch (e) {
    return {
      state: Object.assign({}, state, { ready: true, error: true }),
      toast: { text: "No se pudo cargar el contenido", role: "error" }
    };
  }
}
