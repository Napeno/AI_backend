// Only commands starting with b, f, n, r or t collide with JSON escapes (\b,
// \f, \n, \r, \t). Any other letter is doubled by the fallback below.
const LATEX_COMMANDS = new Set([
  'backslash', 'bar', 'because', 'begin', 'beta', 'bf', 'big', 'bigcap', 'bigcup', 'bigg', 'biggl', 'biggr',
  'bigl', 'bigr', 'binom', 'blacksquare', 'bmod', 'boldsymbol', 'bot', 'boxed', 'bullet',
  'flat', 'forall', 'frac', 'frown',
  'nabla', 'natural', 'ne', 'nearrow', 'neg', 'neq', 'newline', 'nexists', 'ngeq', 'ngtr', 'ni', 'nleq', 'nless',
  'nmid', 'nolimits', 'not', 'notin', 'nparallel', 'nsubseteq', 'nu', 'nwarrow',
  'rangle', 'rbrace', 'rbrack', 'rceil', 'rfloor', 'rho', 'right', 'rightarrow', 'rightharpoonup',
  'rightharpoondown', 'rightleftarrows', 'rightleftharpoons', 'rightrightarrows', 'rightarrowtail', 'rm', 'rvert', 'rVert',
  'tan', 'tanh', 'tau', 'tbinom', 'text', 'textbf', 'textit', 'textnormal', 'textrm', 'textsubscript',
  'textsuperscript', 'tfrac', 'therefore', 'theta', 'thinspace', 'tilde', 'times', 'to', 'top', 'triangle',
  'triangleleft', 'triangleright',
  'uparrow', 'updownarrow', 'upsilon',
]);

const formulaRule = (language = 'vi') => (language === 'vi'
  ? 'Khi viết công thức, ưu tiên ký tự Unicode (→, ⇌, ₂, ², ×, …). Công thức hóa học viết chỉ số dưới bằng Unicode như Cs₂O, H₂O, H₂SO₄; không dùng \\ce, \\dots, \\ldots, \\cdots. Chỗ trống cần điền hệ số viết là "…" hoặc "?". Nếu buộc dùng LaTeX thì bọc trong \\( ... \\), chỉ số nhiều ký tự dùng ngoặc nhọn như x_{12}, và trong JSON mọi dấu \\ của LaTeX phải viết thành \\\\.'
  : 'Prefer Unicode symbols in formulas (→, ⇌, ₂, ², ×, …). Write chemical formulas with Unicode subscripts such as Cs₂O, H₂O, H₂SO₄; do not use \\ce, \\dots, \\ldots or \\cdots. Write a missing coefficient as "…" or "?". If LaTeX is unavoidable, wrap it in \\( ... \\), brace multi-character scripts like x_{12}, and in JSON write every LaTeX backslash as \\\\.');

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';
const chemistryToUnicode = value => String(value)
  .replace(/<=>|<->/g, '⇌')
  .replace(/-->?|->/g, '→')
  .replace(/([A-Za-z)\]])(\d+)/g, (_, before, digits) => before + digits.replace(/\d/g, digit => SUBSCRIPT_DIGITS[digit]));

// Models still emit \dots or mhchem \ce{} despite the rule; neither is
// understood by the client renderer, so turn them into plain Unicode.
// "\( \text{H}_2\text{SO}_4 \)" -> "H₂SO₄". Only segments made of
// \text/\mathrm wrappers, letters, digit subscripts, + and arrows are
// converted; real math (fractions, powers, other commands) is left as LaTeX.
const SIMPLE_CHEMISTRY_SEGMENT = /^(?:\s|\\+(?:text|mathrm)\{|[{}]|[A-Za-z]|\d|_\{?\d+\}?|\+|\\+(?:rightarrow|to|longrightarrow)\b|→|\(|\)|↑|↓|…|\?)*$/;
const simplifyChemistrySegment = (segment) => {
  const opens = (segment.match(/\{/g) || []).length;
  const closes = (segment.match(/\}/g) || []).length;
  const balanced = opens > closes ? `${segment}${'}'.repeat(opens - closes)}` : segment;
  if (!/[A-Z]/.test(balanced) || !SIMPLE_CHEMISTRY_SEGMENT.test(segment)) return null;
  return balanced
    .replace(/\\+(?:text|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\+(?:rightarrow|to|longrightarrow)\b/g, '→')
    .replace(/_\{?(\d+)\}?/g, (_, digits) => digits.replace(/\d/g, digit => SUBSCRIPT_DIGITS[digit]))
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeFormulaText = value => String(value ?? '')
  .replace(/\\+ce\{([^{}]*)\}/g, (_, formula) => chemistryToUnicode(formula))
  .replace(/\\+[lc]?dots\b/g, '…')
  .replace(/\\+\(([\s\S]*?)\\+\)/g, (match, segment) => simplifyChemistrySegment(segment) ?? match);

// Gemini often emits a single LaTeX backslash. JSON.parse then treats \r, \t,
// \f, \n and \b as control characters, so \rightarrow becomes a carriage return
// plus "ightarrow". Double only the backslash of a real command, and keep a
// genuine JSON escape such as \n before ordinary text.
const escapeLatexBackslashes = (json) => {
  let result = '';
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index];
    if (char !== '\\') {
      result += char;
      continue;
    }
    const next = json[index + 1] || '';
    const command = json.slice(index + 1).match(/^[A-Za-z]+/)?.[0] || '';
    if (next === '"' || next === '\\' || next === '/') {
      result += `\\${next}`;
      index += 1;
      continue;
    }
    if (LATEX_COMMANDS.has(command)) {
      result += '\\\\';
      continue;
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}/.test(json.slice(index + 2, index + 6))) {
      result += json.slice(index, index + 6);
      index += 5;
      continue;
    }
    if ('bfnrt'.includes(next)) {
      result += `\\${next}`;
      index += 1;
      continue;
    }
    result += '\\\\';
  }
  return result;
};

// Common model slips that make JSON.parse fail with "Expected double-quoted
// property name": trailing commas, // or /* */ comments and unquoted or
// single-quoted keys. Strings are copied verbatim so their content is safe.
const repairJsonSyntax = (json) => {
  let result = '';
  let inString = false;
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index];
    if (inString) {
      result += char;
      if (char === '\\') { result += json[index + 1] || ''; index += 1; } else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; result += char; continue; }
    if (char === '/' && json[index + 1] === '/') { while (index < json.length && json[index] !== '\n') index += 1; continue; }
    if (char === '/' && json[index + 1] === '*') { const end = json.indexOf('*/', index + 2); index = end < 0 ? json.length : end + 1; continue; }
    if (char === ',') {
      const rest = json.slice(index + 1).match(/^\s*(?:\/\/[^\n]*\s*)*([}\]])/);
      if (rest) continue;
    }
    if (char === "'" ) {
      const end = json.indexOf("'", index + 1);
      if (end > index && /^\s*:/.test(json.slice(end + 1))) { result += `"${json.slice(index + 1, end).replace(/"/g, '\\"')}"`; index = end; continue; }
    }
    if (/[A-Za-z_$]/.test(char) && /[{,]\s*$/.test(result)) {
      const key = json.slice(index).match(/^([A-Za-z_$][\w$]*)\s*:/);
      if (key) { result += `"${key[1]}"`; index += key[1].length - 1; continue; }
    }
    result += char;
  }
  return result;
};

const parseModelJson = (text, invalidMessage = 'Model returned invalid JSON') => {
  const value = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const objectAt = value.indexOf('{');
  const arrayAt = value.indexOf('[');
  const useArray = arrayAt !== -1 && (objectAt === -1 || arrayAt < objectAt);
  const open = useArray ? '[' : '{';
  const close = useArray ? ']' : '}';
  const first = value.indexOf(open);
  const last = value.lastIndexOf(close);
  if (first < 0 || last < first) throw new Error(invalidMessage);
  const json = escapeLatexBackslashes(value.slice(first, last + 1));
  try {
    return JSON.parse(json);
  } catch (error) {
    try {
      return JSON.parse(repairJsonSyntax(json));
    } catch {
      throw error;
    }
  }
};

module.exports = { repairJsonSyntax, escapeLatexBackslashes, formulaRule, normalizeFormulaText, parseModelJson };
