// English for the Studio screens. They were written in Korean only, and their Korean sentences still
// stand where they are used: the sentence is the key into studio-en.js. A sentence without a
// translation shows up in Korean (test/renderer-studio-english.test.js finds it).
// The playground, the shell and the joint screen use t('key') from common/i18n.js instead.
import { language, onLanguage } from './common/i18n.js';
import { EN, REPLIES } from './studio-en.js';

const HANGUL = /[가-힣]/;
/** Line breaks and indents of index.html do not belong to the sentence. */
export const tidy = (text) => text.replace(/\s+/g, ' ').trim();

/** tr('모션 {n}개를 로봇에 넣었어요.', { n: 3 }) */
export function tr(ko, vars) {
  const text = language() === 'en' ? EN[tidy(ko)] ?? ko : ko;
  return vars ? text.replace(/\{(\w+)\}/g, (hole, name) => (name in vars ? String(vars[name]) : hole)) : text;
}

/** One of the two texts of a kit: { ko, en }. */
export const pickText = (both) => both?.[language()] || both?.ko || '';

/** An answer the main process put into words, e.g. "서보 20/20개를 읽었어요." Unknown ones stay as they are. */
export function trReply(message) {
  const text = String(message ?? '');
  if (language() !== 'en') return text;
  for (const [pattern, en] of REPLIES) if (pattern.test(text)) return text.replace(pattern, en);
  return EN[tidy(text)] ?? text;
}

/**
 * Translates what index.html says: every Korean text, title, placeholder and aria-label below `roots`.
 * Call it once, before anything else writes into those parts; texts the page writes later use tr().
 * @param {Iterable<Element>} roots
 */
export function translatePage(roots) {
  /** @type {(() => void)[]} */
  const items = [];
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const ko = node.data;
      if (!HANGUL.test(ko)) continue;
      const [, before, after] = /^(\s*)[^]*?(\s*)$/.exec(ko);
      items.push(() => { node.data = before + tr(tidy(ko)) + after; });
    }
    for (const el of [root, ...root.querySelectorAll('*')]) {
      for (const name of ['title', 'placeholder', 'aria-label']) {
        const ko = el.getAttribute(name);
        if (ko && HANGUL.test(ko)) items.push(() => el.setAttribute(name, tr(ko)));
      }
    }
  }
  const apply = () => items.forEach((item) => item());
  onLanguage(apply);
  apply();
}
