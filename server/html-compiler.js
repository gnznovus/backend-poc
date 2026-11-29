// Real (non-AI) HTML intake -> native Gutenberg blocks.
// Intentionally strict subset: reject unsupported HTML rather than silently lose content.
const escapeText = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const decodeEntities = value => value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi, (_, entity) => {
  const named = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  const key = entity.toLowerCase();
  if (key in named) return named[key];
  const numeric = key.startsWith('#x') ? parseInt(key.slice(2),16) : parseInt(key.slice(1),10);
  return numeric > 0 && numeric <= 0x10ffff && !(numeric>=0xd800 && numeric<=0xdfff) ? String.fromCodePoint(numeric) : '\ufffd';
});
export function compileHtml(input) {
  const html = input.sourceHtml;
  if (typeof html !== 'string' || html.length < 7 || html.length > 12000) throw new Error('invalid_source_html');
  // Reject scripts, attributes, nested blocks and unsupported tags. This is an explicit subset, not a full HTML compiler.
  const cleaned = html.trim();
  if (/<!--[\s\S]*?-->/.test(cleaned) || /<\/?(?:script|style|iframe|svg|form|textarea|object|embed|template)\b/i.test(cleaned)) throw new Error('unsupported_html');
  const block = /<(h[1-6]|p)>([^<>]*)<\/\1>/gi;
  let cursor=0, match, fragments=[], count=0;
  while ((match=block.exec(cleaned))!==null) {
    if (cleaned.slice(cursor,match.index).trim()) throw new Error('unsupported_html');
    const tag=match[1].toLowerCase(), text=escapeText(decodeEntities(match[2].trim()));
    if (!text) throw new Error('empty_block');
    if(tag==='p') fragments.push('<!-- wp:paragraph -->\n<p>'+text+'</p>\n<!-- /wp:paragraph -->');
    else {
      const level=Number(tag[1]);
      const attrs=level===2?'':(' '+JSON.stringify({level}));
      fragments.push('<!-- wp:heading'+attrs+' -->\n<'+tag+' class="wp-block-heading">'+text+'</'+tag+'>\n<!-- /wp:heading -->');
    }
    count++;cursor=block.lastIndex;
  }
  if (!count || cleaned.slice(cursor).trim()) throw new Error('unsupported_html');
  return {title:input.title,blockMarkup:fragments.join('\n\n'),blockCount:count,engine:'html-core-v1',sourceType:'html'};
}
