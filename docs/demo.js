(function () {
  'use strict';

  var SAMPLE_APP = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Pocket Board sample app</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Inter, system-ui, -apple-system, "Segoe UI", sans-serif; background: #f3f3f0; color: #0a0a0a; min-height: 100vh; padding: clamp(16px, 4vw, 36px); -webkit-font-smoothing: antialiased; }
  .app { max-width: 820px; margin: 0 auto; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: clamp(22px, 5vw, 44px); }
  .brand { font-family: "Arial Black", Arial, sans-serif; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; background: #000; color: #fff; border-radius: 4px; padding: 8px 11px; }
  .badge { font-size: 10px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; border: 1px solid #000; border-radius: 20px; padding: 5px 10px; white-space: nowrap; }
  h1 { font-family: "Arial Black", Arial, sans-serif; font-size: clamp(30px, 8vw, 64px); line-height: .96; letter-spacing: -.03em; text-transform: uppercase; margin-bottom: 12px; max-width: 12ch; }
  .sub { font-size: clamp(13px, 2.2vw, 15px); line-height: 1.6; color: #444; max-width: 48ch; margin-bottom: 24px; }
  .grid { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); gap: 12px; }
  .card { background: #fff; border: 1.5px solid #000; border-radius: 6px; padding: clamp(14px, 3vw, 20px); min-width: 0; }
  .card.dark { background: #000; color: #fff; }
  .label { font-size: 10px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; opacity: .65; margin-bottom: 12px; }
  .tasks { display: grid; gap: 8px; }
  .task { display: flex; align-items: center; gap: 10px; border: 1px solid #d7d7d2; border-radius: 5px; padding: 10px 11px; cursor: pointer; user-select: none; font-size: 13px; line-height: 1.3; }
  .task input { appearance: none; -webkit-appearance: none; width: 17px; height: 17px; flex: none; border: 1.5px solid #000; border-radius: 3px; display: grid; place-items: center; cursor: pointer; }
  .task input:checked { background: #000; }
  .task input:checked::after { content: ""; width: 8px; height: 4px; border-left: 2px solid #fff; border-bottom: 2px solid #fff; transform: rotate(-45deg) translateY(-1px); }
  .task:has(input:checked) { background: #f3f3f0; color: #777; }
  .build { display: flex; flex-direction: column; }
  .big { font-family: "Arial Black", Arial, sans-serif; font-size: clamp(38px, 10vw, 68px); line-height: .9; letter-spacing: -.04em; margin: 2px 0 8px; }
  .dark .label { opacity: .6; }
  .meter { height: 8px; border-radius: 20px; background: rgba(255,255,255,.18); overflow: hidden; margin: 14px 0 10px; }
  .meter i { display: block; height: 100%; width: 0%; background: #fff; border-radius: 20px; transition: width .35s ease; }
  .status { font-size: 12px; line-height: 1.5; color: rgba(255,255,255,.72); min-height: 36px; margin-bottom: 14px; }
  .run { appearance: none; border: 0; border-radius: 4px; background: #fff; color: #000; font-weight: 800; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; padding: 11px 14px; cursor: pointer; align-self: flex-start; }
  .run:hover { background: #e2e2e2; }
  .run:disabled { opacity: .55; cursor: default; }
  .foot { margin-top: 16px; font-size: 11px; color: #777; line-height: 1.5; }
  @media (max-width: 560px) { .grid { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <main class="app">
    <div class="top">
      <span class="brand">Pocket Board</span>
      <span class="badge">Sample web app</span>
    </div>
    <h1>Ship it everywhere.</h1>
    <p class="sub">This little app is running inside a sandboxed preview. It is the same kind of web build that WonderWrap wraps for Android, iOS, Windows, macOS and Linux.</p>
    <div class="grid">
      <section class="card">
        <p class="label">Build checklist</p>
        <div class="tasks" id="tasks">
          <label class="task"><input type="checkbox" checked /> App name + package ID</label>
          <label class="task"><input type="checkbox" checked /> Icons and splash screen</label>
          <label class="task"><input type="checkbox" /> Android APK + AAB</label>
          <label class="task"><input type="checkbox" /> iOS IPA</label>
          <label class="task"><input type="checkbox" /> Windows + macOS + Linux</label>
        </div>
      </section>
      <section class="card dark build">
        <p class="label">Build status</p>
        <div class="big" id="pct">40%</div>
        <div class="meter"><i id="bar"></i></div>
        <p class="status" id="status">2 of 5 steps ready. Tick the rest, then hit build.</p>
        <button class="run" id="run" type="button">Run build</button>
      </section>
    </div>
    <p class="foot">No network calls and no uploads. This demo app is a single HTML document.</p>
  </main>
  <script>
    (function () {
      var boxes = Array.prototype.slice.call(document.querySelectorAll('#tasks input'));
      var pct = document.getElementById('pct');
      var bar = document.getElementById('bar');
      var status = document.getElementById('status');
      var run = document.getElementById('run');
      function update() {
        var done = boxes.filter(function (b) { return b.checked; }).length;
        var p = Math.round(done / boxes.length * 100);
        pct.textContent = p + '%';
        bar.style.width = p + '%';
        if (done === boxes.length) status.textContent = 'All targets configured. Ready to wrap.';
        else status.textContent = done + ' of ' + boxes.length + ' steps ready. ' + (done < 2 ? 'Tick a few steps, then hit build.' : 'Tick the rest, then hit build.');
      }
      boxes.forEach(function (b) { b.addEventListener('change', update); });
      run.addEventListener('click', function () {
        boxes.forEach(function (b) { b.checked = true; });
        update();
        run.disabled = true;
        status.textContent = 'Building APK, AAB, IPA, EXE, MSI, DMG and AppImage…';
        var steps = 0;
        var words = ['Packing assets…', 'Signing Android artifacts…', 'Building desktop bundles…'];
        var timer = setInterval(function () {
          steps++;
          if (steps <= words.length) { status.textContent = words[steps - 1]; return; }
          clearInterval(timer);
          status.textContent = 'Done. Artifacts are ready in wonderwrap-dist/.';
          run.disabled = false;
          run.textContent = 'Run again';
        }, 550);
      });
      update();
    })();
  <\/script>
</body>
</html>`;

  var MAX_FILES = 500;
  var MAX_BYTES = 40 * 1024 * 1024;
  var REPO_MAX_FILES = 80;
  var REPO_MAX_BYTES = 12 * 1024 * 1024;

  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };

  var preview = $('#preview');
  var frameWrap = $('#stage-frame');
  var urlEl = $('#stage-url');
  var metaEl = $('#stage-meta');
  var errorEl = $('#demo-error');
  var loadingEl = $('#stage-loading');
  var loadingTextEl = $('#stage-loading-text');
  var repoForm = $('#repo-form');
  var repoSubmit = $('#repo-submit');
  var repoInput = $('#repo-url');
  var repoRootRow = $('#repo-root-row');
  var repoRootSelect = $('#repo-root');

  if (!preview || !frameWrap) return;

  var state = { html: '', files: null, slug: 'sample', repoInfo: null, repoFullList: null };

  /* ---------- small UI helpers ---------- */

  function setLoading(show, text) {
    if (!loadingEl) return;
    if (show) {
      if (text) loadingTextEl.textContent = text;
      loadingEl.hidden = false;
    } else {
      loadingEl.hidden = true;
    }
  }

  function showError(message) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function clearError() {
    if (!errorEl) return;
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  function friendlyError(err) {
    if (err && err.message) return err.message;
    return 'Something went wrong while loading the preview.';
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /* ---------- preview commit ---------- */

  function commitPreview(html, info) {
    state.html = html;
    if (info.files) state.files = info.files;
    state.slug = info.slug || 'app';
    preview.srcdoc = html;
    if (urlEl) urlEl.textContent = 'wonderwrap://preview/' + (info.slug || 'app');
    if (metaEl) metaEl.textContent = info.meta || '';
    clearError();
    setLoading(false);
  }

  function loadSample(showLoading) {
    if (showLoading) setLoading(true, 'Loading sample app...');
    var sampleFiles = new Map();
    sampleFiles.set('index.html', { bytes: encodeText(SAMPLE_APP), size: 0 });
    commitPreview(SAMPLE_APP, { slug: 'sample', meta: 'Built-in sample, interactive', files: sampleFiles });
  }

  /* ---------- tabs ---------- */

  var tabs = $$('.demo-tab');
  var panes = $$('.tab-pane');

  function selectTab(name) {
    tabs.forEach(function (tab) {
      var on = tab.getAttribute('data-tab') === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    panes.forEach(function (pane) {
      var on = pane.getAttribute('data-pane') === name;
      pane.classList.toggle('active', on);
      pane.hidden = !on;
    });
    clearError();
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () {
      selectTab(tab.getAttribute('data-tab'));
    });
    tab.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      var next = (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].focus();
      selectTab(tabs[next].getAttribute('data-tab'));
    });
  });

  var loadSampleBtn = $('#load-sample');
  if (loadSampleBtn) {
    loadSampleBtn.addEventListener('click', function () {
      selectTab('sample');
      loadSample(true);
    });
  }

  /* ---------- devices / reload / open ---------- */

  $$('.device-switch button').forEach(function (button) {
    button.addEventListener('click', function () {
      var width = button.getAttribute('data-width');
      $$('.device-switch button').forEach(function (other) {
        var on = other === button;
        other.classList.toggle('active', on);
        other.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      frameWrap.style.setProperty('--preview-w', width === 'full' ? '100%' : width + 'px');
    });
  });

  var reloadBtn = $('#reload-btn');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', function () {
      if (!state.html) return;
      setLoading(true, 'Reloading preview…');
      preview.srcdoc = '';
      window.setTimeout(function () {
        preview.srcdoc = state.html;
        setLoading(false);
      }, 60);
    });
  }

  var openBtn = $('#open-btn');
  if (openBtn) {
    openBtn.addEventListener('click', function () {
      if (!state.html) return;
      var url = URL.createObjectURL(new Blob([state.html], { type: 'text/html' }));
      window.open(url, '_blank', 'noopener');
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    });
  }

  /* ---------- path + mime helpers ---------- */

  function normalizePath(input) {
    var raw = String(input || '').replace(/\\/g, '/').replace(/^\/+/, '');
    var parts = [];
    raw.split('/').forEach(function (segment) {
      if (!segment || segment === '.') return;
      if (segment === '..') { if (parts.length) parts.pop(); return; }
      parts.push(segment);
    });
    return parts.join('/');
  }

  function dirname(path) {
    var index = path.lastIndexOf('/');
    return index === -1 ? '' : path.slice(0, index);
  }

  function safeDecode(value) {
    try { return decodeURIComponent(value); } catch (error) { return value; }
  }

  function stripCommonRoot(files) {
    var keys = Array.from(files.keys());
    if (keys.length === 0) return files;
    var root = null;
    for (var i = 0; i < keys.length; i++) {
      var slash = keys[i].indexOf('/');
      if (slash === -1) return files;
      var first = keys[i].slice(0, slash);
      if (root === null) root = first;
      else if (root !== first) return files;
    }
    if (!root) return files;
    var out = new Map();
    keys.forEach(function (key) { out.set(key.slice(root.length + 1), files.get(key)); });
    return out;
  }

  function pickEntry(files) {
    var htmls = Array.from(files.keys()).filter(function (path) { return /\.html?$/i.test(path); });
    if (htmls.length === 0) return null;
    htmls.sort(function (a, b) {
      var aIndex = /(^|\/)index\.html?$/i.test(a) ? 0 : 1;
      var bIndex = /(^|\/)index\.html?$/i.test(b) ? 0 : 1;
      if (aIndex !== bIndex) return aIndex - bIndex;
      var aDepth = a.split('/').length;
      var bDepth = b.split('/').length;
      if (aDepth !== bDepth) return aDepth - bDepth;
      return a.length - b.length || a.localeCompare(b);
    });
    return htmls[0];
  }

  function mimeFor(path) {
    var ext = (path.split('.').pop() || '').toLowerCase();
    var map = {
      html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
      json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
      woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', eot: 'application/vnd.ms-fontobject',
      mp4: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
      txt: 'text/plain', xml: 'application/xml', webmanifest: 'application/manifest+json', wasm: 'application/wasm'
    };
    return map[ext] || 'application/octet-stream';
  }

  function decodeText(bytes) {
    if (typeof bytes === 'string') return bytes;
    return new TextDecoder('utf-8').decode(bytes);
  }

  function encodeText(text) {
    return new TextEncoder().encode(text);
  }

  function bytesToBase64(bytes) {
    var source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var out = '';
    var chunk = 0x8000;
    for (var i = 0; i < source.length; i += chunk) {
      out += String.fromCharCode.apply(null, source.subarray(i, i + chunk));
    }
    return btoa(out);
  }

  function dataUrlFromBytes(bytes, mime) {
    return 'data:' + mime + ';base64,' + bytesToBase64(bytes);
  }

  /* ---------- local file resolution + rewriting ---------- */

  function resolveLocal(ref, basePath, files) {
    if (!ref) return null;
    var value = String(ref).trim();
    if (!value) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return null;
    var clean = value.split('#')[0].split('?')[0];
    if (!clean) return null;
    clean = safeDecode(clean);
    var combined = clean.charAt(0) === '/' ? clean.slice(1) : (basePath ? basePath + '/' + clean : clean);
    var normalized = normalizePath(combined);
    if (files.has(normalized)) return normalized;
    return null;
  }

  function dataUrlFor(files, path, ctx) {
    if (Object.prototype.hasOwnProperty.call(ctx.dataCache, path)) return ctx.dataCache[path];
    var entry = files.get(path);
    if (!entry) return null;
    var bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
    var mime = mimeFor(path);
    var url;
    if (/\.css$/i.test(path)) {
      var css = rewriteCss(decodeText(bytes), dirname(path), files, ctx, 0);
      url = dataUrlFromBytes(encodeText(css), 'text/css;charset=utf-8');
    } else {
      url = dataUrlFromBytes(bytes, mime);
    }
    ctx.dataCache[path] = url;
    return url;
  }

  // baseDir is the directory the CSS lives in (used to resolve relative url() and @import).
  function rewriteCss(css, baseDir, files, ctx, depth) {
    if (!css || depth > 6) return css;
    css = css.replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;]*);/gi, function (match, quote, ref, media) {
      var target = resolveLocal(ref, baseDir, files);
      if (!target || !/\.css$/i.test(target)) return match;
      var imported = rewriteCss(decodeText(files.get(target).bytes), dirname(target), files, ctx, depth + 1);
      var condition = (media || '').trim();
      return condition ? '@media ' + condition + ' {\n' + imported + '\n}' : imported;
    });
    css = css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, function (match, quote, ref) {
      var value = ref.trim();
      if (!value || /^(?:data:|blob:|https?:|\/\/|#)/i.test(value)) return match;
      var target = resolveLocal(value, baseDir, files);
      if (!target) return match;
      var url = dataUrlFor(files, target, ctx);
      return url ? 'url("' + url + '")' : match;
    });
    return css;
  }

  function moduleDataUrlFor(files, path, ctx, depth) {
    if (Object.prototype.hasOwnProperty.call(ctx.moduleCache, path)) return ctx.moduleCache[path];
    if (depth > 5) return null;
    var entry = files.get(path);
    if (!entry) return null;
    var code = decodeText(entry.bytes);
    code = code.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])((?:\.{1,2}\/|\/)[^"']+)\2/g, function (match, prefix, quote, spec) {
      var target = resolveLocal(spec, dirname(path), files);
      if (!target) return match;
      var url = moduleDataUrlFor(files, target, ctx, depth + 1);
      return url ? prefix + JSON.stringify(url) : match;
    });
    var dataUrl = dataUrlFromBytes(encodeText(code), 'text/javascript;charset=utf-8');
    ctx.moduleCache[path] = dataUrl;
    return dataUrl;
  }

  function rewriteSrcset(value, basePath, files, ctx) {
    return String(value).split(',').map(function (part) {
      var bits = part.trim().split(/\s+/);
      if (!bits[0]) return '';
      var target = resolveLocal(bits[0], basePath, files);
      if (target) {
        var url = dataUrlFor(files, target, ctx);
        if (url) bits[0] = url;
      }
      return bits.join(' ');
    }).join(', ');
  }

  function buildPreview(files, entryPath) {
    var ctx = { dataCache: Object.create(null), moduleCache: Object.create(null) };
    var basePath = dirname(entryPath);
    var raw = decodeText(files.get(entryPath).bytes);
    var doc = new DOMParser().parseFromString(raw, 'text/html');

    // Preview content should fully resolve locally; drop base tags and CSP meta.
    $$('base', doc).forEach(function (el) { el.remove(); });
    $$('meta[http-equiv]', doc).forEach(function (meta) {
      if (/^content-security-policy$/i.test(meta.getAttribute('http-equiv') || '')) meta.remove();
    });

    $$('link[href]', doc).forEach(function (link) {
      var rel = (link.getAttribute('rel') || '').toLowerCase();
      var target = resolveLocal(link.getAttribute('href'), basePath, files);
      if (!target) return;
      if (rel.split(/\s+/).indexOf('stylesheet') !== -1) {
        var css = rewriteCss(decodeText(files.get(target).bytes), dirname(target), files, ctx, 0);
        var style = doc.createElement('style');
        var media = link.getAttribute('media');
        if (media) style.setAttribute('media', media);
        style.textContent = css;
        link.replaceWith(style);
        return;
      }
      if (/(^|\s)(icon|shortcut|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)(\s|$)/.test(rel)) {
        var iconUrl = dataUrlFor(files, target, ctx);
        if (iconUrl) {
          link.setAttribute('href', iconUrl);
          link.removeAttribute('integrity');
          link.removeAttribute('crossorigin');
        }
      }
    });

    $$('style', doc).forEach(function (style) {
      style.textContent = rewriteCss(style.textContent, basePath, files, ctx, 0);
    });
    $$('[style]', doc).forEach(function (el) {
      el.setAttribute('style', rewriteCss(el.getAttribute('style'), basePath, files, ctx, 0));
    });

    $$('script[src]', doc).forEach(function (script) {
      var target = resolveLocal(script.getAttribute('src'), basePath, files);
      if (!target) return;
      var type = (script.getAttribute('type') || '').toLowerCase();
      var url = type === 'module' ? moduleDataUrlFor(files, target, ctx, 0) : dataUrlFor(files, target, ctx);
      if (!url) return;
      script.setAttribute('src', url);
      script.removeAttribute('integrity');
      script.removeAttribute('crossorigin');
    });

    $$('img[src], source[src], video[src], audio[src], track[src], input[src], embed[src]', doc).forEach(function (el) {
      var target = resolveLocal(el.getAttribute('src'), basePath, files);
      if (!target) return;
      var url = dataUrlFor(files, target, ctx);
      if (url) el.setAttribute('src', url);
    });
    $$('video[poster]', doc).forEach(function (el) {
      var target = resolveLocal(el.getAttribute('poster'), basePath, files);
      if (!target) return;
      var url = dataUrlFor(files, target, ctx);
      if (url) el.setAttribute('poster', url);
    });
    $$('object[data]', doc).forEach(function (el) {
      var target = resolveLocal(el.getAttribute('data'), basePath, files);
      if (!target) return;
      var url = dataUrlFor(files, target, ctx);
      if (url) el.setAttribute('data', url);
    });
    $$('image', doc).forEach(function (el) {
      ['href', 'xlink:href'].forEach(function (attr) {
        if (!el.hasAttribute(attr)) return;
        var target = resolveLocal(el.getAttribute(attr), basePath, files);
        if (!target) return;
        var url = dataUrlFor(files, target, ctx);
        if (url) el.setAttribute(attr, url);
      });
    });
    $$('[srcset]', doc).forEach(function (el) {
      el.setAttribute('srcset', rewriteSrcset(el.getAttribute('srcset'), basePath, files, ctx));
    });

    // Open external links in a new tab so the preview never navigates away.
    $$('a[href]', doc).forEach(function (link) {
      var href = link.getAttribute('href') || '';
      if (/^(?:https?:)?\/\//i.test(href) && !link.getAttribute('target')) {
        link.setAttribute('target', '_blank');
        link.setAttribute('rel', 'noopener noreferrer');
      }
    });

    var head = doc.head || doc.documentElement;
    if (!doc.querySelector('meta[charset]')) {
      var charset = doc.createElement('meta');
      charset.setAttribute('charset', 'utf-8');
      head.insertBefore(charset, head.firstChild);
    }
    if (!doc.querySelector('meta[name="viewport"]')) {
      var viewport = doc.createElement('meta');
      viewport.setAttribute('name', 'viewport');
      viewport.setAttribute('content', 'width=device-width, initial-scale=1');
      head.appendChild(viewport);
    }

    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
  }

  function previewFiles(files, info) {
    if (!files || files.size === 0) throw new Error('No files found to preview.');
    var entry = pickEntry(files);
    if (!entry) throw new Error('No .html or .htm file found. Add an index.html and try again.');
    var html = buildPreview(files, entry);
    var size = 0;
    files.forEach(function (file) { size += file.bytes ? file.bytes.byteLength : 0; });
    var meta = (info.meta ? info.meta + ' · ' : '') + files.size + (files.size === 1 ? ' file' : ' files') + ' · ' + formatBytes(size) + ' · ' + entry;
    commitPreview(html, { slug: info.slug, meta: meta, files: files });
  }

  /* ---------- uploaded files ---------- */

  async function filesFromFileList(fileList) {
    var list = Array.prototype.slice.call(fileList || []);
    if (list.length === 0) throw new Error('No files selected.');
    if (list.length > MAX_FILES) throw new Error('Too many files selected (limit ' + MAX_FILES + ').');
    var files = new Map();
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      var file = list[i];
      var path = normalizePath(file.webkitRelativePath || file.name);
      if (!path) continue;
      if (file.size > MAX_BYTES) throw new Error('File is too large: ' + file.name);
      total += file.size;
      if (total > MAX_BYTES) throw new Error('Selected files exceed the 40 MB preview limit.');
      var buffer = await file.arrayBuffer();
      files.set(path, { bytes: new Uint8Array(buffer), size: file.size });
    }
    if (files.size === 0) throw new Error('No readable files found.');
    return stripCommonRoot(files);
  }

  async function unzip(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var view = new DataView(arrayBuffer);
    function u16(offset) { return view.getUint16(offset, true); }
    function u32(offset) { return view.getUint32(offset, true); }
    if (bytes.length < 22) throw new Error('Not a valid ZIP archive.');
    var eocd = -1;
    var minOffset = Math.max(0, bytes.length - 22 - 65535);
    for (var i = bytes.length - 22; i >= minOffset; i--) {
      if (u32(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid ZIP archive (missing end record).');
    var count = u16(eocd + 10);
    var cdSize = u32(eocd + 12);
    var cdOffset = u32(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new Error('Zip64 archives are not supported in the browser preview.');
    }
    if (cdOffset + cdSize > bytes.length) throw new Error('ZIP archive looks truncated.');
    var decoder = new TextDecoder('utf-8');
    var offset = cdOffset;
    var files = new Map();
    var total = 0;
    for (var n = 0; n < count; n++) {
      if (offset + 46 > bytes.length || u32(offset) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
      var flags = u16(offset + 8);
      var method = u16(offset + 10);
      var compSize = u32(offset + 20);
      var uncompSize = u32(offset + 24);
      var nameLen = u16(offset + 28);
      var extraLen = u16(offset + 30);
      var commentLen = u16(offset + 32);
      var localOffset = u32(offset + 42);
      var name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
      if (!name || name.charAt(name.length - 1) === '/') continue;
      var path = normalizePath(name);
      if (!path || path === '.DS_Store' || path.indexOf('__MACOSX/') === 0 || path.indexOf('.git/') === 0) continue;
      if (flags & 0x1) throw new Error('Encrypted ZIP archives are not supported.');
      if (method !== 0 && method !== 8) throw new Error('Unsupported ZIP compression for ' + path + ' (only stored and deflated entries work).');
      if (files.size >= MAX_FILES) throw new Error('Archive contains too many files (limit ' + MAX_FILES + ').');
      if (uncompSize > MAX_BYTES) throw new Error('Unpacked archive exceeds the 40 MB preview limit.');
      if (localOffset + 30 > bytes.length || u32(localOffset) !== 0x04034b50) throw new Error('Corrupt ZIP local header.');
      var localNameLen = u16(localOffset + 26);
      var localExtraLen = u16(localOffset + 28);
      var dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > bytes.length) throw new Error('Corrupt ZIP entry: ' + path);
      var compressed = bytes.subarray(dataStart, dataStart + compSize);
      var out;
      if (method === 0) {
        out = compressed.slice();
      } else {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('This browser cannot unpack deflated ZIPs. Try an HTML file or a newer browser.');
        }
        var stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        out = new Uint8Array(await new Response(stream).arrayBuffer());
      }
      if (total + out.length > MAX_BYTES) throw new Error('Unpacked archive exceeds the 40 MB preview limit.');
      total += out.length;
      files.set(path, { bytes: out, size: out.length });
    }
    if (files.size === 0) throw new Error('The archive is empty.');
    return stripCommonRoot(files);
  }

  async function unzipFile(file) {
    try {
      return await unzip(await file.arrayBuffer());
    } catch (error) {
      if (error && /^(Unsupported|Not a valid|Zip64|ZIP archive|Unpacked|Archive|Encrypted|Corrupt|This browser|The archive)/.test(error.message || '')) throw error;
      throw new Error('Could not read this ZIP archive. It may be corrupt or use an unsupported format.');
    }
  }

  async function handleFiles(fileList, kind) {
    var list = Array.prototype.slice.call(fileList || []);
    if (list.length === 0) return;
    var isZip = list.length === 1 && /\.zip$/i.test(list[0].name);
    var hasHtml = list.some(function (f) { return /\.html?$/i.test(f.name); });
    selectTab(isZip ? 'zip' : (kind === 'html' || hasHtml ? 'html' : kind));
    clearError();
    setLoading(true, 'Reading files…');
    try {
      var files;
      var info;
      if (isZip) {
        setLoading(true, 'Unpacking archive…');
        files = await unzipFile(list[0]);
        info = { slug: 'zip/' + list[0].name.replace(/[^\w.-]+/g, '-').toLowerCase(), meta: list[0].name };
      } else if (kind === 'zip') {
        throw new Error('Select a .zip archive, or switch to the HTML tab to preview loose files.');
      } else {
        files = await filesFromFileList(list);
        var rootName = '';
        if (list.length > 1) {
          var firstPath = normalizePath(list[0].webkitRelativePath || '');
          if (firstPath.indexOf('/') !== -1) rootName = firstPath.split('/')[0];
        }
        info = {
          slug: 'local/' + (list.length === 1 ? list[0].name : 'folder').replace(/[^\w.-]+/g, '-').toLowerCase(),
          meta: list.length === 1 ? list[0].name : rootName
        };
      }
      previewFiles(files, info);
    } catch (error) {
      setLoading(false);
      showError(friendlyError(error));
    }
  }

  function wireDropzone(zone, getInput, kind) {
    if (!zone) return;
    ['dragenter', 'dragover'].forEach(function (type) {
      zone.addEventListener(type, function (event) {
        event.preventDefault();
        event.stopPropagation();
        zone.classList.add('drag');
      });
    });
    ['dragleave', 'dragend'].forEach(function (type) {
      zone.addEventListener(type, function (event) {
        event.preventDefault();
        zone.classList.remove('drag');
      });
    });
    zone.addEventListener('drop', function (event) {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove('drag');
      var dropped = event.dataTransfer && event.dataTransfer.files;
      if (dropped && dropped.length) handleFiles(dropped, kind);
    });
    zone.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      var input = getInput();
      if (input) input.click();
    });
  }

  var htmlInput = $('#html-input');
  var folderInput = $('#folder-input');
  var zipInput = $('#zip-input');
  var folderBtn = $('#html-folder-btn');

  if (htmlInput) {
    htmlInput.addEventListener('change', function () {
      if (htmlInput.files && htmlInput.files.length) handleFiles(htmlInput.files, 'html');
      htmlInput.value = '';
    });
  }
  if (folderInput) {
    folderInput.addEventListener('change', function () {
      if (folderInput.files && folderInput.files.length) handleFiles(folderInput.files, 'html');
      folderInput.value = '';
    });
  }
  if (zipInput) {
    zipInput.addEventListener('change', function () {
      if (zipInput.files && zipInput.files.length) handleFiles(zipInput.files, 'zip');
      zipInput.value = '';
    });
  }
  if (folderBtn && folderInput) {
    folderBtn.addEventListener('click', function () { folderInput.click(); });
  }

  wireDropzone($('#html-drop'), function () { return htmlInput; }, 'html');
  wireDropzone($('#zip-drop'), function () { return zipInput; }, 'zip');

  window.addEventListener('dragover', function (event) { event.preventDefault(); });
  window.addEventListener('drop', function (event) { event.preventDefault(); });

  /* ---------- GitHub repo source ---------- */

  function parseRepoInput(value) {
    var raw = String(value || '').trim();
    if (!raw) throw new Error('Paste a GitHub repository link first.');
    var cleaned = raw.replace(/^git\+/, '').replace(/\.git(?=$|\/)/, '').split('#')[0].split('?')[0];
    var match;
    if ((match = cleaned.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/(tree|blob)\/([^\/\s#?]+)(?:\/([^#?]*))?)?\/?$/i))) {
      var rest = normalizePath(safeDecode(match[5] || ''));
      var preferred = null;
      var subpath = rest;
      if ((match[3] || '').toLowerCase() === 'blob' && /\.html?$/i.test(rest)) {
        preferred = rest;
        subpath = dirname(rest);
      }
      return {
        owner: match[1],
        repo: match[2],
        branch: match[4] ? safeDecode(match[4]) : null,
        subpath: subpath,
        preferredEntry: preferred
      };
    }
    if ((match = cleaned.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/))) {
      return { owner: match[1], repo: match[2], branch: null, subpath: '', preferredEntry: null };
    }
    throw new Error('Use a public GitHub repo link like https://github.com/user/repo (you can add /tree/branch/folder).');
  }

  async function lookupDefaultBranch(owner, repo) {
    var res;
    try {
      res = await fetch('https://api.github.com/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo), {
        headers: { Accept: 'application/vnd.github+json' }
      });
    } catch (error) {
      return null;
    }
    if (res.status === 404) return { missing: true };
    if (!res.ok) return null;
    try {
      var json = await res.json();
      return json && json.default_branch ? json.default_branch : null;
    } catch (error) {
      return null;
    }
  }

  async function fetchRepoFileList(owner, repo, branch, subpath) {
    var files = null;
    try {
      var res = await fetch('https://data.jsdelivr.com/v1/packages/gh/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '@' + encodeURIComponent(branch) + '?structure=flat');
      if (res.ok) {
        var json = await res.json();
        if (json && Array.isArray(json.files)) {
          files = json.files.map(function (file) {
            return { name: normalizePath(file.name), size: file.size || 0 };
          }).filter(function (file) { return file.name; });
        }
      }
    } catch (error) {
      files = null;
    }
    if (!files) {
      try {
        var apiRes = await fetch('https://api.github.com/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1', {
          headers: { Accept: 'application/vnd.github+json' }
        });
        if (apiRes.ok) {
          var apiJson = await apiRes.json();
          if (apiJson && Array.isArray(apiJson.tree)) {
            files = apiJson.tree.filter(function (item) { return item.type === 'blob'; }).map(function (item) {
              return { name: normalizePath(item.path), size: item.size || 0 };
            }).filter(function (file) { return file.name; });
          }
        }
      } catch (error) {
        files = null;
      }
    }
    if (!files) return null;
    if (subpath) {
      files = files.filter(function (file) {
        return file.name === subpath || file.name.indexOf(subpath + '/') === 0;
      });
    }
    return files;
  }

  async function loadRepo(value) {
    clearError();
    if (repoSubmit) repoSubmit.disabled = true;
    setLoading(true, 'Resolving repository…');
    try {
      var parsed = parseRepoInput(value);
      var defaultBranch = null;
      if (!parsed.branch) {
        var lookup = await lookupDefaultBranch(parsed.owner, parsed.repo);
        if (lookup && lookup.missing) {
          throw new Error('Repository not found or private. Only public GitHub repos can be previewed.');
        }
        defaultBranch = lookup;
      }
      var candidates = [];
      if (parsed.branch) candidates.push(parsed.branch);
      else {
        if (defaultBranch) candidates.push(defaultBranch);
        ['main', 'master'].forEach(function (name) {
          if (candidates.indexOf(name) === -1) candidates.push(name);
        });
      }

      var fullList = null;
      var branchUsed = null;
      for (var i = 0; i < candidates.length && !fullList; i++) {
        setLoading(true, 'Listing files on ' + candidates[i] + '…');
        var found = await fetchRepoFileList(parsed.owner, parsed.repo, candidates[i], '');
        if (found && found.some(function (f) { return /\.html?$/i.test(f.name); })) {
          fullList = found;
          branchUsed = candidates[i];
        }
      }
      if (!fullList) {
        throw new Error('No previewable HTML found in ' + parsed.owner + '/' + parsed.repo + '. Add an index.html or point to a folder with /tree/<branch>/<folder>.');
      }
      var list = fullList;
      if (parsed.subpath) {
        list = fullList.filter(function (file) {
          return file.name === parsed.subpath || file.name.indexOf(parsed.subpath + '/') === 0;
        });
        if (!list.some(function (f) { return /\.html?$/i.test(f.name); })) list = fullList;
      }
      if (!list) {
        throw new Error('No previewable HTML found in ' + parsed.owner + '/' + parsed.repo + '. Add an index.html or point to a folder with /tree/<branch>/<folder>.');
      }

      state.repoInfo = { owner: parsed.owner, repo: parsed.repo, branch: branchUsed, subpath: parsed.subpath || '' };
      state.repoFullList = fullList;

      // Populate the root-folder selector from the repository's top-level folders.
      if (repoRootSelect) {
        var folderSet = Object.create(null);
        var folderList = [];
        fullList.forEach(function (file) {
          var slash = file.name.indexOf('/');
          if (slash === -1) return;
          var first = file.name.slice(0, slash);
          if (!folderSet[first]) { folderSet[first] = true; folderList.push(first); }
        });
        folderList.sort();
        repoRootSelect.innerHTML = '';
        var rootOption = document.createElement('option');
        rootOption.value = '';
        rootOption.textContent = '(repo root)';
        if (!(parsed.subpath || '').split('/')[0] || folderList.indexOf((parsed.subpath || '').split('/')[0]) === -1) {
          // keep root selected when current subpath is not a top-level folder
        }
        if (!parsed.subpath) rootOption.selected = true;
        repoRootSelect.appendChild(rootOption);
        folderList.forEach(function (folder) {
          var option = document.createElement('option');
          option.value = folder;
          option.textContent = folder + '/';
          if ((parsed.subpath || '').split('/')[0] === folder) option.selected = true;
          repoRootSelect.appendChild(option);
        });
        if (repoRootRow) repoRootRow.hidden = folderList.length === 0;
      }

      var entryPath = null;
      if (parsed.preferredEntry && list.some(function (f) { return f.name === parsed.preferredEntry; })) {
        entryPath = parsed.preferredEntry;
      } else {
        var lookupMap = new Map();
        list.forEach(function (file) { lookupMap.set(file.name, true); });
        entryPath = pickEntry(lookupMap);
      }
      if (!entryPath) throw new Error('No .html entry file found in ' + parsed.owner + '/' + parsed.repo + '.');
      var baseDir = dirname(entryPath);
      var entryRel = baseDir ? entryPath.slice(baseDir.length + 1) : entryPath;

      var allowed = /\.(?:html?|css|m?js|cjs|json|svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|ogv|mp3|wav|ogg|txt|xml|webmanifest)$/i;
      var scoped = list.filter(function (file) {
        if (baseDir && file.name.indexOf(baseDir + '/') !== 0) return false;
        if (file.name.indexOf('.git/') === 0 || file.name.indexOf('node_modules/') === 0 || file.name.indexOf('__MACOSX/') === 0) return false;
        return allowed.test(file.name);
      });
      var entryFile = scoped.find(function (file) { return file.name === entryPath; }) || { name: entryPath, size: 0 };
      var toFetch = [entryFile];
      var planned = entryFile.size || 0;
      scoped.forEach(function (file) {
        if (file.name === entryPath) return;
        if (toFetch.length >= REPO_MAX_FILES) return;
        if (file.size > 4 * 1024 * 1024) return;
        if (planned + file.size > REPO_MAX_BYTES) return;
        planned += file.size;
        toFetch.push(file);
      });

      var files = new Map();
      var fetchedBytes = 0;
      var fetchedCount = 0;
      var queue = toFetch.slice();
      var prefix = 'https://cdn.jsdelivr.net/gh/' + encodeURIComponent(parsed.owner) + '/' + encodeURIComponent(parsed.repo) + '@' + encodeURIComponent(branchUsed) + '/';

      async function worker() {
        while (queue.length) {
          var file = queue.shift();
          var rel = baseDir && file.name.indexOf(baseDir + '/') === 0 ? file.name.slice(baseDir.length + 1) : file.name;
          setLoading(true, 'Fetching ' + Math.min(fetchedCount + 1, toFetch.length) + ' / ' + toFetch.length + ' files from jsDelivr…');
          try {
            var url = prefix + file.name.split('/').map(encodeURIComponent).join('/');
            var res = await fetch(url);
            fetchedCount++;
            if (!res.ok) continue;
            var buffer = await res.arrayBuffer();
            if (rel !== entryRel && fetchedBytes + buffer.byteLength > REPO_MAX_BYTES + 2 * 1024 * 1024) continue;
            fetchedBytes += buffer.byteLength;
            files.set(rel, { bytes: new Uint8Array(buffer), size: buffer.byteLength });
          } catch (error) {
            fetchedCount++;
          }
        }
      }

      var workers = [];
      var workerCount = Math.min(6, toFetch.length);
      for (var w = 0; w < workerCount; w++) workers.push(worker());
      await Promise.all(workers);
      if (!files.has(entryRel)) {
        throw new Error('Could not fetch ' + entryPath + ' from jsDelivr. Check that the repo is public and try again.');
      }

      var html = buildPreview(files, entryRel);
      commitPreview(html, {
        slug: 'github/' + parsed.owner + '/' + parsed.repo,
        meta: parsed.owner + '/' + parsed.repo + ' · ' + branchUsed + ' · ' + files.size + ' files',
        files: files
      });
    } catch (error) {
      setLoading(false);
      showError(friendlyError(error));
    } finally {
      if (repoSubmit) repoSubmit.disabled = false;
    }
  }

  if (repoForm) {
    repoForm.addEventListener('submit', function (event) {
      event.preventDefault();
      loadRepo(repoInput ? repoInput.value : '');
    });
  }
  var repoExample = $('#repo-example');
  if (repoExample) {
    repoExample.addEventListener('click', function () {
      if (repoInput) repoInput.value = 'https://github.com/mdn/beginner-html-site-styled';
      loadRepo(repoInput ? repoInput.value : '');
    });
  }
  if (repoRootSelect) {
    repoRootSelect.addEventListener('change', function () {
      if (!state.repoInfo) return;
      var folder = repoRootSelect.value;
      var url = 'https://github.com/' + state.repoInfo.owner + '/' + state.repoInfo.repo;
      if (state.repoInfo.branch) url += '/tree/' + state.repoInfo.branch;
      if (folder) url += '/' + folder;
      if (repoInput) repoInput.value = url;
      loadRepo(url);
    });
  }

  /* ---------- terminal ---------- */

  var termOut = $('#terminal-out');
  var termForm = $('#terminal-form');
  var termInput = $('#terminal-input');
  var termRun = $('#terminal-run');
  var buildApi = window.WonderWrapBuild || null;
  var wasmReady = false;
  var building = false;
  var history = [];
  var historyIndex = 0;
  var templates = {};

  function wait(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  function scrollTerminal() {
    if (termOut) termOut.scrollTop = termOut.scrollHeight;
  }

  function termLine(kind, text) {
    if (!termOut) return null;
    var line = document.createElement('div');
    line.className = 'term-line' + (kind ? ' term-' + kind : '');
    line.textContent = text;
    termOut.appendChild(line);
    scrollTerminal();
    return line;
  }

  function termGap() {
    if (!termOut) return;
    var gap = document.createElement('div');
    gap.className = 'term-line term-gap';
    termOut.appendChild(gap);
    scrollTerminal();
  }

  function termCommandLine(text) {
    var line = termLine('cmd', '');
    if (!line) return;
    var prompt = document.createElement('span');
    prompt.className = 'term-prompt';
    prompt.textContent = '$ ';
    line.textContent = '';
    line.appendChild(prompt);
    line.appendChild(document.createTextNode(text));
  }

  function termDownload(bytes, filename, mime) {
    if (!termOut) return;
    var blob = new Blob([bytes], { type: mime });
    var url = URL.createObjectURL(blob);
    var row = document.createElement('div');
    row.className = 'term-line';
    var link = document.createElement('a');
    link.className = 'term-download';
    link.href = url;
    link.download = filename;
    link.textContent = 'Download ' + filename + ' (' + formatBytes(bytes.length) + ')';
    row.appendChild(link);
    termOut.appendChild(row);
    scrollTerminal();
  }

  function appBaseName() {
    var slug = String(state.slug || 'app').split('/').pop() || 'app';
    slug = slug.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    return slug || 'app';
  }

  // Package the real site files when index.html sits at the root.
  // Otherwise package the rewritten preview page, which already inlines its assets.
  function packageFiles() {
    var files = state.files;
    if (files && files.has('index.html')) {
      var out = [];
      files.forEach(function (entry, name) {
        if (!entry || !entry.bytes) return;
        var bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
        out.push({ name: name, bytes: bytes });
      });
      if (out.length) return out;
    }
    return [{ name: 'index.html', bytes: encodeText(state.html || SAMPLE_APP) }];
  }

  async function loadTemplate(url) {
    if (templates[url]) return templates[url];
    var res = await fetch(url);
    if (!res.ok) throw new Error('Could not load ' + url + ' (' + res.status + ').');
    templates[url] = new Uint8Array(await res.arrayBuffer());
    return templates[url];
  }

  async function runBuild(kind) {
    if (!buildApi) {
      termLine('err', 'The demo builder did not load. Reload the page and try again.');
      return;
    }
    if (building) {
      termLine('dim', 'A build is already running. Wait for it to finish.');
      return;
    }
    building = true;
    if (termRun) termRun.disabled = true;
    var files = packageFiles();
    var base = appBaseName();
    var fileWord = files.length === 1 ? 'file' : 'files';
    var builtOk = false;
    try {
      if (kind === 'apk') {
        termLine('dim', '> Adding ' + files.length + ' web ' + fileWord + ' to the Android template...');
        await wait(160);
        var apkTemplate = await loadTemplate('./wonderwrap-apk-template.bin');
        termLine('dim', '> Compressing entries and signing with APK Signature Scheme v2...');
        await wait(160);
        var apk = await buildApi.buildApk(apkTemplate, files);
        var apkName = base + '-1.0.0.apk';
        termLine('ok', 'Built ' + apkName + ' (' + formatBytes(apk.length) + ')');
        termLine('dim', '  Install it on Android 7.0 or newer. Package dev.wonderwrap.demo, label WonderWrap Demo, signed with the public demo key.');
        termLine('dim', '  Use the CLI for store signing and a real package ID.');
        termDownload(apk, apkName, 'application/vnd.android.package-archive');
        builtOk = true;
      } else if (kind === 'exe') {
        termLine('dim', '> Packing the Windows launcher with ' + files.length + ' web ' + fileWord + '...');
        await wait(160);
        var exeTemplate = await loadTemplate('./wonderwrap-exe-launcher.bin');
        var exe = await buildApi.buildExe(exeTemplate, files);
        var exeName = base + '-1.0.0-portable.exe';
        termLine('ok', 'Built ' + exeName + ' (' + formatBytes(exe.length) + ')');
        termLine('dim', '  Run it on Windows 10 or 11. This portable launcher opens the site in an Edge app window.');
        termDownload(exe, exeName, 'application/vnd.microsoft.portable-executable');
        builtOk = true;
      } else {
        termLine('dim', '> Zipping ' + files.length + ' web ' + fileWord + '...');
        await wait(120);
        var zip = await buildApi.buildZip(files);
        var zipName = base + '-1.0.0-site.zip';
        termLine('ok', 'Built ' + zipName + ' (' + formatBytes(zip.length) + ')');
        termDownload(zip, zipName, 'application/zip');
        builtOk = true;
      }
    } catch (error) {
      termLine('err', friendlyError(error));
    } finally {
      building = false;
      if (termRun) termRun.disabled = false;
      if (builtOk) {
        if (kind === 'apk') {
          termLine('dim', '  Real CLI on your computer: npm install --save-dev wonderwrap, then npx wonderwrap build android -f apk,aab');
        } else if (kind === 'exe') {
          termLine('dim', '  Real CLI on your computer: npm install --save-dev wonderwrap, then npx wonderwrap build windows -f exe,msi');
        } else {
          termLine('dim', '  For native installers, run the WonderWrap CLI on your computer: npm install --save-dev wonderwrap, then npx wonderwrap build all --yes');
        }
      }
      termGap();
    }
  }

  function printCliSteps(globalInstall) {
    termLine('dim', 'npm runs on your computer, not in this browser demo. Real install and build steps:');
    termGap();
    termLine('ok', globalInstall ? '  npm install --global wonderwrap' : '  npm install --save-dev wonderwrap');
    termLine('', '  npx wonderwrap init                      # writes wonderwrap.config.mjs');
    termLine('', '  npx wonderwrap doctor                    # check installed toolchains');
    termLine('', '  npx wonderwrap build android -f apk,aab  # signed APK + AAB');
    termLine('', '  npx wonderwrap build windows -f exe,msi  # Windows installer + MSI');
    termLine('', '  npx wonderwrap build all --yes           # every target this host can build');
    termGap();
    termLine('dim', 'Real artifacts land in wonderwrap-dist/, for example my-app-1.0.0.apk and my-app-1.0.0-setup.exe.');
    termLine('dim', 'The first build downloads any missing toolchain (JDK, Android SDK, Gradle, Rust, Tauri CLI).');
  }

  function printHelp() {
    termLine('', 'WonderWrap demo terminal');
    termLine('dim', 'In-browser builds run on your device only. Nothing is uploaded.');
    termGap();
    termLine('', 'Browser demo:');
    termLine('', '  wonderwrap build apk      Build an installable Android APK here');
    termLine('', '  wonderwrap build exe      Build a portable Windows EXE here');
    termLine('', '  wonderwrap build zip      Download the website as a ZIP');
    termLine('', '  wonderwrap build all      Build APK, EXE and ZIP');
    termLine('', '  help                      Show this list');
    termLine('', '  clear                     Clear the terminal');
    termGap();
    termLine('', 'Real CLI on your computer:');
    termLine('', '  npm install --save-dev wonderwrap   Install the published package');
    termLine('', '  npx wonderwrap init                 Create wonderwrap.config.mjs');
    termLine('', '  npx wonderwrap doctor               Check toolchains');
    termLine('', '  npx wonderwrap build android -f apk,aab');
    termLine('', '  npx wonderwrap build windows -f exe,msi');
    termLine('', '  npx wonderwrap build all --yes      Build every target this host supports');
    termLine('', '  npx wonderwrap tui                  Full-screen terminal dashboard');
    termGap();
    termLine('dim', 'Demo limits: APKs use a public demo key and fixed package dev.wonderwrap.demo with label WonderWrap Demo. Do not publish them to app stores.');
    termLine('dim', 'The portable EXE opens the site in an Edge app window. For AAB, MSI, IPA, DMG, AppImage, DEB and RPM, run the WonderWrap CLI in your project.');
  }

  function parseCommand(raw) {
    var tokens = String(raw || '').trim().split(/\s+/);
    if (tokens[0] === '$') tokens.shift();
    if (tokens[0] === 'npm') return { verb: 'npm', rest: tokens.slice(1) };
    if (tokens[0] === 'npx') tokens.shift();
    if (tokens[0] === 'wonderwrap') tokens.shift();
    if (tokens[0] === 'build' || tokens[0] === 'init' || tokens[0] === 'doctor' || tokens[0] === 'setup' || tokens[0] === 'clean' || tokens[0] === 'tui' || tokens[0] === 'ui' || tokens[0] === 'help' || tokens[0] === 'clear') {
      return { verb: tokens[0], rest: tokens.slice(1) };
    }
    if (tokens.length === 0 || tokens[0] === '') return { verb: '', rest: [] };
    return { unknown: tokens[0] };
  }

  function parseBuildOptions(rest) {
    var targets = [];
    var formats = [];
    for (var i = 0; i < rest.length; i++) {
      var token = rest[i];
      if (token === '-f' || token === '--format') {
        if (rest[i + 1]) formats = formats.concat(rest[++i].split(','));
      } else if (token.indexOf('--format=') === 0) {
        formats = formats.concat(token.slice(9).split(','));
      } else if (token.charAt(0) === '-') {
        continue;
      } else {
        targets.push(token);
      }
    }
    return { targets: targets, formats: formats };
  }

  var CLI_ONLY = {
    doctor: 'check every required tool for a target',
    setup: 'install missing build tools',
    clean: 'remove generated projects, assets and logs',
    tui: 'open the full-screen terminal dashboard',
    ui: 'open the full-screen terminal dashboard'
  };

  async function runCommand(raw) {
    var text = String(raw || '').trim();
    if (!text) return;
    termCommandLine(text);
    history.push(text);
    historyIndex = history.length;
    var parsed = parseCommand(text);
    if (parsed.unknown) {
      termLine('err', 'Unknown command: ' + parsed.unknown + '. Type "help" to see the demo commands.');
      termGap();
      return;
    }
    var verb = parsed.verb;
    if (!verb || verb === 'help') {
      printHelp();
      termGap();
      return;
    }
    if (verb === 'clear') {
      if (termOut) termOut.textContent = '';
      return;
    }
    if (verb === 'npm') {
      var sub = (parsed.rest[0] || '').toLowerCase();
      if (sub === 'install' || sub === 'i' || sub === 'add' || sub === '') {
        var globalInstall = parsed.rest.indexOf('-g') !== -1 || parsed.rest.indexOf('--global') !== -1;
        printCliSteps(globalInstall);
      } else {
        termLine('dim', 'This browser demo does not run npm. Use npm in your project folder on your computer.');
        termLine('', 'Start with: npm install --save-dev wonderwrap');
      }
      termGap();
      return;
    }
    if (verb === 'init') {
      termLine('dim', 'This browser demo does not write files on your computer.');
      termLine('', 'To create a real config, run these in your project folder:');
      termLine('ok', '  npm install --save-dev wonderwrap');
      termLine('', '  npx wonderwrap init');
      termLine('dim', 'It asks for the app name, package ID, version and web source, then writes wonderwrap.config.mjs.');
      termLine('dim', 'Next: npx wonderwrap build android -f apk,aab (output goes to wonderwrap-dist/).');
      termGap();
      return;
    }
    if (CLI_ONLY[verb]) {
      termLine('dim', 'This command needs the full CLI. In this browser demo only the build commands run.');
      termLine('', 'On your computer, run:');
      termLine('ok', '  npm install --save-dev wonderwrap');
      termLine('', '  npx wonderwrap ' + verb + '   # ' + CLI_ONLY[verb]);
      termGap();
      return;
    }
    if (verb === 'build') {
      var spec = parseBuildOptions(parsed.rest);
      var pool = spec.targets.concat(spec.formats).map(function (item) { return item.toLowerCase(); });
      var kinds = [];
      var notes = [];
      if (pool.length === 0) {
        termLine('dim', 'Choose a format to build: apk, exe, zip or all.');
        termLine('', 'Example: wonderwrap build apk');
        termGap();
        return;
      }
      pool.forEach(function (token) {
        if (token === 'all') {
          kinds.push('apk', 'exe', 'zip');
        } else if (token === 'apk' || token === 'android') {
          kinds.push('apk');
        } else if (token === 'exe' || token === 'windows' || token === 'win' || token === 'desktop') {
          kinds.push('exe');
        } else if (token === 'zip' || token === 'site') {
          kinds.push('zip');
        } else if (token === 'aab') {
          kinds.push('apk');
          notes.push('An AAB needs the full CLI and the Android SDK, so this demo built an APK instead.');
        } else if (token === 'msi') {
          kinds.push('exe');
          notes.push('An MSI needs the full CLI and Rust, so this demo built a portable EXE instead.');
        } else if (token === 'ipa' || token === 'ios') {
          notes.push('iOS apps build only on macOS with Xcode. Skipped in this demo.');
        } else if (token === 'macos' || token === 'mac' || token === 'dmg') {
          notes.push('macOS apps build only on macOS. Skipped in this demo.');
        } else if (token === 'linux' || token === 'appimage' || token === 'deb' || token === 'rpm') {
          notes.push('Linux apps need the CLI on Linux. Skipped in this demo.');
        } else {
          notes.push('Unknown target or format: ' + token + '.');
        }
      });
      notes.forEach(function (note) { termLine('dim', '  ' + note); });
      kinds = kinds.filter(function (kind, index) { return kinds.indexOf(kind) === index; });
      if (kinds.length === 0) {
        termLine('dim', 'Nothing to build in this demo.');
        termGap();
        return;
      }
      for (var k = 0; k < kinds.length; k++) {
        await runBuild(kinds[k]);
      }
      termLine('dim', 'Done.');
      termGap();
      return;
    }
    termLine('dim', 'Unknown command "' + verb + '". Type "help" to see the demo commands.');
    termGap();
  }

  async function bootTerminal() {
    if (!termOut) return;
    termLine('dim', 'WonderWrap demo terminal · v0.1.1');
    termLine('dim', 'Build a real APK, EXE or ZIP from the preview on the right.');
    termLine('dim', 'Real CLI on your computer: npm install --save-dev wonderwrap · npx wonderwrap init · npx wonderwrap build android -f apk,aab');
    termLine('');
    if (buildApi && typeof buildApi.initWasm === 'function') {
      try {
        await buildApi.initWasm('./wonderwrap-pack.wasm');
        wasmReady = true;
        termLine('ok', 'WASM packer ready (CRC32 checksums)');
      } catch (error) {
        termLine('dim', 'The WASM packer did not load. The demo will use the JavaScript fallback.');
      }
    } else {
      termLine('dim', 'The demo builder did not load.');
    }
    termLine('dim', 'Type "help" or click a draft command below, then press Enter.');
    termGap();
  }

  $$('.draft-btn').forEach(function (button) {
    button.addEventListener('click', function () {
      if (!termInput) return;
      termInput.value = button.getAttribute('data-cmd') || '';
      termInput.focus();
    });
  });

  if (termForm) {
    termForm.addEventListener('submit', function (event) {
      event.preventDefault();
      var value = termInput ? termInput.value : '';
      if (termInput) termInput.value = '';
      runCommand(value);
    });
  }

  if (termInput) {
    termInput.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowUp') {
        if (history.length === 0) return;
        event.preventDefault();
        historyIndex = Math.max(0, historyIndex - 1);
        termInput.value = history[historyIndex] || '';
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (historyIndex >= history.length - 1) {
          historyIndex = history.length;
          termInput.value = '';
          return;
        }
        historyIndex++;
        termInput.value = history[historyIndex] || '';
      }
    });
  }

  /* ---------- boot ---------- */

  loadSample(false);
  bootTerminal();
})();
