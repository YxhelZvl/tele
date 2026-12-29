// TeleLatino (solo TV en vivo) para Kino.
// Habla exclusivamente con telelatino-server, que firma y proxyfica el HLS.

const URL_BASE = "https://fix-occasionally-writings-autos.trycloudflare.com";

function baseUrl() {
  return URL_BASE.replace(/\/+$/, "");
}

async function api(path) {
  const res = await kino.fetch(baseUrl() + path, { headers: { Accept: "application/json" } });
  if (!res.ok) throw kino.error("unavailable", "El servidor TeleLatino respondio " + res.status);
  const body = await res.json();
  if (!body || body.ok !== true) {
    throw kino.error((body && body.code) || "unavailable", (body && body.message) || "Error del servidor TeleLatino");
  }
  return body.data;
}

function channelItem(ch) {
  const item = {
    id: String(ch.id),
    title: String(ch.title || ""),
    kind: "live",
    ref: String(ch.ref),
  };
  if (ch.number !== undefined && ch.number !== null) item.number = ch.number;
  if (ch.categoryId) item.categoryId = String(ch.categoryId);
  if (ch.poster) {
    item.poster = String(ch.poster);
    item.logo = String(ch.poster);
  }
  return item;
}

export async function search(input) {
  const q = typeof input === "string" ? input : (input && input.q) || "";
  if (!q) return [];
  const data = await api("/api/live/search?q=" + encodeURIComponent(q) + "&page=1&size=100");
  return (data.items || []).map(channelItem);
}

export async function liveCategories() {
  const data = await api("/api/live/categories");
  return data.map((cat) => ({ id: String(cat.id), title: String(cat.title || "") }));
}

export async function liveChannels({ categoryId, cursor } = {}) {
  const page = cursor ? String(cursor) : "1";
  const data = await api(
    "/api/live/channels?category=" +
      encodeURIComponent(categoryId || "") +
      "&page=" +
      encodeURIComponent(page) +
      "&size=100"
  );
  return {
    items: (data.items || []).map(channelItem),
    next: data.next || undefined,
  };
}

export async function guide({ channelIds } = {}) {
  const ids = (channelIds || []).join(",");
  if (!ids) return [];
  const data = await api("/api/live/guide?ids=" + encodeURIComponent(ids));
  const out = [];
  for (const program of data || []) {
    out.push({
      channelId: program.channelId,
      title: program.title || "",
      start: program.start,
      end: program.end,
      description: program.description || undefined,
    });
  }
  return out;
}

export async function resolve(ref) {
  const text = String(ref);
  const cut = text.indexOf(":");
  const kind = cut >= 0 ? text.slice(0, cut) : "live";
  const code = cut >= 0 ? text.slice(cut + 1) : text;
  if (kind !== "live" || !code) throw kino.error("not_found", "Canal TeleLatino inválido");
  const data = await api("/api/resolve?code=" + encodeURIComponent(code) + "&kind=live");
  const url = data.playlist ? baseUrl() + data.playlist : data.url;
  return {
    url,
    mime: data.mime || "application/vnd.apple.mpegurl",
    headers: data.headers || {},
  };
}

// ---------------------------------------------------------------------------
// Pantalla propia (apiVersion 14+): categorías + canales en vivo
// ---------------------------------------------------------------------------

const PAGE_SIZE = 100;
const MAX_ITEMS = 100;

function txt(value, style, extra) {
  const node = { type: "Text", text: String(value || "") };
  if (style) node.style = style;
  if (extra) Object.assign(node, extra);
  return node;
}

function bar(opts) {
  const node = {
    type: "AppBar",
    mergeWithKinoBar: true,
    dense: true,
    title: opts.title,
    leading: opts.leading,
  };
  if (opts.actions && opts.actions.length) node.actions = opts.actions.slice(0, 4);
  return node;
}

function scaffold(appBar, body, onBack) {
  const node = { type: "Scaffold", appBar, body };
  if (onBack) node.onBack = onBack;
  return node;
}

function errorBlock(message) {
  return {
    type: "Column",
    key: "error",
    gap: 8,
    crossAxisAlignment: "center",
    children: [
      { type: "errorState", title: "No se pudo cargar", text: String(message || "Inténtalo de nuevo."), icon: "error" },
      { type: "ElevatedButton", key: "retry", labelText: "Reintentar", icon: "refresh", onPressed: "refresh" },
    ],
  };
}

function canShowImage(url) {
  if (!url) return false;
  if (/^https:\/\//i.test(String(url))) return true;
  return typeof kino !== "undefined" && kino.screen && kino.screen.httpImages === true;
}

function categoryRail(cats, selected) {
  if (!cats.length) return null;
  const cards = cats.map((cat, index) => ({
    type: "Card",
    flush: true,
    key: "cat-" + index,
    width: 160,
    onTap: { event: "category", arg: String(cat.id) },
    children: [{
      type: "Column",
      padding: 12,
      gap: 4,
      crossAxisAlignment: "start",
      children: [{ type: "Icon", name: "tv" }, txt(cat.title, "h5", { maxLines: 2 })],
    }],
  }));
  return {
    type: "SingleChildScrollView",
    direction: "horizontal",
    children: [{ type: "Row", gap: 8, children: cards }],
  };
}

function channelTile(ch, index) {
  const item = channelItem(ch);
  const children = [];
  if (canShowImage(item.poster)) {
    children.push({ type: "Image", url: item.poster, aspect: "16:9", fit: "cover", width: 160 });
  } else {
    children.push({ type: "Icon", name: "tv" });
  }
  children.push(txt(item.title, "caption", { maxLines: 2 }));
  return {
    type: "Card",
    flush: true,
    key: "ch-" + index,
    width: 168,
    onTap: {
      go: {
        play: { ref: item.ref, kind: "live", id: item.id, title: item.title },
      },
    },
    children: [{ type: "Column", padding: 8, gap: 6, crossAxisAlignment: "start", children }],
  };
}

function mainView(state) {
  const s = state || {};
  const cats = Array.isArray(s.cats) ? s.cats : [];
  const items = Array.isArray(s.items) ? s.items : [];
  const list = [];
  if (s.error) list.push(errorBlock(s.error));
  else if (!items.length) list.push({ type: "Skeleton", shape: "card", width: 160 });
  else {
    list.push({
      type: "SingleChildScrollView",
      direction: "horizontal",
      children: [{ type: "Row", gap: 8, children: items.slice(0, MAX_ITEMS).map(channelTile) }],
    });
    if (s.next) {
      list.push({
        type: "ElevatedButton",
        key: "more",
        labelText: "Ver más canales",
        labelTextEn: "More channels",
        icon: "expand_more",
        onPressed: "more",
      });
    }
  }
  const rail = categoryRail(cats, s.cat);
  const children = [
    {
      type: "TextField",
      key: "q",
      kind: "search",
      labelText: "Buscar en TeleLatino",
      hintText: "Nombre del canal",
      maxLength: 200,
      trailingIcon: "search",
      trailingLabel: "Buscar",
      onSubmitted: { event: "search" },
      onTrailingTap: { event: "search" },
    },
  ];
  if (rail) {
    children.push(txt("Categorías", "h5"));
    children.push(rail);
  }
  children.push(txt(s.catTitle || "Canales", "h5"));
  children.push({ type: "Column", key: "list", gap: 12, children: list });
  return scaffold(
    bar({
      title: "TeleLatino TV",
      leading: { type: "IconButton", icon: "close", labelText: "Cerrar", labelTextEn: "Close", onPressed: { close: true } },
      actions: [{ type: "IconButton", icon: "search", labelText: "Buscar", labelTextEn: "Search", onPressed: { ui: [{ focus: "q" }] } }],
    }),
    {
      type: "SingleChildScrollView",
      children: [{ type: "Column", padding: 16, gap: 12, children }],
    },
    { event: "back" }
  );
}

async function loadChannels(cat, page) {
  const data = await api(
    "/api/live/channels?category=" + encodeURIComponent(cat || "") + "&page=" + page + "&size=" + PAGE_SIZE
  );
  return {
    items: data.items || [],
    next: data.next || null,
    page,
  };
}

async function loadFront() {
  const cats = await api("/api/live/categories");
  const first = cats.length ? String(cats[0].id) : "";
  const catTitle = cats.length ? cats[0].title : "Canales";
  const page = await loadChannels(first, 1);
  return {
    cats,
    cat: first,
    catTitle,
    items: page.items.slice(0, MAX_ITEMS),
    next: page.next,
    page: 1,
    error: null,
  };
}

export async function screen({ state } = {}) {
  return mainView(state || {});
}

export async function screenEvent(ev) {
  const name = ev && ev.name;
  const state = (ev && ev.state) || {};
  const value = ev && ev.value;
  const arg = ev && ev.arg;

  if (name === "open" || name === "refresh") {
    try {
      const front = await loadFront();
      return { state: front };
    } catch (e) {
      return { state: { cats: [], cat: "", items: [], next: null, page: 1, error: String((e && e.message) || e) } };
    }
  }

  if (name === "category") {
    const cat = String(value || arg || "");
    const found = (state.cats || []).find((c) => String(c.id) === cat);
    try {
      const page = await loadChannels(cat, 1);
      return {
        state: {
          cat,
          catTitle: (found && found.title) || "Canales",
          items: page.items.slice(0, MAX_ITEMS),
          next: page.next,
          page: 1,
          error: null,
        },
      };
    } catch (e) {
      return { state: { cat, catTitle: (found && found.title) || "Canales", items: [], next: null, page: 1, error: String((e && e.message) || e) } };
    }
  }

  if (name === "more") {
    const page = Number(state.page || 1) + 1;
    try {
      const data = await loadChannels(state.cat || "", page);
      const items = (Array.isArray(state.items) ? state.items : []).concat(data.items).slice(0, MAX_ITEMS);
      return { state: { items, page, next: data.next } };
    } catch (e) {
      return { toast: String((e && e.message) || e) };
    }
  }

  if (name === "search") {
    const q = String(value || (state.inputs && state.inputs.q) || "").trim();
    if (!q) return { ui: [{ focus: "q" }] };
    try {
      const data = await api("/api/live/search?q=" + encodeURIComponent(q) + "&page=1&size=100");
      return {
        state: {
          cat: "",
          catTitle: 'Resultados: "' + q.slice(0, 40) + '"',
          items: (data.items || []).slice(0, MAX_ITEMS),
          next: null,
          page: 1,
          error: null,
        },
      };
    } catch (e) {
      return { state: { cat: "", catTitle: "Resultados", items: [], next: null, page: 1, error: String((e && e.message) || e) } };
    }
  }

  if (name === "back") {
    const front = await loadFront();
    return { state: front };
  }

  return null;
}
