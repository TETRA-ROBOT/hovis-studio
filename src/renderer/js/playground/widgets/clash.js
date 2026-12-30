// Several servos with one ID: how to say it, and what to do about it.
import { h } from '../../common/ui.js';
import { t } from '../../common/i18n.js';

export const idList = (ids) => ids.map((id) => `#${id}`).join(', ');

export const clashSteps = () => h('div', {},
  h('p', {}, t('scan.clashDesc')),
  h('ol', {}, ['scan.clash1', 'scan.clash2', 'scan.clash3'].map((k) => h('li', {}, t(k)))));
