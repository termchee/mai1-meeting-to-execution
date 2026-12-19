// Repairs Thai text that was UTF-8 but got decoded as code page 437, which happens to file names inside ZIP archives
// extracted on Windows ("ประชุม" turns into "α╕¢α╕úα╕░α╕èα╕╕α╕í"). Text that is not such a mix-up is returned unchanged.
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
const BYTE = new Map([...CP437].map((ch, i) => [ch, 0x80 + i]));
const RUN = new RegExp(`[${CP437.replace(/[\]\\^-]/g, '\\$&')}]{3,}`, 'g');
const THAI = /[\u0E00-\u0E7F]/;

function decodeRun(run) {
  const bytes = Uint8Array.from(run, (ch) => BYTE.get(ch));
  // A stored text may have been cut in the middle of a character, so up to two trailing bytes may be dropped.
  for (let cut = 0; cut <= 2 && cut < bytes.length; cut++) {
    try {
      const out = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytes.length - cut));
      return THAI.test(out) ? out : run;
    } catch { /* try a shorter run */ }
  }
  return run;
}

export function repairMojibake(value) {
  const s = String(value ?? '');
  return s.includes('α') ? s.replace(RUN, decodeRun) : s;
}
