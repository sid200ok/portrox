/**
 * Does ANY rule targeting EXACTLY this selector declare this property?
 *
 * Four bugs in four hand-rolled versions, copied across three gates:
 *  1. comparing the whole declaration block broke when a declaration was MERGED in
 *  2. substring matching: '.prose li' is inside '.prose p,.prose li'
 *  3. first-match only: an @media override for the same selector was never seen
 *  4. the selector capture included the /* comment *\/ above the rule, so EVERY
 *     comparison failed on correct CSS
 *
 * ONE implementation, imported. Comments stripped first; every innermost block
 * scanned; the selector list split on commas and compared EXACTLY.
 */
// sel is ONE selector, not a comma list. A rule written '.prose p,.prose li{...}'
// targets two selectors; ask about '.prose p' OR '.prose li'. Passing the whole
// list string compares '.prose p' against '.prose p,.prose li' and correctly fails.
export function has(src, sel, decl) {
  const css = String(src).replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const sels = m[1].split(',').map(x => x.trim());
    if (sels.includes(sel) && m[2].includes(decl)) return true;
  }
  return false;
}
