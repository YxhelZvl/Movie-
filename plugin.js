/// <reference path="./kino.d.ts" />
// Movp-Yxhel — plugin Kino delgado (QuickJS, módulo ES único, sin `require`, sin red al cargar, sin secretos).
// La implementación (MoviePlus 17.5 firmado, catálogo, tokens, sesión, claves) vive en TU servidor (laptop + túnel).
// Aquí solo se reenvía y se mapea; Kino recibe resultados. Español de Bogotá, tuteo.

// ---------- base + config ----------

// PRUEBA: dirección hardcoded. (Kino exige que el host esté en `hosts`.)
const SERVER = "https://rain-uri-calgary-petroleum.trycloudflare.com";

function baseUrl() {
  return SERVER.replace(/\/+$/, "");
}

function enc(s) { return encodeURIComponent(String(s)); }

// `externalResolve` → app puente `Abrir con`. Un prefijo en `ref` elige este modo por título.
const OPEN_WITH_PREFIX = "open-with-player:";
const OPEN_WITH_URL_PREFIX = "open-with-url-player:";
const OPEN_WITH_PROTOCOL = "open-with";
const OPEN_WITH_RESOLVER = "com.yxhelzvl.kinoopenwithbridge";
const OPEN_WITH_SETTING = "open_with";
// Cuando tengamos el APK: URL directa (GitHub release o archive.org). Vacía = el botón avisa que aún no hay enlace.
// Al ponerla, agregarla también en kino-plugin.json → externalResolver.apk (con su sha256) para que Kino ofrezca instalarla.
const OPEN_WITH_APK_URL = "";

// `Abrir con` viene desactivado de fábrica: los ajustes los guarda Kino (`kino.config`).
function openWithEnabled() {
  try {
    if (typeof kino !== "undefined" && kino.config && typeof kino.config.get === "function") {
      return kino.config.get(OPEN_WITH_SETTING) === true;
    }
  } catch (_) {}
  return false;
}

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

// Filas de Kino (Inicio propio y sección): "Ver más" abre nuestra pantalla, con `Abrir con…` en cada tarjeta.
function withRowOpen(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map((r) => {
    if (!r || typeof r !== "object" || !r.ref) return r;
    return Object.assign({}, r, {
      open: { screen: { route: "more", args: { ref: r.ref, title: r.title || "Ver más" } } }
    });
  });
}

export async function home() {
  // Kino `home()` -> Row[] ; nuestro servidor /kino/home ya devuelve shapes Kino.
  return withRowOpen(await api("/kino/home", undefined));
}

// `scopedSearch`: filtro para buscar dentro de una página "Ver más" (`query.within`).
// `undefined` = no sabemos buscar en esa página; Kino filtra los títulos que ya cargó.
function withinPredicate(within) {
  if (within === "movies-new") return (it) => it && it.kind === "movie";
  if (within === "series-new") return (it) => it && it.kind === "series";
  if (CATEGORY_TABS.some((c) => c.value === within)) {
    return (it) => it && Array.isArray(it.genres) && it.genres.indexOf(within) !== -1;
  }
  return undefined;
}

export async function search(query) {
  // Kino `search(query)` -> Item[] ; reenviamos; `q` vacío -> [] (lo decide servidor/Kino).
  const answer = await api("/kino/search", {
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

  const within = query && typeof query.within === "string" ? query.within : "";
  if (!within) return answer; // búsqueda global

  // Dentro de "Ver más": el catálogo de la página no siempre trae el título buscado,
  // así que se busca en todo el servidor y se deja solo lo que pertenece a esa página.
  const predicate = withinPredicate(within);
  if (!predicate) return null;

  const items = Array.isArray(answer)
    ? answer
    : (answer && Array.isArray(answer.items) ? answer.items : []);
  return items.filter(predicate);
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
  const rawRef = typeof ref === "string" ? ref : "";

  // Calidad ya elegida en el menú: `ref` contiene una URL real; no se vuelve a resolver en el servidor.
  if (rawRef.indexOf(OPEN_WITH_URL_PREFIX) === 0) {
    const realUrl = rawRef.slice(OPEN_WITH_URL_PREFIX.length);
    if (!realUrl) {
      await kino.sleep(0); // no lanzar antes del primer `await`
      throw kino.error("unavailable", "open_with_no_url", { userMessage: "Este contenido no tiene una dirección para abrir." });
    }
    return {
      external: {
        protocol: OPEN_WITH_PROTOCOL,
        ref: realUrl,
        resolver: OPEN_WITH_RESOLVER
      }
    };
  }

  const wantsOpenWith = rawRef.indexOf(OPEN_WITH_PREFIX) === 0;
  const sourceRef = wantsOpenWith ? rawRef.slice(OPEN_WITH_PREFIX.length) : ref;

  // Kino `resolve(ref, options)` -> Stream ; nuestro servidor re-pide token fresco; no inventa; no expone Movp2.
  const stream = await api("/kino/resolve", { ref: sourceRef, options: options || null });

  if (!wantsOpenWith) return stream;

  // `Abrir con`: Kino no reproduce; la app puente recibe la URL real en `external.ref`.
  if (!stream || typeof stream.url !== "string" || !stream.url) {
    throw kino.error("unavailable", "open_with_no_url", { userMessage: "Este contenido no tiene una dirección para abrir." });
  }
  if (stream.drm || stream.external || stream.embed || stream.signing) {
    throw kino.error("unavailable", "open_with_unsupported_stream", { userMessage: "Este contenido no se puede abrir con otro reproductor." });
  }

  return {
    external: {
      protocol: OPEN_WITH_PROTOCOL,
      ref: stream.url,
      resolver: OPEN_WITH_RESOLVER
    }
  };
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
    rows: withRowOpen(rowsOut)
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
      { type: "IconButton", key: "act-settings", icon: "settings", labelText: "Ajustes", labelTextEn: "Settings", onPressed: "open_settings" },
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

// ---- Diseño (solo dibuja; no cambia ninguna función) ----
// Rojo transparente: el color `primaryContainer` del tema (sale del acento rojizo de tu manifiesto)
// pintado con `opacity` encima de la imagen o como franja de fondo.
const LAYER = { top: 0, left: 0, right: 0, bottom: 0 };
const STRIP_MAX = 20;  // títulos visibles por fila en Inicio; "Ver más" abre la lista completa
const GRID_MAX = 100;  // títulos de una categoría (una página de tu servidor)
const MORE_MAX = 150;  // tope de "Ver más" para no pasar el límite de estado de Kino (64 KB)
const EPISODES_PAGE = 60;  // capítulos dibujados de entrada; "Mostrar más" añade otra tanda

function rowIcon(r) {
  const id = String((r && r.id) || "");
  const cat = CATEGORY_TABS.find((c) => c.value === id);
  if (cat) return cat.icon;
  if (id === "movies-new") return "movie";
  if (id === "series-new") return "tv";
  return "star";
}

// Destacado: hasta 6 títulos con póster, sin repetir (3 de cada fila en Inicio).
function heroSlides(rows) {
  const out = [];
  const seen = new Set();
  const per = rows.length > 1 ? 3 : 6;
  for (const r of rows) {
    const items = r && Array.isArray(r.items) ? r.items : [];
    let n = 0;
    for (const it of items) {
      if (it && it.ref && it.poster && !seen.has(it.id)) {
        seen.add(it.id);
        out.push(it);
        n++;
        if (n >= per || out.length >= 6) break;
      }
    }
    if (out.length >= 6) break;
  }
  return out;
}

// Tarjeta del carrusel: póster de fondo, rojo transparente encima, póster pequeño, etiqueta,
// título, datos, "Ver ahora" y el botón de detalles. Tocar la tarjeta también abre los detalles.
function heroPage(it) {
  const target = { ref: it.ref, kind: it.kind, id: it.id, title: it.title };
  const tag = Array.isArray(it.genres) && it.genres[0] ? String(it.genres[0]) : (it.kind === "series" ? "Serie" : "Película");
  const bits = [it.kind === "series" ? "Serie" : "Película"];
  const bitsEn = [it.kind === "series" ? "Series" : "Movie"];
  if (it.year) { bits.push(String(it.year)); bitsEn.push(String(it.year)); }
  const height = { compact: 200, expanded: 240 };
  const actions = [
    { type: "ElevatedButton", key: "hero-play-" + it.id, icon: "play", borderRadius: "full", labelText: "Ver ahora", labelTextEn: "Watch now", onPressed: { go: { play: target } } }
  ];
  if (it.kind === "series") actions.push(episodesButton(it, "hero-episodes-" + it.id));
  else if (openWithEnabled()) actions.push(openWithButton(it, "hero-open-with-" + it.id));
  actions.push({ type: "IconButton", key: "hero-info-" + it.id, icon: "info", labelText: "Detalles", labelTextEn: "Details", onPressed: { go: { title: target } } });
  return {
    type: "Card",
    key: "hero-" + it.id,
    flush: true,
    borderRadius: "large",
    margin: 4,
    onTap: { go: { title: target } },
    children: [{
      type: "Stack",
      height: height,
      children: [
        { type: "Image", url: it.poster, fill: true, height: height, fit: "cover", focus: "top", alt: "" },
        { type: "Column", background: "primaryContainer", opacity: 0.8, positioned: LAYER, children: [{ type: "Spacer" }] },
        {
          type: "Row",
          gap: 12,
          padding: 12,
          crossAxisAlignment: "center",
          positioned: LAYER,
          children: [
            {
              type: "Card",
              flush: true,
              borderRadius: "medium",
              elevation: 6,
              children: [{ type: "Image", url: it.poster, width: { compact: 96, expanded: 120 }, aspect: "2:3", alt: it.title }]
            },
            {
              type: "Column",
              gap: 8,
              flex: 1,
              crossAxisAlignment: "start",
              children: [
                { type: "Badge", text: tag, textEn: tag, color: "primary" },
                { type: "Text", text: it.title, textEn: it.title, style: "h3", maxLines: 2 },
                { type: "Text", text: bits.join(" · "), textEn: bitsEn.join(" · "), style: "caption", color: "muted", maxLines: 1 },
                {
                  type: "Row",
                  gap: 8,
                  crossAxisAlignment: "center",
                  children: actions
                }
              ]
            }
          ]
        }
      ]
    }]
  };
}

function heroNode(slides) {
  if (!slides.length) return null;
  if (slides.length === 1) return heroPage(slides[0]);
  return {
    type: "PageView",
    key: "hero",
    viewportFraction: { compact: 0.92, medium: 0.6, expanded: 0.45 },
    padEnds: false,
    autoPlayMs: 6000,
    children: slides.map(heroPage)
  };
}

// Encabezado de cada fila: franja de rojo transparente con ícono, nombre y "Ver más" (la lista completa de tu servidor).
function sectionBand(r, i, subtitle) {
  const key = (r && r.id) || i;
  const title = (r && r.title) || "";
  const head = [{ type: "Text", text: title, textEn: title, style: "h4", maxLines: 1 }];
  if (subtitle) head.push({ type: "Text", text: subtitle, textEn: subtitle, style: "caption", color: "muted", maxLines: 1 });
  const children = [
    { type: "Icon", name: rowIcon(r), color: "primary" },
    { type: "Column", flex: 1, crossAxisAlignment: "start", children: head }
  ];
  if (r && r.ref) {
    children.push({ type: "TextButton", key: "more-" + key, icon: "arrow_forward", labelText: "Ver más", labelTextEn: "See more", onPressed: { event: "open_more", arg: JSON.stringify({ ref: r.ref, title: title }) } });
  }
  return {
    type: "Stack",
    key: "band-" + key,
    children: [
      { type: "Column", background: "primaryContainer", opacity: 0.55, borderRadius: "large", positioned: LAYER, children: [{ type: "Spacer" }] },
      { type: "Row", gap: 8, padding: { x: 12, y: 8 }, crossAxisAlignment: "center", children: children }
    ]
  };
}

function railStrip(r, i) {
  const key = (r && r.id) || i;
  const items = (r && Array.isArray(r.items) ? r.items : []).slice(0, STRIP_MAX);
  return {
    type: "SingleChildScrollView",
    key: "strip-" + key,
    direction: "horizontal",
    children: [{
      type: "Row",
      gap: 8,
      children: items.map((it, j) => titleCardWithOpenWith(it, "c-" + key + "-" + j, "medium"))
    }]
  };
}

function openWithRequest(it) {
  return {
    ref: it.ref || "",
    kind: it.kind,
    id: it.id,
    title: it.title,
    adult: it.adult === true
  };
}

function openWithButton(it, key) {
  return {
    type: "ElevatedButton",
    key: key,
    icon: "open_in_new",
    labelText: "Abrir con…",
    labelTextEn: "Open with…",
    hidden: !it || it.kind === "series" || !openWithEnabled(),
    onPressed: { event: "open_with_choose_quality", arg: JSON.stringify(openWithRequest(it)) }
  };
}

function episodesButton(it, key) {
  return {
    type: "TextButton",
    key: key,
    icon: "tv",
    labelText: "Capítulos",
    labelTextEn: "Episodes",
    onPressed: { event: "open_episodes", arg: JSON.stringify({ ref: it.ref || "", id: it.id || "", title: it.title || "" }) }
  };
}

function titleCardWithOpenWith(it, key, size) {
  const children = [{ type: "titleCard", key: key + "-card", item: it, size: size || "medium" }];
  if (it && it.kind === "series") children.push(episodesButton(it, key + "-episodes"));
  else if (it && openWithEnabled()) children.push(openWithButton(it, key + "-open-with"));
  return { type: "Column", key: key + "-with-open", children: children };
}

function inicioBody(rows) {
  const kids = [];
  const hero = heroNode(heroSlides(rows));
  if (hero) kids.push(hero);
  rows.forEach((r, i) => {
    if (!r || !Array.isArray(r.items) || !r.items.length) return;
    kids.push(sectionBand(r, i));
    kids.push(railStrip(r, i));
  });
  return { type: "SingleChildScrollView", key: "inicio-scroll", flex: 1, children: [{ type: "Column", gap: 16, padding: 12, children: kids }] };
}

// Una categoría (T_1..T_7): franja con el nombre y la cantidad, y una cuadrícula de pósters.
function categoryBody(row) {
  const items = row.items.slice(0, GRID_MAX);
  const n = row.items.length;
  return {
    type: "Column",
    children: [
      { type: "Column", padding: { x: 12, y: 8 }, children: [sectionBand(row, 0, n === 1 ? "1 título" : n + " títulos")] },
      {
        type: "ListView",
        key: "grid-" + row.id,
        flex: 1,
        columns: { compact: 3, medium: 4, expanded: 6 },
        gap: 8,
        padding: 8,
        items: items.map((it, i) => titleCardWithOpenWith(it, "g-" + i + "-" + it.id, "small")),
        empty: { type: "emptyState", icon: "movie", title: "Aún no hay títulos", titleEn: "No titles yet", text: "Esta sección no tiene contenido por ahora.", textEn: "This section has nothing for now." }
      }
    ]
  };
}

function statusBody(kind) {
  if (kind === "error") {
    return {
      type: "Column",
      gap: 12,
      padding: 16,
      children: [
        { type: "errorState", icon: "error", title: "No se pudo cargar", titleEn: "Could not load", text: "Tu servidor no respondió. Intenta de nuevo.", textEn: "Your server did not answer. Try again." },
        { type: "ElevatedButton", icon: "refresh", borderRadius: "full", labelText: "Reintentar", labelTextEn: "Try again", onPressed: "reload" }
      ]
    };
  }
  if (kind === "empty") {
    return { type: "emptyState", icon: "movie", title: "Aún no hay títulos", titleEn: "No titles yet", text: "Esta sección no tiene contenido por ahora.", textEn: "This section has nothing for now." };
  }
  const posters = () => ({ type: "Row", gap: 8, children: [1, 2, 3].map(() => ({ type: "Skeleton", shape: "card", width: 120 })) });
  return {
    type: "Column",
    gap: 16,
    padding: 12,
    children: [
      { type: "Skeleton", shape: "block", height: 200 },
      { type: "Skeleton", shape: "line", width: 160 },
      posters(),
      { type: "Skeleton", shape: "line", width: 160 },
      posters()
    ]
  };
}

// Rutas propias de la pantalla: "Ver más" y resultados de búsqueda, con `Abrir con…` en cada tarjeta.
function backAppBar(title, searchEvent, searchArg, withSettings) {
  const actions = [];
  if (searchEvent) {
    actions.push({ type: "IconButton", key: "route-search", icon: "search", labelText: "Buscar", labelTextEn: "Search", onPressed: { event: searchEvent, arg: searchArg } });
  }
  if (withSettings !== false) actions.push({ type: "IconButton", key: "route-settings", icon: "settings", labelText: "Ajustes", labelTextEn: "Settings", onPressed: "open_settings" });
  return {
    type: "AppBar",
    title: title,
    mergeWithKinoBar: true,
    dense: true,
    leading: { type: "IconButton", icon: "arrow_back", labelText: "Atrás", labelTextEn: "Back", onPressed: "go_back" },
    actions: actions
  };
}

function cardGrid(key, items) {
  return {
    type: "ListView",
    key: key,
    flex: 1,
    columns: { compact: 3, medium: 4, expanded: 6 },
    gap: 8,
    padding: 8,
    items: items.map((it, i) => titleCardWithOpenWith(it, key + "-" + i + "-" + it.id, "small"))
  };
}

function titlesLine(n) {
  return n === 1 ? "1 título" : n + " títulos";
}

function episodeLine(e) {
  const t = e && e.s ? "T" + e.s : "";
  const n = e && e.n ? "E" + e.n : "";
  return (t + " " + n).trim() || "Capítulo";
}

function episodeMenuId(s, e) {
  return safeId("ep-" + String(s.episodesId || s.episodesRef || "") + "-" + e.s + "-" + e.n);
}

function episodeText(e) {
  const line = episodeLine(e);
  return (e && e.title ? line + " · " + e.title : line).slice(0, 200);
}

function episodeCountLine(n) {
  return n === 1 ? "1 capítulo" : n + " capítulos";
}

function episodesBody(s) {
  if (!Array.isArray(s.episodesItems)) return statusBody("loading");
  const items = s.episodesItems;
  const title = String(s.episodesTitle || "Capítulos");
  const seasons = Array.isArray(s.episodesSeasons) ? s.episodesSeasons : [];
  const current = Number(s.episodesSeason || 1) || 1;
  const shown = Math.max(1, Math.min(items.length, Number(s.episodesShown || EPISODES_PAGE) || EPISODES_PAGE));
  const visible = items.slice(0, shown);
  const seriesTarget = {
    ref: String(s.episodesRef || ""),
    kind: "series",
    id: safeId(s.episodesId || s.episodesRef),
    title: title.slice(0, 200)
  };
  const head = [
    { type: "Text", text: title, textEn: title, style: "h4", maxLines: 2 },
    { type: "Text", text: episodeCountLine(items.length), textEn: (items.length === 1 ? "1 episode" : items.length + " episodes"), style: "caption", color: "muted", maxLines: 1 },
    { type: "TextButton", key: "episodes-open-series", icon: "info", labelText: "Ver serie en Kino", labelTextEn: "Open series in Kino", onPressed: { go: { title: seriesTarget } } }
  ];
  if (seasons.length > 1) {
    head.push({
      type: "DropdownButton",
      key: "episode-season",
      labelText: "Temporada",
      labelTextEn: "Season",
      value: String(current),
      options: seasons.slice(0, 50).map((x) => ({
        value: String(x.n),
        label: String(x.title || ("Temporada " + x.n)).slice(0, 40),
        labelEn: String(x.title || ("Season " + x.n)).slice(0, 40)
      })),
      onChanged: "episode_season"
    });
  }
  const kids = [{ type: "Column", padding: { x: 12, y: 8 }, gap: 8, crossAxisAlignment: "start", children: head }];
  if (!items.length) {
    kids.push({ type: "emptyState", icon: "tv", title: "Sin capítulos", titleEn: "No episodes", text: "Esta serie no tiene capítulos por ahora.", textEn: "This series has no episodes for now." });
  } else {
    kids.push({
      type: "ListView",
      key: "episodes-list",
      flex: 1,
      gap: 8,
      padding: 8,
      items: visible.map((e) => {
        const row = [
          { type: "Text", text: episodeText(e), textEn: episodeText(e), style: "p", flex: 1, maxLines: 2 }
        ];
        if (openWithEnabled()) {
          row.push({
            type: "IconButton",
            key: "ep-open-" + e.s + "-" + e.n,
            icon: "open_in_new",
            labelText: "Abrir con…",
            labelTextEn: "Open with…",
            onPressed: {
              event: "open_with_choose_quality",
              arg: JSON.stringify({
                ref: e.ref,
                kind: "episode",
                id: episodeMenuId(s, e),
                title: (title + " " + episodeText(e)).slice(0, 200),
                adult: false
              })
            }
          });
        }
        return {
          type: "Card",
          key: "ep-" + e.s + "-" + e.n,
          children: [{
            type: "Row",
            gap: 8,
            padding: 8,
            crossAxisAlignment: "center",
            children: row
          }]
        };
      })
    });
    if (items.length > shown) {
      kids.push({ type: "TextButton", key: "episodes-more", icon: "expand_more", labelText: "Mostrar más capítulos", labelTextEn: "Show more episodes", onPressed: "episodes_more" });
    }
  }
  return { type: "Column", flex: 1, children: kids };
}

function moreBody(s) {
  if (!Array.isArray(s.moreItems)) return statusBody("loading");
  const items = s.moreItems;
  const title = String(s.moreTitle || "Ver más");
  const kids = [
    {
      type: "Column",
      padding: { x: 12, y: 8 },
      children: [
        { type: "Text", text: title, textEn: title, style: "h4", maxLines: 2 },
        { type: "Text", text: titlesLine(items.length), textEn: titlesLine(items.length), style: "caption", color: "muted", maxLines: 1 }
      ]
    }
  ];
  if (items.length) {
    kids.push(cardGrid("more-list", items));
  } else {
    kids.push({ type: "emptyState", icon: "movie", title: "Sin títulos", titleEn: "No titles", text: "Esta lista no tiene contenido.", textEn: "This list has nothing." });
  }
  if (s.moreNext) {
    kids.push({ type: "ElevatedButton", key: "more-load", icon: "expand_more", borderRadius: "full", labelText: "Cargar más", labelTextEn: "Load more", onPressed: "more_load" });
  }
  return { type: "Column", flex: 1, children: kids };
}

function searchBody(s) {
  const items = Array.isArray(s.searchResults) ? s.searchResults : null;
  if (!items) {
    return {
      type: "Column",
      flex: 1,
      gap: 12,
      padding: 12,
      children: [
        { type: "emptyState", icon: "search", title: "Buscar en Movp", titleEn: "Search Movp", text: "Escribe un título y toca la lupa.", textEn: "Type a title and tap the magnifier." }
      ]
    };
  }
  if (!items.length) {
    const q = String(s.searchQuery || "");
    return { type: "emptyState", icon: "search", title: "Sin resultados", titleEn: "No results", text: "No se encontró nada para “" + q + "”.", textEn: "Nothing found for “" + q + "”." };
  }
  return {
    type: "Column",
    flex: 1,
    children: [
      {
        type: "Column",
        padding: { x: 12, y: 8 },
        children: [{ type: "Text", text: (items.length === 1 ? "1 resultado" : items.length + " resultados") + " para “" + String(s.searchQuery || "") + "”", style: "caption", color: "muted", maxLines: 2 }]
      },
      cardGrid("search-list", items)
    ]
  };
}

function qualityBody(s) {
  const items = Array.isArray(s.qualityItems) ? s.qualityItems : [];
  if (!items.length) {
    return { type: "emptyState", icon: "open_in_new", title: "Sin calidades", titleEn: "No qualities", text: "No se encontraron calidades para abrir.", textEn: "No qualities found to open." };
  }
  const rows = [
    { type: "Text", text: "Elige una calidad para abrir con otro reproductor.", textEn: "Choose a quality to open with another player.", style: "p", maxLines: 2 }
  ];
  items.forEach((q, i) => {
    rows.push({
      type: "ElevatedButton",
      key: "quality-" + i,
      icon: i === 0 ? "play" : "open_in_new",
      labelText: String(q.label || "Calidad").slice(0, 80),
      labelTextEn: String(q.labelEn || q.label || "Quality").slice(0, 80),
      onPressed: { event: "open_with_pick", arg: String(i) }
    });
  });
  return { type: "ListView", key: "quality-list", flex: 1, gap: 8, padding: 12, items: rows };
}

function settingsBody() {
  const enabled = openWithEnabled();
  const intro = enabled
    ? "Abrir con está activado. Los botones Abrir con… aparecerán en películas y en cada capítulo."
    : "Abrir con está desactivado. Los botones Abrir con… no aparecen en películas ni en capítulos.";
  const children = [
    {
      type: "Card",
      key: "settings-info",
      children: [{
        type: "Column",
        padding: 12,
        gap: 8,
        crossAxisAlignment: "start",
        children: [
          { type: "Text", text: "Abrir con…", textEn: "Open with…", style: "h4" },
          { type: "Text", text: intro, textEn: intro, style: "p" },
          {
            type: "Text",
            text: "Necesita la app puente instalada. El plugin no puede comprobar si está instalada; si no la tienes, descárgala antes de usarlo.",
            textEn: "It needs the bridge app installed. The plugin cannot check whether it is installed; if you do not have it, download it before using it.",
            style: "caption",
            color: "muted"
          }
        ]
      }]
    },
    { type: "settings", keys: ["open_with"], autoSave: true, onSaved: "settings_saved" },
    {
      type: "ElevatedButton",
      key: "settings-download",
      icon: "download",
      labelText: "Descargar app puente",
      labelTextEn: "Download bridge app",
      onPressed: "download_bridge"
    },
    {
      type: "Text",
      text: "La app puente recibe la URL real del video y abre el selector de reproductores de Android.",
      textEn: "The bridge app receives the real video URL and opens Android's player chooser.",
      style: "caption",
      color: "muted"
    }
  ];
  return { type: "ListView", key: "settings-list", flex: 1, gap: 12, padding: 12, items: children };
}

export async function screen(ctx) {
  const s = (ctx && ctx.state) || {};
  const route = (ctx && ctx.route) || {};
  const routeName = route.name || "main";
  // Navegación por estado (como la versión que ya funcionaba); la ruta solo sirve al entrar desde Kino.
  const view = s.view || (routeName !== "main" ? routeName : "main");

  if (view === "search") return { type: "Scaffold", appBar: searchAppBar(), body: searchBody(s) };
  if (view === "quality") return { type: "Scaffold", appBar: backAppBar(String(s.qualityTitle || "Elige calidad"), null, null, false), body: qualityBody(s) };
  if (view === "settings") return { type: "Scaffold", appBar: backAppBar("Ajustes", null, null, false), body: settingsBody() };
  if (view === "episodes") {
    return { type: "Scaffold", appBar: backAppBar("Capítulos"), body: episodesBody(s) };
  }
  if (view === "more") {
    return { type: "Scaffold", appBar: backAppBar(String(s.moreTitle || "Ver más"), "open_search_within", String(s.moreRef || "")), body: moreBody(s) };
  }

  const appBar = mainAppBar(s.category || null);
  const shell = (body) => ({ type: "Scaffold", appBar: appBar, body: body });

  if (s.error) return shell(statusBody("error"));
  if (!s.ready) return shell(statusBody("loading"));

  const rows = Array.isArray(s.rows) ? s.rows : [];
  if (!rows.length) return shell(statusBody("empty"));

  if (s.category) {
    const row = rows[0];
    if (row && Array.isArray(row.items) && row.items.length) return shell(categoryBody(row));
    return shell(statusBody("empty"));
  }
  return shell(inicioBody(rows));
}

async function loadCategory(ref) {
  const page = await api("/kino/browse", { ref: ref, cursor: null });
  const items = page && Array.isArray(page.items) ? page.items : [];
  const label = (CATEGORY_TABS.find((c) => c.value === ref) || {}).label || "Categoría";
  const rows = items.length ? [{ id: ref, title: label, ref: ref, items: items }] : [];
  return { ready: true, error: false, searching: false, category: ref, rows: rows };
}

// La pantalla dibuja como máximo STRIP_MAX por fila: guardar más solo infla el estado de Kino.
function trimRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => {
    if (!r || typeof r !== "object") return r;
    const items = Array.isArray(r.items) ? r.items.slice(0, STRIP_MAX) : [];
    return Object.assign({}, r, { items: items });
  });
}

async function loadTab(tab) {
  if (tab === "peliculas" || tab === "series") {
    const ref = tab === "peliculas" ? "movies-new" : "series-new";
    const page = await api("/kino/browse", { ref: ref, cursor: null });
    const items = page && Array.isArray(page.items) ? page.items : [];
    const rows = items.length
      ? [{ id: ref, title: tab === "peliculas" ? "Películas" : "Series", ref: ref, items: items.slice(0, GRID_MAX) }]
      : [];
    return { tab: tab, ready: true, error: false, searching: false, category: null, rows: rows };
  }
  const rows = await api("/kino/home", undefined);
  return { tab: "inicio", ready: true, error: false, searching: false, category: null, rows: trimRows(rows) };
}

function safeId(v) {
  const s = String(v == null ? "" : v).replace(/[^A-Za-z0-9._~-]/g, "");
  return s ? s.slice(0, 128) : undefined;
}

function openWithPlayTarget(req, refValue) {
  // Para un capítulo Kino exige la serie; el puente solo necesita la URL, así que se entrega como película.
  const kind = req.kind === "episode" ? "movie" : (req.kind || "movie");
  const id = safeId(req.id);
  return {
    go: {
      play: {
        ref: refValue,
        kind: kind,
        id: id,
        title: String(req.title || "").slice(0, 200),
        adult: req.adult === true
      }
    }
  };
}

function openWithMenuLabel(label, fallback) {
  const text = String(label || fallback || "").trim();
  return text.slice(0, 60) || String(fallback || "Calidad").slice(0, 60);
}

function qualityLabelKey(label) {
  return String(label || "").trim().toLowerCase();
}

function formatVideoSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  const gb = n / (1024 * 1024 * 1024);
  if (gb >= 1) return (gb >= 10 ? gb.toFixed(0) : gb.toFixed(1)) + " GB";
  const mb = n / (1024 * 1024);
  if (mb >= 1) return Math.round(mb) + " MB";
  return "";
}

// El tamaño solo se consulta para calidades con el mismo nombre (varios "1080p").
// Si el servidor solo da otra `ref`, se resuelve primero para obtener la URL real.
async function qualitySourceSize(source) {
  let url = source && source.url ? source.url : "";
  if (!url && source && source.ref) {
    try {
      const s = await api("/kino/resolve", { ref: source.ref, options: null });
      if (s && typeof s.url === "string" && s.url && !s.drm && !s.signing && !s.external && !s.embed && !s.clockLive) url = s.url;
    } catch (_) {}
  }
  if (!url) return "";
  try {
    const res = await kino.fetch(url, { method: "HEAD", timeoutMs: 6000 });
    const headers = (res && res.headers) || {};
    let raw = "";
    if (headers && typeof headers.get === "function") raw = headers.get("content-length") || "";
    else raw = headers["content-length"] || headers["Content-Length"] || "";
    return formatVideoSize(Number(raw));
  } catch (_) {
    return "";
  }
}

async function openWithQualityMenu(rawArg, backView) {
  let req = {};
  try {
    req = typeof rawArg === "string" ? JSON.parse(rawArg) : (rawArg || {});
  } catch (_) {
    req = {};
  }

  const originalRef = String(req.ref || "");
  if (!originalRef) return { toast: { text: "No se pudo leer este título.", role: "error" } };

  const stream = await api("/kino/resolve", { ref: originalRef, options: null });
  if (!stream || typeof stream !== "object") return { toast: { text: "No se pudo cargar este contenido.", role: "error" } };
  if (stream.drm || stream.signing || stream.external || stream.embed || stream.clockLive) {
    return { toast: { text: "Este contenido no se puede abrir con otro reproductor.", role: "error" } };
  }

  const items = [];
  const sources = [];
  const addQuality = (label, labelEn, go, source) => {
    items.push({ label: label, labelEn: labelEn, go: go });
    sources.push(source || {});
  };

  if (typeof stream.url === "string" && stream.url) {
    addQuality(
      openWithMenuLabel(stream.label, req.title || "Calidad original"),
      openWithMenuLabel(stream.label, req.title || "Original quality"),
      openWithPlayTarget(req, OPEN_WITH_URL_PREFIX + stream.url).go,
      { url: stream.url }
    );
  }

  const alternatives = Array.isArray(stream.alternatives) ? stream.alternatives : [];
  for (let i = 0; i < alternatives.length && items.length < 8; i++) {
    const alt = alternatives[i];
    if (!alt || typeof alt !== "object") continue;

    const fallback = "Calidad " + (i + 1);
    if (typeof alt.url === "string" && alt.url) {
      addQuality(
        openWithMenuLabel(alt.label, fallback),
        openWithMenuLabel(alt.label, fallback),
        openWithPlayTarget(req, OPEN_WITH_URL_PREFIX + alt.url).go,
        { url: alt.url }
      );
    } else if (typeof alt.ref === "string" && alt.ref) {
      addQuality(
        openWithMenuLabel(alt.label, fallback),
        openWithMenuLabel(alt.label, fallback),
        openWithPlayTarget(req, OPEN_WITH_PREFIX + alt.ref).go,
        { ref: alt.ref }
      );
    } else if (alt.external) {
      // `Abrir con` sólo reenvía URLs públicas; no encadena otro resolver.
      continue;
    }
  }

  if (!items.length) return { toast: { text: "No se encontraron calidades para abrir.", role: "error" } };

  // Varias calidades pueden llamarse igual ("1080p"). Para distinguirlas se agrega el
  // tamaño cuando se puede leer; si no, un número de opción. No se inventan etiquetas.
  const groupKeys = items.map((it) => qualityLabelKey(it.label));
  const groupCounts = new Map();
  for (const key of groupKeys) groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
  const sizes = new Array(items.length).fill("");
  await Promise.all(items.map(async (it, i) => {
    if ((groupCounts.get(groupKeys[i]) || 0) > 1) sizes[i] = await qualitySourceSize(sources[i]);
  }));
  const seen = new Map();
  for (let i = 0; i < items.length; i++) {
    if ((groupCounts.get(groupKeys[i]) || 0) <= 1) continue;
    const n = (seen.get(groupKeys[i]) || 0) + 1;
    seen.set(groupKeys[i], n);
    const suffix = sizes[i] || String(n);
    const baseEs = String(items[i].label || "Calidad").trim();
    const baseEn = String(items[i].labelEn || baseEs).trim();
    items[i].label = (baseEs + " · " + suffix).slice(0, 80);
    items[i].labelEn = (baseEn + " · " + suffix).slice(0, 80);
  }

  return {
    state: {
      view: "quality",
      qualityBack: backView === "more" || backView === "search" || backView === "episodes" ? backView : "main",
      qualityTitle: "Elige calidad",
      qualityItems: items.slice(0, 8)
    },
    focus: "quality-0"
  };
}

// Devuelve SOLO las claves nuevas: Kino fusiona el parche por clave y `ui`/`inputs` los maneja él.
async function moreState(ref, title) {
  const page = await api("/kino/browse", { ref: ref, cursor: null });
  const items = page && Array.isArray(page.items) ? page.items : [];
  return {
    moreRef: ref,
    moreTitle: title,
    moreItems: items,
    moreNext: page && page.next ? page.next : null
  };
}

// Capítulos de una serie: solo la temporada elegida, recortados a lo que la pantalla dibuja.
async function episodesState(ref, seriesId, title, wantSeason) {
  const answer = await api("/kino/episodes", { ref: ref });
  const list = answer && Array.isArray(answer.episodes) ? answer.episodes : [];
  const declared = answer && Array.isArray(answer.seasons) ? answer.seasons : [];

  const bySeason = new Map();
  for (const e of list) {
    if (!e || typeof e.ref !== "string" || !e.ref) continue;
    const n = e.season != null ? Number(e.season) : 1;
    const s = Number.isFinite(n) && n >= 1 && n <= 999 ? Math.floor(n) : 1;
    if (!bySeason.has(s)) bySeason.set(s, { n: s, title: "", c: 0 });
    bySeason.get(s).c++;
  }
  for (const d of declared) {
    if (!d) continue;
    const n = d.number != null ? Number(d.number) : (typeof d.id === "string" ? Number(String(d.id).replace(/[^0-9]/g, "")) : NaN);
    if (!Number.isFinite(n)) continue;
    const key = Math.floor(n);
    if (!bySeason.has(key)) bySeason.set(key, { n: key, title: "", c: 0 });
    const name = typeof d.title === "string" ? d.title : "";
    if (name) bySeason.get(key).title = name.slice(0, 80);
  }
  const seasons = Array.from(bySeason.values()).sort((a, b) => a.n - b.n);
  for (const s of seasons) if (!s.title) s.title = "Temporada " + s.n;

  const wanted = Number(wantSeason);
  const current = seasons.some((x) => x.n === wanted) ? Math.floor(wanted)
    : (seasons.length ? seasons[0].n : 1);

  const items = list
    .filter((e) => {
      if (!e || typeof e.ref !== "string" || !e.ref) return false;
      const n = e.season != null ? Number(e.season) : 1;
      const s = Number.isFinite(n) && n >= 1 && n <= 999 ? Math.floor(n) : 1;
      return s === current;
    })
    .slice(0, 500)
    .map((e) => ({
      s: current,
      n: e.number != null ? Number(e.number) || 0 : 0,
      ref: e.ref,
      title: typeof e.title === "string" ? e.title.slice(0, 200) : ""
    }));

  return {
    episodesRef: ref,
    episodesId: String(seriesId || ""),
    episodesTitle: String(title || ""),
    episodesSeasons: seasons.slice(0, 100),
    episodesSeason: current,
    episodesShown: EPISODES_PAGE,
    episodesItems: items
  };
}

function parseEventArg(raw) {
  try {
    return typeof raw === "string" ? (JSON.parse(raw) || {}) : (raw || {});
  } catch (_) {
    return {};
  }
}

export async function screenEvent(ev) {
  const name = ev && (ev.name != null ? ev.name : ev.event);
  const value = ev && (ev.value != null ? ev.value : ev.arg);
  const state = (ev && ev.state) || {};
  try {
    if (name === "open_with_choose_quality") {
      if (!openWithEnabled()) {
        return { toast: { text: "Abrir con está desactivado. Actívalo en Ajustes.", role: "info" } };
      }
      return await openWithQualityMenu(value != null ? value : ev.arg, state.view);
    }
    if (name === "open_with_pick") {
      const items = Array.isArray(state.qualityItems) ? state.qualityItems : [];
      const idx = Number(value);
      const item = Number.isInteger(idx) && idx >= 0 ? items[idx] : null;
      if (!item || !item.go) return {};
      return { go: item.go };
    }
    if (name === "open") {
      const route = ev && ev.route;
      if (route && route.name === "more") {
        const args = route.args || route.params || {};
        const ref = String(args.ref || state.moreRef || "");
        const title = String(args.title || state.moreTitle || "Ver más");
        if (!ref) return {};
        if (state.moreRef === ref && Array.isArray(state.moreItems) && state.moreItems.length) return { state: { view: "more" } };
        try {
          return { state: Object.assign({ view: "more" }, await moreState(ref, title)) };
        } catch (e) {
          return { toast: { text: "No se pudo abrir esta lista.", role: "error" } };
        }
      }
      if (route && route.name === "episodes") {
        const args = route.args || route.params || {};
        const ref = String(args.ref || state.episodesRef || "");
        const title = String(args.title || state.episodesTitle || "");
        const seriesId = String(args.id || state.episodesId || "");
        if (!ref) return {};
        if (state.episodesRef === ref && Array.isArray(state.episodesItems) && state.episodesItems.length) {
          const back = state.view === "more" || state.view === "search" ? state.view : (state.backView || "main");
          return { state: { view: "episodes", backView: back } };
        }
        try {
          return { state: Object.assign({ view: "episodes", backView: "main" }, await episodesState(ref, seriesId, title)) };
        } catch (e) {
          return { toast: { text: "No se pudieron cargar los capítulos.", role: "error" } };
        }
      }
      if (route && route.name === "search") return { state: { view: "search", searchBack: "main" } };
      return { state: await loadTab("inicio") };
    }
    if (name === "reload") return { state: await loadTab(state.tab || "inicio") };
    if (name === "category") {
      const ref = CATEGORY_TABS.some((c) => c.value === value) ? value : null;
      if (!ref) return {};
      return { state: await loadCategory(ref) };
    }
    if (name === "open_more") {
      const arg = parseEventArg(value);
      const ref = String(arg.ref || "");
      const title = String(arg.title || "Ver más");
      if (!ref) return { toast: { text: "No se pudo abrir esta lista.", role: "error" } };
      try {
        return { state: Object.assign({ view: "more" }, await moreState(ref, title)) };
      } catch (e) {
        return { toast: { text: "No se pudo abrir esta lista.", role: "error" } };
      }
    }
    if (name === "more_load") {
      const ref = String(state.moreRef || "");
      const cursor = state.moreNext || null;
      if (!ref || !cursor) return {};
      try {
        const page = await api("/kino/browse", { ref: ref, cursor: cursor });
        const extra = page && Array.isArray(page.items) ? page.items : [];
        const merged = (Array.isArray(state.moreItems) ? state.moreItems : []).concat(extra);
        const capped = merged.slice(0, MORE_MAX);
        return {
          state: {
            moreItems: capped,
            moreNext: capped.length < merged.length ? null : (page && page.next ? page.next : null)
          }
        };
      } catch (e) {
        return { toast: { text: "No se pudo cargar más.", role: "error" } };
      }
    }
    if (name === "open_episodes") {
      const arg = parseEventArg(value);
      const ref = String(arg.ref || "");
      const seriesId = String(arg.id || "");
      const title = String(arg.title || "");
      if (!ref) return { toast: { text: "No se pudieron cargar los capítulos.", role: "error" } };
      try {
        const backView = state.view === "more" || state.view === "search" ? state.view : "main";
        return { state: Object.assign({ view: "episodes", backView: backView }, await episodesState(ref, seriesId, title)) };
      } catch (e) {
        return { toast: { text: "No se pudieron cargar los capítulos.", role: "error" } };
      }
    }
    if (name === "episode_season") {
      const ref = String(state.episodesRef || "");
      const fromInput = state.inputs && state.inputs["episode-season"];
      const season = Number(value != null && String(value).trim() ? value : fromInput);
      if (!ref || !Number.isFinite(season)) return {};
      try {
        const backView = state.backView === "more" || state.backView === "search" ? state.backView : "main";
        return { state: Object.assign({ view: "episodes", backView: backView }, await episodesState(ref, state.episodesId, state.episodesTitle, season)) };
      } catch (e) {
        return { toast: { text: "No se pudo cambiar de temporada.", role: "error" } };
      }
    }
    if (name === "episodes_more") {
      const shown = Number(state.episodesShown || EPISODES_PAGE) || EPISODES_PAGE;
      return { state: { episodesShown: shown + EPISODES_PAGE } };
    }
    if (name === "back") return { route: { pop: true } };
    if (name === "open_settings") return { state: { view: "settings", settingsBack: state.view === "more" || state.view === "search" || state.view === "episodes" ? state.view : "main" } };
    if (name === "settings_saved") {
      if (!openWithEnabled()) {
        return { toast: { text: "Abrir con desactivado. Los botones ya no aparecen.", role: "info" } };
      }
      const buttons = [];
      if (OPEN_WITH_APK_URL) buttons.push({ label: "Descargar app puente", labelEn: "Download bridge app", event: "download_bridge", variant: "primary" });
      buttons.push({ label: "Entendido", labelEn: "Got it", variant: "text" });
      return {
        dialog: {
          title: "Abrir con activado",
          titleEn: "Open with enabled",
          body: "Recuerda que Abrir con necesita la app puente instalada. El plugin no puede comprobar si está instalada; si no la tienes, instálala antes de usarlo.",
          bodyEn: "Remember that Open with needs the bridge app installed. The plugin cannot check whether it is installed; if you do not have it, install it before using it.",
          buttons: buttons
        }
      };
    }
    if (name === "download_bridge") {
      if (!OPEN_WITH_APK_URL) {
        return { toast: { text: "Aún no hay enlace de descarga del APK. Lo agregaremos pronto.", role: "info" } };
      }
      return { go: { url: { href: OPEN_WITH_APK_URL, title: "Descargar app puente" } } };
    }
    if (name === "go_back") {
      if (state.view === "quality") {
        const back = state.qualityBack === "more" || state.qualityBack === "search" || state.qualityBack === "episodes" ? state.qualityBack : "main";
        return { state: { view: back, qualityItems: null, qualityTitle: null } };
      }
      if (state.view === "settings") {
        const back = state.settingsBack === "more" || state.settingsBack === "search" || state.settingsBack === "episodes" ? state.settingsBack : "main";
        return { state: { view: back } };
      }
      const back = state.backView === "more" || state.backView === "search" ? state.backView : "main";
      if (back === "main" && !Array.isArray(state.rows)) {
        try {
          return { state: Object.assign({ view: "main" }, await loadTab("inicio")) };
        } catch (e) {
          return { close: true };
        }
      }
      return { state: { view: back } };
    }
    if (name === "open_search") {
      return {
        state: {
          view: "search",
          searchBack: state.view === "more" ? "more" : "main",
          searchWithin: null,
          searchQuery: "",
          searchTyped: "",
          searchResults: null
        }
      };
    }
    if (name === "open_search_within") {
      const within = String(value || state.moreRef || "");
      return {
        state: {
          view: "search",
          searchBack: "more",
          searchWithin: within || null,
          searchQuery: "",
          searchTyped: "",
          searchResults: null
        }
      };
    }
    if (name === "close_search") return { state: { view: state.searchBack === "more" ? "more" : "main" } };
    if (name === "search") {
      const raw = value != null && String(value).trim()
        ? String(value)
        : (state.searchTyped || (state.inputs && state.inputs.q) || "");
      const q = String(raw).trim().slice(0, 200);
      if (!q) return { state: { searchQuery: "", searchResults: null } };
      try {
        const found = await search({ q: q, type: "any", within: state.searchWithin || undefined });
        const items = Array.isArray(found) ? found : (found && Array.isArray(found.items) ? found.items : []);
        return { state: { searchQuery: q, searchTyped: q, searchResults: items } };
      } catch (e) {
        return { toast: { text: "No se pudo buscar. Intenta de nuevo.", role: "error" } };
      }
    }
    return {};
  } catch (e) {
    return {
      state: { ready: true, error: true },
      toast: { text: "No se pudo cargar el contenido", role: "error" }
    };
  }
}
