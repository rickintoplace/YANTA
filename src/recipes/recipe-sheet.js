// ============================================================
// YANTA — "Save recipe" sheet
//
// Opened from the share sheet (a link, a caption, a screenshot), from
// the create menu, or from anywhere with a URL. One surface, four states:
//
//   ask      no input yet: paste a link or the recipe text
//   loading  the worker reads the page (or the AI reads, on request)
//   preview  what will be saved: picture, title, counts, ingredients,
//            "only the recipe" vs "with description", then Save
//   failed   the page could not be read: retry, paste text, keep link
//
// Lazy chunk: nothing here loads before the user asks for a recipe.
// ============================================================

import { actionToast, escapeAttr, escapeHtml, lucide, toast } from '../core.js';
import { t } from '../i18n/index.js';
import { openSurface } from '../ui/surface.js';
import { YANTA_CLOUD_BASE_URL } from '../cloud/cloud-api.js';
import { recipeCounts, urlsInText } from './recipe-parse.js';

import {
  aiReadRecipe,
  createRecipeFolder,
  folderPathLabel,
  recipeFolderChoices,
  fetchRecipePreview,
  findExistingRecipeNote,
  previewFromText,
  recipeTitle,
  saveRecipeNote,
} from './recipe-import.js';

const MODE_KEY = 'yanta.recipes.mode';

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'full' ? 'full' : 'recipe';
  } catch {
    return 'recipe';
  }
}

function writeMode(mode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {}
}

function proxiedImage(url) {
  if (!url) return '';
  const endpoint = new URL(`${YANTA_CLOUD_BASE_URL}/api/rss/image`);
  endpoint.searchParams.set('url', url);
  return endpoint.href;
}

function minutesLabel(n) {
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (h && m) return t('recipes.duration.hm', { h, m });
  if (h) return t('recipes.duration.h', { h });
  return t('recipes.duration.m', { m });
}

function errorMessage(err) {
  if (err?.status === 401) return t('recipes.error.signedOut');
  if (err?.status === 429) return t('recipes.error.limit');
  if (err?.response?.upstreamStatus === 404) return t('recipes.error.notFound');
  if (err?.response?.upstreamStatus === 403 || err?.response?.upstreamStatus === 429) return t('recipes.error.blocked');
  return t('recipes.error.generic');
}

/**
 * @param url        a link to read
 * @param text       shared/pasted text (a caption, a copied recipe)
 * @param title      a title the share sheet carried
 * @param imageFile  a shared screenshot/photo — read by the AI
 */
/*
  "Save to YANTA" for the bookmarks bar: on any page, it opens YANTA with
  that page (and the selected text, if any) in this sheet — the desktop
  counterpart of the phone's share sheet. Handled by the #save-recipe=
  deep link in main.js.
*/
export function recipeBookmarkletHref(origin = location.origin) {
  const target = `${origin}/?app#save-recipe=`;
  return `javascript:(()=>{const u=encodeURIComponent(location.href),s=String(getSelection()||'').slice(0,15000);` +
    `window.open('${target}'+u+(s?'&text='+encodeURIComponent(s):''),'_blank')})()`;
}

/*
  Firefox does not take a javascript: link dragged from a page into the
  bookmarks bar (it refuses the drop). There the bookmark is made by
  hand: copy the code, "Add bookmark…", paste it as the address.
*/
const IS_FIREFOX = /firefox\//i.test(navigator.userAgent || '');

function bookmarkletHtml() {
  // Bookmarks bars are a desktop thing.
  if (window.matchMedia('(pointer: coarse)').matches) return '';
  const copy = `<button type="button" class="btn yrc-bm-copy" data-bookmarklet-copy>${lucide('copy', 14)}<span>${escapeHtml(t('recipes.bookmarklet.copy'))}</span></button>`;
  if (IS_FIREFOX) {
    return `
    <div class="yrc-bm">${lucide('bookmark-plus', 15)}<span>${escapeHtml(t('recipes.bookmarklet.manual', { name: t('recipes.bookmarklet.label') }))}</span>${copy}</div>`;
  }
  return `
    <div class="yrc-bm">${lucide('bookmark-plus', 15)}<span>${escapeHtml(t('recipes.bookmarklet.hint'))}</span>
      <a class="yrc-bm-link" href="${escapeAttr(recipeBookmarkletHref())}" draggable="true" data-bookmarklet>${lucide('chef-hat', 14)}${escapeHtml(t('recipes.bookmarklet.label'))}</a>
      <details class="yrc-bm-alt"><summary>${escapeHtml(t('recipes.bookmarklet.noDrag'))}</summary>
        <p>${escapeHtml(t('recipes.bookmarklet.manual', { name: t('recipes.bookmarklet.label') }))}</p>${copy}</details></div>`;
}

async function copyBookmarklet() {
  try {
    await navigator.clipboard.writeText(recipeBookmarkletHref());
    toast(t('recipes.bookmarklet.copied'), 'success');
  } catch {
    toast(t('recipes.bookmarklet.copyFailed'), 'error');
  }
}

export function openRecipeImport({ url = '', text = '', title = '', imageFile = null, folderId: initialFolderId = null } = {}) {
  injectCss();

  const s = openSurface({
    kind: 'dialog',
    title: t('recipes.sheetTitle'),
    width: 520,
    className: 'yrc',
    historyId: 'recipe-import',
    footer: true,
  });

  let preview = null;
  let mode = readMode();
  let busy = false;
  let pasteOpen = false;
  let editedTitle = '';
  let ticket = 0;

  // Where it goes: null = the Recipes folder (the default, every time),
  // or the folder the recipe was dropped on / added from.
  let folderId = initialFolderId || null;
  let folderOpen = false;
  let folderQuery = '';
  let creatingFolder = false;
  let choices = null;

  // ---- states ---------------------------------------------------

  const setFoot = (html) => {
    s.foot.innerHTML = html;
    s.foot.hidden = !html;
  };

  const renderLoading = (label) => {
    s.body.innerHTML = `
      <div class="yrc-loading" role="status" aria-live="polite">
        <div class="yrc-skel yrc-skel-img"></div>
        <div class="yrc-skel yrc-skel-line"></div>
        <div class="yrc-skel yrc-skel-line short"></div>
        <p class="ys-dim">${lucide('loader-circle', 14)} ${escapeHtml(label)}</p>
      </div>`;
    setFoot(`<button class="btn" type="button" data-cancel>${escapeHtml(t('common.cancel'))}</button>`);
    s.foot.querySelector('[data-cancel]').addEventListener('click', () => s.close());
  };

  const renderAsk = (message = '') => {
    s.body.innerHTML = `
      ${message ? `<p class="yrc-note is-warn">${lucide('circle-alert', 15)}<span>${escapeHtml(message)}</span></p>` : ''}
      <label class="yrc-field">
        <span>${escapeHtml(t('recipes.ask.urlLabel'))}</span>
        <input type="url" inputmode="url" data-url placeholder="https://…" value="${escapeAttr(url)}" autocomplete="off" spellcheck="false">
      </label>
      <p class="ys-dim">${escapeHtml(t('recipes.ask.urlHint'))}</p>
      <details class="yrc-paste" ${pasteOpen || (!url && text) ? 'open' : ''}>
        <summary>${escapeHtml(t('recipes.ask.pasteToggle'))}</summary>
        <textarea data-text rows="7" placeholder="${escapeAttr(t('recipes.ask.pastePlaceholder'))}">${escapeHtml(text)}</textarea>
      </details>
      ${bookmarkletHtml()}`;
    setFoot(`
      <span class="ys-grow"></span>
      <button class="btn" type="button" data-cancel>${escapeHtml(t('common.cancel'))}</button>
      <button class="btn primary" type="button" data-go>${escapeHtml(t('recipes.ask.read'))}</button>`);

    const urlInput = s.body.querySelector('[data-url]');
    const textInput = s.body.querySelector('[data-text]');
    s.body.querySelector('details').addEventListener('toggle', (e) => { pasteOpen = e.target.open; });
    s.foot.querySelector('[data-cancel]').addEventListener('click', () => s.close());
    const go = () => {
      url = String(urlInput.value || '').trim();
      text = String(textInput.value || '').trim();
      if (!url && text) url = urlsInText(text)[0] || '';
      if (!url && !text) {
        urlInput.focus();
        return;
      }
      start();
    };
    s.foot.querySelector('[data-go]').addEventListener('click', go);
    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
    // Page text pasted into the link field belongs in the text box.
    urlInput.addEventListener('paste', (e) => {
      const pasted = e.clipboardData?.getData('text/plain') || '';
      if (!pasted.trim() || /^\s*https?:\/\/\S+\s*$/i.test(pasted)) return;
      e.preventDefault();
      const details = s.body.querySelector('details.yrc-paste');
      details.open = true;
      pasteOpen = true;
      textInput.value = pasted;
      textInput.focus();
    });
    s.body.querySelector('[data-bookmarklet-copy]')?.addEventListener('click', copyBookmarklet);
    s.body.querySelector('[data-bookmarklet]')?.addEventListener('click', (e) => {
      // Run from here it would only reopen this page; it belongs in the bookmarks bar.
      e.preventDefault();
      toast(t('recipes.bookmarklet.drag'));
    });
    requestAnimationFrame(() => (url || !text ? urlInput : textInput).focus());
  };

  const renderFailed = (err) => {
    s.body.innerHTML = `
      <p class="yrc-note is-warn">${lucide('circle-alert', 15)}<span>${escapeHtml(errorMessage(err))}</span></p>
      <p class="ys-dim yrc-url">${escapeHtml(url)}${err?.status ? ` · HTTP ${escapeHtml(String(err.status))}` : ''}</p>
      <p class="ys-dim">${escapeHtml(t('recipes.tipScreenshot'))}</p>`;
    setFoot(`
      <button class="btn" type="button" data-paste>${lucide('clipboard-paste', 15)} ${escapeHtml(t('recipes.ask.pasteToggle'))}</button>
      <span class="ys-grow"></span>
      <button class="btn" type="button" data-link>${escapeHtml(t('recipes.saveLinkOnly'))}</button>
      <button class="btn primary" type="button" data-retry>${escapeHtml(t('recipes.retry'))}</button>`);
    s.foot.querySelector('[data-retry]').addEventListener('click', start);
    s.foot.querySelector('[data-paste]').addEventListener('click', () => {
      pasteOpen = true;
      renderAsk();
    });
    s.foot.querySelector('[data-link]').addEventListener('click', () => {
      preview = { kind: 'link', url, finalUrl: url, title: '', caption: '', recipe: null, confidence: 'none' };
      save({ open: false });
    });
  };

  const renderPreview = () => {
    const r = preview.recipe;
    const counts = recipeCounts(r);
    const existing = findExistingRecipeNote(preview);
    const image = r?.images?.[0] || preview.image || '';
    const caption = String(preview.caption || preview.text || '').trim();
    const canAi = !r && (caption.length > 40 || imageFile);
    const name = editedTitle || recipeTitle(preview);

    const facts = [];
    if (preview.siteName || preview.url) facts.push(escapeHtml(preview.siteName || new URL(preview.url).hostname.replace(/^www\./, '')));
    if (counts.ingredients) facts.push(escapeHtml(t('recipes.counts.ingredients', { count: counts.ingredients })));
    if (counts.steps) facts.push(escapeHtml(t('recipes.counts.steps', { count: counts.steps })));
    if (r?.totalMinutes) facts.push(escapeHtml(minutesLabel(r.totalMinutes)));

    const status = r
      ? (preview.confidence === 'structured'
        ? `<p class="yrc-note is-ok">${lucide('circle-check', 15)}<span>${escapeHtml(t('recipes.status.structured'))}</span></p>`
        : `<p class="yrc-note">${lucide('scan-text', 15)}<span>${escapeHtml(t(preview.via === 'ai' ? 'recipes.status.ai' : 'recipes.status.caption'))}</span></p>`)
      : `<p class="yrc-note is-warn">${lucide('circle-help', 15)}<span>${escapeHtml(t(imageFile ? 'recipes.status.noneImage' : 'recipes.status.none'))}</span></p>`;

    const ingredientItems = (r?.ingredients || []).flatMap((g) => g.items);
    const shown = ingredientItems.slice(0, 8);

    s.body.innerHTML = `
      ${image ? `<div class="yrc-hero"><img alt="" src="${escapeAttr(proxiedImage(image))}" decoding="async" crossorigin="use-credentials" referrerpolicy="no-referrer"></div>` : ''}
      <input class="yrc-title" data-title value="${escapeAttr(name)}" aria-label="${escapeAttr(t('recipes.titleLabel'))}" maxlength="160">
      ${facts.length ? `<p class="yrc-facts">${facts.join(' · ')}</p>` : ''}
      ${status}
      ${existing ? `
        <p class="yrc-note">${lucide('bookmark-check', 15)}<span>${escapeHtml(t('recipes.alreadySaved'))}</span>
          <button class="btn yrc-inline" type="button" data-open-existing>${escapeHtml(t('recipes.open'))}</button></p>` : ''}
      ${shown.length ? `
        <section class="yrc-ingredients">
          <h3 class="ys-section-title">${escapeHtml(t('recipes.md.ingredients'))}</h3>
          <ul>${shown.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
          ${ingredientItems.length > shown.length ? `<p class="ys-dim">${escapeHtml(t('recipes.more', { count: ingredientItems.length - shown.length }))}</p>` : ''}
        </section>` : ''}
      ${!r && caption ? `<p class="yrc-caption">${escapeHtml(caption.slice(0, 420))}${caption.length > 420 ? '…' : ''}</p>` : ''}
      ${r ? `
        <div class="yrc-seg" role="radiogroup" aria-label="${escapeAttr(t('recipes.mode.label'))}">
          <button type="button" role="radio" data-mode="recipe" aria-checked="${mode === 'recipe'}">${escapeHtml(t('recipes.mode.recipe'))}</button>
          <button type="button" role="radio" data-mode="full" aria-checked="${mode === 'full'}">${escapeHtml(t('recipes.mode.full'))}</button>
        </div>
        <p class="ys-dim">${escapeHtml(t(mode === 'full' ? 'recipes.mode.fullHint' : 'recipes.mode.recipeHint'))}</p>` : ''}
      ${canAi ? `
        <button class="btn yrc-ai" type="button" data-ai>${lucide('sparkles', 15)} ${escapeHtml(t(imageFile ? 'recipes.ai.readImage' : 'recipes.ai.readText'))}</button>
        <p class="ys-dim">${escapeHtml(t('recipes.ai.hint'))}</p>` : ''}
      ${!r && !imageFile ? `<p class="ys-dim">${escapeHtml(t('recipes.tipScreenshot'))}</p>` : ''}
      <section class="yrc-dest" data-dest></section>`;

    setFoot(`
      <button class="btn" type="button" data-save-open>${escapeHtml(t('recipes.saveAndOpen'))}</button>
      <span class="ys-grow"></span>
      <button class="btn primary" type="button" data-save>${lucide('chef-hat', 15)} ${escapeHtml(t(r ? 'recipes.save' : 'recipes.saveAnyway'))}</button>`);

    s.body.querySelector('[data-title]').addEventListener('input', (e) => { editedTitle = e.target.value; });
    s.body.querySelector('.yrc-hero img')?.addEventListener('error', (e) => e.target.closest('.yrc-hero')?.remove());
    s.body.querySelectorAll('[data-mode]').forEach((btn) => btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      writeMode(mode);
      renderPreview();
    }));
    s.body.querySelector('[data-ai]')?.addEventListener('click', readWithAi);
    s.body.querySelector('[data-open-existing]')?.addEventListener('click', () => openNoteAfterClose(existing.id));
    s.foot.querySelector('[data-save]').addEventListener('click', () => save({ open: false }));
    s.foot.querySelector('[data-save-open]').addEventListener('click', () => save({ open: true }));
    renderDest();
  };

  // ---- folder chooser (inline: one surface, no dialog on top) ----

  const recipesName = () => choices?.root?.name || t('recipes.folderName');
  const destLabel = () => (folderId ? folderPathLabel(folderId) : recipesName());

  const loadChoices = async () => {
    choices = await recipeFolderChoices();
    if (folderId && !choices.all.some((c) => c.folder.id === folderId)) folderId = null;
  };

  function renderDest() {
    const host = s.body.querySelector('[data-dest]');
    if (!host) return;

    const option = (id, label, { depth = 0, sub = '', icon = 'folder' } = {}) => `
      <button type="button" class="yrc-dest-opt" role="option" data-folder="${escapeAttr(id)}"
        aria-selected="${(folderId || '') === id}" style="--depth:${depth}">
        ${lucide(icon, 15)}
        <span><b>${escapeHtml(label)}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</span>
        ${(folderId || '') === id ? lucide('check', 15) : ''}
      </button>`;

    let list = '';
    if (folderOpen && choices) {
      const q = folderQuery.trim().toLowerCase();
      if (q) {
        const hits = choices.all.filter((c) => c.path.toLowerCase().includes(q)).slice(0, 40);
        list = hits.length
          ? hits.map((c) => option(c.folder.id, c.folder.name || t('items.folderFallback'), { sub: c.path !== c.folder.name ? c.path : '', icon: c.folder.icon || 'folder' })).join('')
          : `<p class="ys-dim">${escapeHtml(t('recipes.folder.none'))}</p>`;
      } else {
        list = option('', recipesName(), { icon: 'chef-hat' }) +
          choices.tree.map(({ folder, depth }) => option(folder.id, folder.name || t('items.folderFallback'), { depth, icon: folder.icon || 'folder' })).join('');
      }
    }

    const parentName = folderId ? (choices?.all.find((c) => c.folder.id === folderId)?.folder.name || '') : recipesName();

    host.innerHTML = `
      <button type="button" class="yrc-dest-btn" data-dest-toggle aria-expanded="${folderOpen}">
        <span class="yrc-dest-key">${escapeHtml(t('recipes.folder.label'))}</span>
        <span class="yrc-dest-value">${lucide(folderId ? 'folder' : 'chef-hat', 15)}<span>${escapeHtml(destLabel())}</span></span>
        ${lucide(folderOpen ? 'chevron-up' : 'chevron-down', 16)}
      </button>
      ${folderOpen ? `
        <div class="yrc-dest-panel">
          <input type="search" data-dest-search value="${escapeAttr(folderQuery)}" placeholder="${escapeAttr(t('recipes.folder.search'))}" aria-label="${escapeAttr(t('recipes.folder.search'))}" autocomplete="off" spellcheck="false">
          <div class="yrc-dest-list" role="listbox" aria-label="${escapeAttr(t('recipes.folder.label'))}">${list}</div>
          ${creatingFolder ? `
            <div class="yrc-dest-new">
              <input data-new-folder placeholder="${escapeAttr(t('recipes.folder.newPlaceholder'))}" maxlength="80" autocomplete="off">
              <button type="button" class="btn primary" data-new-create>${escapeHtml(t('recipes.folder.create'))}</button>
            </div>` : `
            <button type="button" class="btn yrc-dest-add" data-new-start>${lucide('folder-plus', 15)} ${escapeHtml(t('recipes.folder.newIn', { name: parentName }))}</button>`}
        </div>` : ''}`;

    host.querySelector('[data-dest-toggle]').addEventListener('click', async () => {
      folderOpen = !folderOpen;
      creatingFolder = false;
      folderQuery = '';
      if (folderOpen && !choices) await loadChoices();
      renderDest();
      // The list, not just its first row, should be in view (phones: keyboard up).
      if (folderOpen) host.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });

    const search = host.querySelector('[data-dest-search]');
    search?.addEventListener('input', () => {
      folderQuery = search.value || '';
      const pos = search.selectionStart;
      renderDest();
      const next = host.querySelector('[data-dest-search]');
      next?.focus();
      next?.setSelectionRange(pos, pos);
    });

    host.querySelectorAll('[data-folder]').forEach((btn) => btn.addEventListener('click', () => {
      folderId = btn.dataset.folder || null;
      folderOpen = false;
      renderDest();
    }));

    host.querySelector('[data-new-start]')?.addEventListener('click', () => {
      creatingFolder = true;
      renderDest();
      host.querySelector('[data-new-folder]')?.focus();
    });

    const newInput = host.querySelector('[data-new-folder]');
    const create = async () => {
      const name = String(newInput?.value || '').trim();
      if (!name) {
        newInput?.focus();
        return;
      }
      try {
        const folder = await createRecipeFolder(name, folderId);
        await loadChoices();
        folderId = folder.id;
        creatingFolder = false;
        folderOpen = false;
        renderDest();
      } catch (err) {
        console.error('[YANTA Recipes] folder not created', err);
        toast(t('recipes.folder.failed'), 'error');
      }
    };
    host.querySelector('[data-new-create]')?.addEventListener('click', create);
    newInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        create();
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        creatingFolder = false;
        renderDest();
      }
    });
  }

  // ---- actions --------------------------------------------------

  const openNoteAfterClose = (noteId) => {
    s.closeThen(async () => {
      const { openNote } = await import('../notes.js');
      await openNote(noteId);
    });
  };

  async function start() {
    const mine = ++ticket;
    preview = null;
    editedTitle = '';

    // Text first: a caption with a recipe needs no network at all.
    if (text) {
      const local = previewFromText(text, { title });
      if (local.recipe || !url) {
        preview = { ...local, url: url || local.url, finalUrl: url || local.finalUrl };
        renderPreview();
        // The post's picture (or the exact recipe, if the link has one) follows.
        if (preview.url) enrichFromLink(mine, preview.url);
        return;
      }
    }

    if (url) {
      renderLoading(t('recipes.loading', { host: (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } })() }));
      try {
        const res = await fetchRecipePreview(url);
        if (mine !== ticket || s.closed) return;
        preview = res;
        // The shared text may hold the recipe the page hides (copied caption).
        if (!preview.recipe && text) {
          const local = previewFromText(text, { title });
          if (local.recipe) preview = { ...preview, recipe: local.recipe, confidence: 'caption', via: 'caption', caption: text };
        }
        renderPreview();
      } catch (err) {
        if (mine !== ticket || s.closed) return;
        console.warn('[YANTA Recipes] read failed', err);
        renderFailed(err);
      }
      return;
    }

    if (imageFile) {
      preview = { kind: 'image', url: '', title, caption: '', recipe: null, confidence: 'none' };
      readWithAi();
      return;
    }

    renderAsk();
  }

  async function enrichFromLink(mine, link) {
    try {
      const res = await fetchRecipePreview(link);
      if (mine !== ticket || s.closed || busy || !preview) return;
      if (res.confidence === 'structured') {
        preview = { ...res, caption: preview.caption };
      } else {
        const image = res.recipe?.images?.[0] || res.image;
        if (!image || preview.recipe?.images?.length) return;
        preview = { ...preview, image, siteName: res.siteName || preview.siteName, finalUrl: res.finalUrl || preview.finalUrl };
      }
      renderPreview();
    } catch {}
  }

  async function readWithAi() {
    if (busy) return;
    busy = true;
    const mine = ++ticket;
    renderLoading(t('recipes.ai.reading'));
    try {
      const recipe = await aiReadRecipe({
        text: [preview?.title, preview?.caption || preview?.text].filter(Boolean).join('\n'),
        imageFile,
      });
      if (mine !== ticket || s.closed) return;
      if (recipe) {
        if (!recipe.images.length && preview?.image) recipe.images = [preview.image];
        preview = { ...preview, recipe, confidence: 'caption', via: 'ai' };
      } else {
        toast(t('recipes.ai.nothing'), 'error');
      }
    } catch (err) {
      console.warn('[YANTA Recipes] AI read failed', err);
      toast(err?.code === 'no-vision' ? err.message : t('recipes.ai.failed'), 'error');
    } finally {
      busy = false;
    }
    if (mine === ticket && !s.closed) renderPreview();
  }

  async function save({ open }) {
    if (busy) return;
    busy = true;
    s.foot.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const note = await saveRecipeNote(preview, {
        mode,
        title: editedTitle.trim() || recipeTitle(preview),
        folderId,
        imageFile,
      });
      if (open) {
        openNoteAfterClose(note.id);
      } else {
        s.close();
        actionToast(t('recipes.saved'), {
          actionLabel: t('recipes.open'),
          onAction: async () => {
            const { openNote } = await import('../notes.js');
            await openNote(note.id);
          },
        });
      }
    } catch (err) {
      console.error('[YANTA Recipes] save failed', err);
      toast(t('recipes.error.save'), 'error');
      busy = false;
      s.foot.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }

  start();
  return s;
}

function injectCss() {
  if (document.getElementById('yanta-recipe-css')) return;
  const style = document.createElement('style');
  style.id = 'yanta-recipe-css';
  style.textContent = `
/* Block flow, not grid: a grid row sizes an aspect-ratio box before its width is known. */
.yrc .ys-body > * { margin: 0; }
.yrc .ys-body > * + * { margin-top: var(--space-3); }
.yrc-bm { display: flex; flex-wrap: wrap; align-items: center; gap: 6px var(--space-2); padding-top: var(--space-3); border-top: 1px solid var(--border); font-size: var(--text-sm); color: var(--text-dim); }
.yrc-bm > svg { flex: none; }
.yrc-bm > span { flex: 1 1 14em; min-width: 0; }
.yrc-bm-link { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border: 1px dashed var(--accent); border-radius: 999px; color: var(--accent); font-weight: 600; text-decoration: none; cursor: grab; white-space: nowrap; }
.yrc-bm-link:active { cursor: grabbing; }
.yrc-bm-copy { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; font-size: var(--text-sm); }
.yrc-bm-alt { flex: 1 1 100%; }
.yrc-bm-alt summary { cursor: pointer; width: fit-content; }
.yrc-bm-alt > * + * { margin-top: var(--space-2); }
.yrc-bm-alt p { margin: var(--space-2) 0 0; }
.yrc-hero { width: 100%; aspect-ratio: 16 / 9; max-width: 100%; border-radius: var(--radius-control); overflow: hidden; background: var(--bg-elev-2); }
.yrc-seg + .ys-dim, .yrc-ai + .ys-dim { margin-top: var(--space-2); }
.yrc-ai { display: inline-flex; align-items: center; gap: 6px; }
.yrc-hero img { width: 100%; height: 100%; object-fit: cover; display: block; }
.yrc-title {
  width: 100%; min-width: 0; padding: 2px 0; border: 0; border-bottom: 1px solid transparent;
  background: transparent; color: var(--text); font: inherit; font-size: var(--text-xl); font-weight: 650; letter-spacing: -0.01em;
}
.yrc-title:focus { outline: none; border-bottom-color: var(--accent); }
.yrc-facts { color: var(--text-dim); font-size: var(--text-sm); }
.yrc-note { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); color: var(--text-dim); }
.yrc-note svg { flex: none; }
.yrc-note span { flex: 1; min-width: 0; }
.yrc-note.is-ok svg { color: var(--green, var(--accent)); }
.yrc-note.is-warn svg { color: var(--orange, var(--red)); }
.yrc-inline { flex: none; padding: 3px 10px; font-size: var(--text-sm); }
.yrc-ingredients ul { margin: 0; padding-left: 1.2em; display: grid; gap: 2px; font-size: var(--text-md); }
.yrc-caption { white-space: pre-line; font-size: var(--text-sm); color: var(--text-dim); max-height: 9.5em; overflow: hidden; }
.yrc-url { overflow-wrap: anywhere; }
.yrc-seg { display: grid; grid-template-columns: 1fr 1fr; padding: 3px; gap: 3px; border-radius: var(--radius-control); background: var(--bg-elev-2); }
.yrc-seg button {
  min-width: 0; padding: 7px 8px; border: 0; border-radius: calc(var(--radius-control) - 2px);
  background: transparent; color: var(--text-dim); font: inherit; font-size: var(--text-sm); font-weight: 600;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
}
.yrc-seg button[aria-checked="true"] { background: var(--bg-elev); color: var(--text); box-shadow: var(--shadow-surface, 0 1px 2px rgba(0,0,0,.2)); }
.yrc-dest { border-top: 1px solid var(--border); padding-top: var(--space-3); }
.yrc-dest-btn {
  display: flex; align-items: center; gap: var(--space-2); width: 100%; min-width: 0; min-height: 40px;
  padding: 6px 4px; border: 0; background: transparent; color: var(--text); font: inherit; cursor: pointer; text-align: left;
}
.yrc-dest-key { flex: none; font-size: var(--text-sm); color: var(--text-dim); }
.yrc-dest-value { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: flex-end; gap: 6px; font-weight: 600; }
.yrc-dest-value > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yrc-dest-value svg { flex: none; color: var(--accent); }
.yrc-dest-btn > svg { flex: none; color: var(--text-dim); }
.yrc-dest-panel { display: grid; gap: var(--space-2); margin-top: var(--space-1); }
.yrc-dest-panel input, .yrc-dest-new input {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 8px 11px; border: 1px solid var(--border);
  border-radius: var(--radius-control); background: var(--bg); color: var(--text); font: inherit;
}
.yrc-dest-list { display: grid; gap: 2px; max-height: 15.5rem; overflow: auto; overscroll-behavior: contain; }
.yrc-dest-opt {
  display: flex; align-items: center; gap: var(--space-2); width: 100%; min-width: 0; min-height: 40px;
  padding: 6px 10px 6px calc(10px + var(--depth, 0) * 18px); border: 0; border-radius: var(--radius-control);
  background: transparent; color: var(--text); font: inherit; text-align: left; cursor: pointer;
}
.yrc-dest-opt:hover { background: var(--bg-elev-2); }
.yrc-dest-opt[aria-selected="true"] { background: color-mix(in srgb, var(--accent) 12%, transparent); }
.yrc-dest-opt > svg { flex: none; color: var(--text-dim); }
.yrc-dest-opt[aria-selected="true"] > svg { color: var(--accent); }
.yrc-dest-opt > span { flex: 1; min-width: 0; display: grid; }
.yrc-dest-opt b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yrc-dest-opt small { font-size: var(--text-xs); color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.yrc-dest-add { justify-self: start; display: inline-flex; align-items: center; gap: 6px; max-width: 100%; }
.yrc-dest-new { display: flex; gap: var(--space-2); }
.yrc-dest-new .btn { flex: none; }
.yrc-field { display: grid; gap: var(--space-1); font-size: var(--text-sm); font-weight: 600; }
.yrc-field input, .yrc-paste textarea {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 9px 11px; border: 1px solid var(--border); border-radius: var(--radius-control);
  background: var(--bg); color: var(--text); font: inherit; font-weight: 400;
}
.yrc-paste summary { cursor: pointer; font-size: var(--text-sm); color: var(--text-dim); }
.yrc-paste textarea { margin-top: var(--space-2); resize: vertical; }
.yrc-loading { display: grid; gap: var(--space-2); }
.yrc-loading > * { margin: 0; }
.yrc-loading .ys-dim { display: flex; align-items: center; gap: 6px; }
.yrc-loading .ys-dim svg { animation: yrc-spin 1s linear infinite; }
.yrc-skel { border-radius: var(--radius-control); background: linear-gradient(90deg, var(--bg-elev-2), color-mix(in srgb, var(--bg-elev-2) 60%, var(--bg-elev)), var(--bg-elev-2)); background-size: 200% 100%; animation: yrc-shimmer 1.2s ease-in-out infinite; }
.yrc-skel-img { aspect-ratio: 16 / 9; }
.yrc-skel-line { height: 18px; }
.yrc-skel-line.short { width: 55%; }
@keyframes yrc-shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@keyframes yrc-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .yrc-skel, .yrc-loading .ys-dim svg { animation: none; } }
`;
  document.head.append(style);
}
