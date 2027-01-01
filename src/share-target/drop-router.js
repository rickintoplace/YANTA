// ============================================================
// YANTA — text dropped into the app from elsewhere
//
// Mark text in a browser, a mail or a chat and drag it onto YANTA:
//   - a YANTA share link opens the share;
//   - a feed or a YouTube channel link becomes a source, right away;
//   - text that names a moment opens the event editor, filled in
//     (the same parser and second look as the share sheet);
//   - text dropped on a calendar day without a date of its own becomes
//     an event on that day;
//   - a recipe — a link to a food site or recipe page, or text that
//     reads as one — opens the recipe sheet; so does anything dropped on
//     (or pasted into) the Recipes folder or one of its subfolders;
//   - anything else asks once whether to make a note of it — in the
//     folder it was dropped on, or the one open on the dashboard. A link
//     can also become a recipe from there (first choice for social posts).
//
// main.js decides that a drop is ours (external, not onto an editor or
// another drop zone) and passes the target; this module only routes.
// Lazy, like the share router it reuses.
// ============================================================

import { actionToast, state, toast } from '../core.js';
import { getLocale, t } from '../i18n/index.js';
import { draftEventFromText } from '../calendar-text-event.js';
import { dateOrderForLocale } from '../calendar-text-parse.js';
import { handleEventText } from './share-router.js';
import { isUsableRecipe, parseRecipeText, recipeUrlKind } from '../recipes/recipe-parse.js';
import { isRecipesFolder } from '../recipes/recipe-folder.js';
import { openSpaceLink } from '../spaces/space-server.js';

const TITLE_MAX = 80;

/** The one URL a drop consists of, or ''. */
export function droppedUrl(text, uriList = '') {
  const fromList = String(uriList || '').split(/\r?\n/).find((l) => l && !l.startsWith('#')) || '';
  const candidate = (fromList || String(text || '')).trim();
  return /^https?:\/\/\S+$/i.test(candidate) ? candidate : '';
}

/*
  Links that are a subscription in themselves: feed files and paths, and
  YouTube channels (not single videos — those are something to note).
*/
export function isSubscribableUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }

  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const path = u.pathname.toLowerCase();

  if (host === 'youtube.com') {
    return /^\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)(?:\/(?:videos|featured|streams)?)?\/?$/.test(u.pathname) ||
      path.startsWith('/feeds/videos.xml');
  }

  return /\.(?:rss|atom)$/.test(path) ||
    /\/(?:feed|rss|atom)(?:\.xml)?\/?$/.test(path) ||
    /\/feeds?\//.test(path) ||
    /(?:^|\.)feeds?\./.test(host) ||
    /\.xml$/.test(path) && /rss|feed|atom/.test(path);
}

function folderName(folderId) {
  if (!folderId) return t('drop.rootFolder');
  return state.folders.get(folderId)?.name || t('drop.rootFolder');
}

function noteTitleFrom(text) {
  const first = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
  const clean = first.replace(/^#+\s*/, '').replace(/\s+/g, ' ');
  return clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 1).trimEnd()}…` : clean;
}

async function addSource(url) {
  const { addRssFeedFromUniversalInput } = await import('../rss/rss-actions.js');
  try {
    await addRssFeedFromUniversalInput(url);
    toast(t('shareTarget.saved.rss'), 'success');
    return true;
  } catch (err) {
    toast(err?.message || t('drop.sourceFailed'), 'error');
    return false;
  }
}

async function createNote(text, folderId) {
  const { createNoteAction } = await import('../ai/app-actions.js');
  const lines = String(text || '').trim().split(/\r?\n/);
  const title = noteTitleFrom(text) || t('drop.untitled');

  // The first line is the title; the rest is the body — unless the text
  // is a single line, which then also stays in the body.
  const body = lines.length > 1 ? lines.slice(1).join('\n').trim() : String(text || '').trim();

  const note = await createNoteAction({ title, body, folderId: folderId || null });

  actionToast(t('drop.noteCreated', { folder: folderName(folderId) }), {
    actionLabel: t('drop.openNote'),
    onAction: async () => {
      const { openNote } = await import('../notes.js');
      await openNote(note.id);
    },
    type: 'success',
  });
}

async function openRecipe({ url = '', text = '', folderId = null }) {
  const { openRecipeImport } = await import('../recipes/recipe-sheet.js');
  openRecipeImport({ url, text: url ? '' : text, folderId: folderId || null });
  return 'recipe';
}

/** Text that reads as a recipe (ingredients and steps), as in the share router. */
function looksLikeRecipe(text) {
  if (String(text || '').length < 40) return false;
  const { recipe, score } = parseRecipeText(text);
  return score >= 3 && isUsableRecipe(recipe);
}

/**
 * Routes a drop. Resolves to what happened: 'source', 'event', 'note',
 * 'capture', 'recipe' or null (cancelled / nothing to do).
 *
 * @param {object} drop
 * @param {string} drop.text      text/plain of the drag
 * @param {string} [drop.uriList] text/uri-list of the drag
 * @param {string|null} [drop.folderId]  folder it was dropped on, if any
 * @param {string} [drop.date]    YYYY-MM-DD of a calendar day it was dropped on
 */
export async function routeDroppedText({ text = '', uriList = '', folderId = undefined, date = '' } = {}) {
  const source = String(text || '').trim() || String(uriList || '').trim();
  if (!source) return null;

  if (openSpaceLink(source) || openSpaceLink(uriList)) return 'space';

  const url = droppedUrl(source, uriList);
  const targetFolder = folderId !== undefined ? folderId : (state.dashboardFolderId || null);
  // The folder open on the dashboard counts only while the dashboard shows it.
  const intentFolder = folderId !== undefined ? folderId : (state.surface === 'dashboard' ? state.dashboardFolderId : null);

  // Dropped on, or pasted into, the Recipes folder: that is the intent.
  if (!date && isRecipesFolder(intentFolder)) {
    return openRecipe({ url, text: source, folderId: intentFolder });
  }

  if (url && isSubscribableUrl(url)) {
    return (await addSource(url)) ? 'source' : null;
  }

  const urlKind = url ? recipeUrlKind(url) : null;
  if (urlKind === 'recipe') return openRecipe({ url });
  // Before the date parser: "20 Min." in a recipe is not an appointment.
  if (!url && !date && looksLikeRecipe(source)) return openRecipe({ text: source });

  const draft = url ? null : draftEventFromText(source, { dateOrder: dateOrderForLocale(getLocale()) });

  if (draft) {
    await handleEventText(source, { draft });
    return 'event';
  }

  // A day in the calendar is a date of its own.
  if (date) {
    const { openCalendar, openNewCalendarEvent } = await import('../calendar.js');
    openCalendar?.({ push: false });
    openNewCalendarEvent({
      title: noteTitleFrom(source).slice(0, 140),
      start: `${date}T00:00:00`,
      allDay: true,
      description: source,
    });
    return 'event';
  }

  const { yantaChoice } = await import('../dialogs.js');

  // A social post is often a recipe: then saving it as one comes first.
  const social = urlKind === 'social';
  const recipeChoice = { id: 'recipe', icon: 'chef-hat', primary: social, label: t('drop.saveRecipe'), hint: t('drop.saveRecipeHint') };
  const choices = [
    ...(social ? [recipeChoice] : []),
    { id: 'note', icon: 'file-plus', primary: !social, label: t('drop.createNoteIn', { folder: folderName(targetFolder) }) },
    { id: 'capture', icon: 'zap', label: t('drop.capture'), hint: t('drop.captureHint') },
  ];
  // Page text that did not read as a recipe on its own may still be one.
  if (!social && (url || (source.length > 120 && source.includes('\n')))) choices.push(recipeChoice);
  if (url) choices.push({ id: 'source', icon: 'rss', label: t('drop.addSource'), hint: t('drop.addSourceHint') });

  const preview = source.length > 160 ? `${source.slice(0, 159)}…` : source;
  const choice = await yantaChoice({
    title: t('drop.title'),
    message: preview,
    icon: 'download',
    choices,
    cancelLabel: t('common.cancel'),
  });

  if (choice === 'note') {
    await createNote(source, targetFolder);
    return 'note';
  }

  if (choice === 'capture') {
    const { captureToJournal } = await import('../journal.js');
    await captureToJournal(source, { source: 'drop' });
    toast(t('shareTarget.saved.capture'), 'success');
    return 'capture';
  }

  if (choice === 'source') return (await addSource(url)) ? 'source' : null;

  if (choice === 'recipe') return openRecipe({ url, text: source });

  return null;
}
