/**
 * The CSS-rule helper is load-bearing for five gates and broke five times.
 *   node scripts/verify-css-rule.mjs
 *
 * Each case below is a bug that actually shipped: whole-block comparison, substring
 * collision, first-match hiding an @media override, a comment swallowed into the
 * selector, and a comma list passed where one selector was expected.
 */
import { has } from './lib/css-rule.mjs';
let bad = 0;
const t = (l, c) => { console.log((c ? 'OK   ' : 'FAIL ') + l); if (!c) bad++; };

const CSS = [
  '/* a comment above the rule */',
  '.prose{min-width:0;max-width:100%;overflow-wrap:break-word}',
  '.prose p,.prose li{text-align:justify;hyphens:auto}',
  '.prose li{margin:0 0 .55em}',
  '.postwin .poststage{position:relative;display:grid;min-width:0}',
  '@media (max-width:640px){.prose h2{margin-top:1.9em}}',
  '.prose h2{margin:2.4em 0 .55em}'
].join('\n');

t('a comment above the rule does not hide it', has(CSS, '.prose', 'max-width:100%'));
t('a MERGED declaration is found', has(CSS, '.postwin .poststage', 'display:grid'));
t('a merged sibling does not mask it', has(CSS, '.postwin .poststage', 'min-width:0'));
t('a list member is found by its own name', has(CSS, '.prose li', 'text-align:justify'));
t('the other list member too', has(CSS, '.prose p', 'text-align:justify'));
t('a LATER single-selector rule is also scanned', has(CSS, '.prose li', 'margin:0 0 .55em'));
t('an @media override is seen', has(CSS, '.prose h2', 'margin-top:1.9em'));
t('the base rule outside @media is seen too', has(CSS, '.prose h2', 'margin:2.4em'));
t('a comma LIST is not a selector', !has(CSS, '.prose p,.prose li', 'text-align:justify'));
t('an absent declaration is false', !has(CSS, '.prose', 'text-align:center'));
t('an absent selector is false', !has(CSS, '.nope', 'color:red'));
t('a substring is not a selector', !has(CSS, '.pros', 'max-width:100%'));
console.log(bad === 0 ? '\nCSS RULE OK' : '\nCSS RULE BAD=' + bad);
process.exit(bad === 0 ? 0 : 1);
