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
                  children: [
                    { type: "ElevatedButton", key: "hero-play-" + it.id, icon: "play", borderRadius: "full", labelText: "Ver ahora", labelTextEn: "Watch now", onPressed: { go: { play: target } } },
                    openWithButton(it, "hero-open-with-" + it.id),
                    { type: "IconButton", key: "hero-info-" + it.id, icon: "info", labelText: "Detalles", labelTextEn: "Details", onPressed: { go: { title: target } } }
                  ]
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
    hidden: !it || it.kind === "series",
    onPressed: { event: "open_with_choose_quality", arg: JSON.stringify(openWithRequest(it)) }
  };
}

function titleCardWithOpenWith(it, key, size) {
  const children = [{ type: "titleCard", key: key + "-card", item: it, size: size || "medium" }];
  if (it && it.kind !== "series") children.push(openWithButton(it, key + "-open-with"));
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
function backAppBar(title, searchEvent, searchArg) {
  const actions = [];
  if (searchEvent) {
    actions.push({ type: "IconButton", key: "route-search", icon: "search", labelText: "Buscar", labelTextEn: "Search", onPressed: { event: searchEvent, arg: searchArg } });
  }
  return {
    type: "AppBar",
    title: title,
    mergeWithKinoBar: true,
    dense: true,
    leading: { type: "IconButton", icon: "arrow_back", labelText: "Atrás", labelTextEn: "Back", onPressed: "back" },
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
    return { type: "emptyState", icon: "search", title: "Buscar en Movp", titleEn: "Search Movp", text: "Escribe un título y pulsa buscar.", textEn: "Type a title and press search." };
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

export async function screen(ctx) {
  const s = (ctx && ctx.state) || {};
  const route = (ctx && ctx.route) || {};
  const routeName = route.name || "main";

  if (routeName === "search") return { type: "Scaffold", appBar: searchAppBar(), body: searchBody(s) };
  if (routeName === "more") {
    return { type: "Scaffold", appBar: backAppBar("Ver más", "open_search_within", String(s.moreRef || "")), body: moreBody(s) };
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

function openWithPlayTarget(req, refValue) {
  return {
    go: {
      play: {
        ref: refValue,
        kind: req.kind,
        id: req.id,
        title: req.title,
        adult: req.adult === true
      }
    }
  };
}

function openWithMenuLabel(label, fallback) {
  const text = String(label || fallback || "").trim();
  return text.slice(0, 40) || String(fallback || "Calidad").slice(0, 40);
}

async function openWithQualityMenu(rawArg) {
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

  if (typeof stream.url === "string" && stream.url) {
    items.push({
      label: openWithMenuLabel(stream.label, req.title || "Calidad original"),
      labelEn: openWithMenuLabel(stream.label, req.title || "Original quality"),
      onTap: openWithPlayTarget(req, OPEN_WITH_URL_PREFIX + stream.url)
    });
  }

  const alternatives = Array.isArray(stream.alternatives) ? stream.alternatives : [];
  for (let i = 0; i < alternatives.length && items.length < 8; i++) {
    const alt = alternatives[i];
    if (!alt || typeof alt !== "object") continue;

    const fallback = "Calidad " + (i + 1);
    if (typeof alt.url === "string" && alt.url) {
      items.push({
        label: openWithMenuLabel(alt.label, fallback),
        labelEn: openWithMenuLabel(alt.label, fallback),
        onTap: openWithPlayTarget(req, OPEN_WITH_URL_PREFIX + alt.url)
      });
    } else if (typeof alt.ref === "string" && alt.ref) {
      items.push({
        label: openWithMenuLabel(alt.label, fallback),
        labelEn: openWithMenuLabel(alt.label, fallback),
        onTap: openWithPlayTarget(req, OPEN_WITH_PREFIX + alt.ref)
      });
    } else if (alt.external) {
      // `Abrir con` sólo reenvía URLs públicas; no encadena otro resolver.
      continue;
    }
  }

  if (!items.length) return { toast: { text: "No se encontraron calidades para abrir.", role: "error" } };

  return {
    menu: {
      title: "Elige calidad",
      titleEn: "Choose quality",
      items: items.slice(0, 8)
    }
  };
}

async function moreState(ref, title, state) {
  const page = await api("/kino/browse", { ref: ref, cursor: null });
  const items = page && Array.isArray(page.items) ? page.items : [];
  return Object.assign({}, state, {
    moreRef: ref,
    moreTitle: title,
    moreItems: items,
    moreNext: page && page.next ? page.next : null
  });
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
    if (name === "open_with_choose_quality") return await openWithQualityMenu(value != null ? value : ev.arg);
    if (name === "open") {
      const route = ev && ev.route;
      if (route && route.name === "more") {
        const args = route.args || {};
        const ref = String(args.ref || state.moreRef || "");
        const title = String(args.title || state.moreTitle || "Ver más");
        if (!ref) return {};
        if (state.moreRef === ref && Array.isArray(state.moreItems) && state.moreItems.length) return {};
        try {
          return { state: await moreState(ref, title, state) };
        } catch (e) {
          return { toast: { text: "No se pudo abrir esta lista.", role: "error" } };
        }
      }
      if (route && route.name === "search") return {};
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
        return { state: await moreState(ref, title, state), route: { push: "more", params: { ref: ref } } };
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
        return {
          state: Object.assign({}, state, {
            moreItems: (Array.isArray(state.moreItems) ? state.moreItems : []).concat(extra),
            moreNext: page && page.next ? page.next : null
          })
        };
      } catch (e) {
        return { toast: { text: "No se pudo cargar más.", role: "error" } };
      }
    }
    if (name === "back") return { route: { pop: true } };
    if (name === "open_search") {
      return { state: Object.assign({}, state, { searchWithin: null, searchQuery: "", searchResults: null }), route: { push: "search" } };
    }
    if (name === "open_search_within") {
      const within = String(value || state.moreRef || "");
      return { state: Object.assign({}, state, { searchWithin: within || null, searchQuery: "", searchResults: null }), route: { push: "search" } };
    }
    if (name === "close_search") return { route: { pop: true } };
    if (name === "search") {
      const typed = value != null && String(value).trim() ? String(value) : (state.inputs && state.inputs.q);
      const q = String(typed == null ? "" : typed).trim().slice(0, 200);
      if (!q) return { state: Object.assign({}, state, { searchQuery: "", searchResults: null }) };
      try {
        const found = await search({ q: q, type: "any", within: state.searchWithin || undefined });
        const items = Array.isArray(found) ? found : (found && Array.isArray(found.items) ? found.items : []);
        return { state: Object.assign({}, state, { searchQuery: q, searchResults: items }) };
      } catch (e) {
        return { toast: { text: "No se pudo buscar. Intenta de nuevo.", role: "error" } };
      }
    }
    return {};
  } catch (e) {
    return {
      state: Object.assign({}, state, { ready: true, error: true }),
      toast: { text: "No se pudo cargar el contenido", role: "error" }
    };
  }
}
