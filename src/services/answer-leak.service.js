// Normal chat turns must stay Socratic: the complete answer is only unlocked
// through the full-answer flow. Gemini tends to obey "cho đáp án luôn" in the
// student message, so the reply is checked here after generation.

const SUBSCRIPTS = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9' };
const ARROW = / *(?:→|⟶|->|-->|=>|⇌|\\rightarrow|\\longrightarrow|\\to\b|\\rightleftharpoons) */;
const TERM = String.raw`(?:\d+ ?)?[A-Z][A-Za-z0-9()]*(?: ?\((?:k|l|r|dd|aq|s|g|đặc|loãng)\))?(?: ?[↑↓])?`;
const SIDE = String.raw`(?:${TERM} *\+ *)*${TERM}`;
const EQUATION = new RegExp(`(${SIDE})${ARROW.source}(${SIDE})`, 'g');
const PLACEHOLDER = /…|\.{2,}|\?|_{2,}|□|\[\s*\]/;

const DIRECT_REQUEST = /(đáp\s*án|kết\s*quả|lời\s*giải)\s*(trực\s*tiếp|luôn|ngay|đầy\s*đủ|cuối)|cho\s*(?:tớ|mình|em|tôi|t|m)?\s*(?:xin\s*)?(?:đáp\s*án|kết\s*quả)|(?:giải|làm|viết)\s*(?:hộ|giùm|giúp|dùm)|dap\s*an\s*(truc\s*tiep|luon|ngay)|cho\s*dap\s*an|(?:give|tell|show)\s*(?:me\s*)?(?:the\s*)?(?:final\s*|full\s*|direct\s*)?answer|just\s*(?:the\s*)?answer/i;

const wantsDirectAnswer = message => DIRECT_REQUEST.test(String(message || ''));

// Plain text version of whatever notation Gemini used (LaTeX, \ce, subscripts).
const toPlainFormula = value => String(value || '')
  .replace(/\\+ce\{([^{}]*)\}/g, '$1')
  .replace(/\\+\(|\\+\)|\\+\[|\\+\]|\$/g, '')
  .replace(/\\+(?:text|mathrm)\{([^{}]*)\}/g, '$1')
  .replace(/_\{(\d+)\}|_(\d+)/g, (_, braced, bare) => braced || bare)
  .replace(/[₀-₉]/g, digit => SUBSCRIPTS[digit])
  .replace(/\\+(?:rightarrow|longrightarrow|to|rightleftharpoons)\b/g, '→');

const countAtoms = formula => {
  const stack = [{}];
  const tokens = formula.match(/[A-Z][a-z]?|\d+|\(|\)/g) || [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];
    const multiplier = /^\d+$/.test(next || '') ? Number(next) : 1;
    if (token === '(') {
      stack.push({});
    } else if (token === ')') {
      const group = stack.pop();
      if (!group || !stack.length) return null;
      Object.entries(group).forEach(([element, count]) => {
        stack[stack.length - 1][element] = (stack[stack.length - 1][element] || 0) + count * multiplier;
      });
      if (multiplier !== 1 || /^\d+$/.test(next || '')) index += 1;
    } else if (/^[A-Z]/.test(token)) {
      stack[stack.length - 1][token] = (stack[stack.length - 1][token] || 0) + multiplier;
      if (/^\d+$/.test(next || '')) index += 1;
    }
  }
  return stack.length === 1 ? stack[0] : null;
};

const parseSide = side => side.split('+').map((raw) => {
  const term = raw.replace(/\((?:k|l|r|dd|aq|s|g|đặc|loãng)\)|[↑↓\s]/g, '');
  const match = term.match(/^(\d*)([A-Z][A-Za-z0-9()]*)$/);
  if (!match) return null;
  const atoms = countAtoms(match[2]);
  return atoms ? { coefficient: Number(match[1] || 1), formula: match[2], atoms } : null;
});

const totalAtoms = species => species.reduce((total, item) => {
  Object.entries(item.atoms).forEach(([element, count]) => { total[element] = (total[element] || 0) + count * item.coefficient; });
  return total;
}, {});

const sameAtoms = (left, right) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return keys.size > 0 && [...keys].every(key => left[key] === right[key]);
};

const equationKey = (left, right) => [left, right]
  .map(side => side.map(item => `${item.coefficient}${item.formula}`).sort().join('+'))
  .join('=>');

// Complete, balanced chemical equations in a text, e.g. "Zn + 2HCl → ZnCl₂ + H₂↑".
const findBalancedEquations = (value) => {
  const plain = toPlainFormula(value);
  const found = [];
  for (const match of plain.matchAll(EQUATION)) {
    if (PLACEHOLDER.test(match[0])) continue;
    const left = parseSide(match[1]);
    const right = parseSide(match[2]);
    if (left.includes(null) || right.includes(null)) continue;
    if (!sameAtoms(totalAtoms(left), totalAtoms(right))) continue;
    found.push({ text: match[0], key: equationKey(left, right), left, right });
  }
  return found;
};

const MATH_PROBLEM = /[a-z]\s*[+\-−*×/^²]|[+\-−*×/]\s*[a-z]\b|\d\s*[a-z]\b/i;
const MATH_RESULT = /(?:^|[^A-Za-z0-9])([a-z])\s*=\s*(−?-?\d+(?:[.,]\d+)?(?:\/\d+)?)(?!\s*[+\-−×*/^(]|\s*[a-z]|[\d,]|\.\d)/gi;

const findMathResults = (response, question) => {
  if (!/=/.test(question) || !MATH_PROBLEM.test(question)) return [];
  const questionValues = new Set([...String(question).matchAll(MATH_RESULT)].map(match => match[0].trim()));
  return [...toPlainFormula(response).matchAll(MATH_RESULT)]
    .filter(match => !questionValues.has(match[0].trim()))
    .map(match => match[0].replace(/^[^A-Za-z]/, '').trim());
};

/**
 * Returns the parts of `response` that give away the complete answer to
 * `question`. Chemistry is always checked; a bare "x = 5" result is only
 * treated as a leak when the student explicitly asked for the answer, since
 * hints legitimately mention values like "thử x = 2".
 */
const detectAnswerLeak = (response, question) => {
  const questionKeys = new Set(findBalancedEquations(question).map(item => item.key));
  const equations = findBalancedEquations(response).filter(item => !questionKeys.has(item.key));
  const mathResults = wantsDirectAnswer(question) ? findMathResults(response, question) : [];
  return { leaked: equations.length > 0 || mathResults.length > 0, equations, mathResults };
};

// Deterministic last resort when the rewritten reply still leaks: hide the
// coefficients (or the products when all coefficients are 1) and the value.
const maskAnswerLeak = (response, question) => {
  let masked = String(response || '');
  const { equations, mathResults } = detectAnswerLeak(masked, question);
  if (equations.length) {
    masked = toPlainFormula(masked);
    equations.forEach(({ text, left, right }) => {
      const hasCoefficients = [...left, ...right].some(item => item.coefficient > 1);
      const [lhs, rhs] = text.split(ARROW);
      const hint = hasCoefficients
        ? `${lhs.replace(/(^|\+\s*)\d+\s*(?=[A-Z])/g, '$1…')} → ${rhs.replace(/(^|\+\s*)\d+\s*(?=[A-Z])/g, '$1…')}`
        : `${lhs.trim()} → …`;
      masked = masked.replace(text, hint.replace(/([A-Za-z)])(\d+)/g, (_, before, digits) => before + digits.replace(/\d/g, digit => '₀₁₂₃₄₅₆₇₈₉'[digit])));
    });
  }
  mathResults.forEach((result) => {
    masked = masked.replace(result, result.replace(/=\s*.+$/, '= …'));
  });
  return masked;
};

const buildLeakRepairPrompt = (language = 'vi', leak = {}) => {
  const leakedParts = [...(leak.equations || []).map(item => item.text), ...(leak.mathResults || [])].join('; ');
  return language === 'vi'
    ? `Câu trả lời vừa rồi đã đưa ra đáp án hoàn chỉnh (${leakedParts}). Đây là lượt chat gợi mở, học sinh chưa mở khóa lời giải đầy đủ. Hãy viết lại câu trả lời: giữ phần định hướng, nhưng KHÔNG viết phương trình đã cân bằng đầy đủ hoặc kết quả cuối cùng. Để trống phần quan trọng nhất bằng "…" (ví dụ hệ số hoặc chất sản phẩm) và kết thúc bằng một câu hỏi để học sinh tự điền. Chỉ trả về câu trả lời mới, không nhắc đến yêu cầu này.`
    : `Your previous reply gave the complete answer (${leakedParts}). This is a guided chat turn and the student has not unlocked the full solution. Rewrite it: keep the guidance, but do NOT write the fully balanced equation or the final result. Leave the key part as "…" (for example a coefficient or a product) and end with one question so the student fills it in. Return only the new reply and do not mention this instruction.`;
};

/**
 * Rewrites a reply that leaked the complete answer. `startChat` rebuilds the
 * session from history on every call, so the leaked turn is passed in
 * explicitly. Falls back to masking when the rewrite still leaks or fails.
 */
const guardAgainstAnswerLeak = async ({ response, question, geminiHistory = [], prompt, systemInstruction, language = 'vi', cleanup = value => value }) => {
  const leak = detectAnswerLeak(response, question);
  if (!leak.leaked) return response;
  // Lazy require keeps this module free of Gemini setup for unit tests.
  const { startChat, makeRequestWithRetry, extractResponseText } = require('./gemini.service');
  console.warn('Reply leaked the complete answer, asking for a guided rewrite:', leak.equations.map(item => item.text).concat(leak.mathResults));
  let guarded = response;
  try {
    const repairChat = startChat([
      ...geminiHistory,
      { role: 'user', parts: [{ text: prompt }] },
      { role: 'model', parts: [{ text: response }] },
    ], systemInstruction);
    const repaired = await makeRequestWithRetry(() => repairChat.sendMessage([{ text: buildLeakRepairPrompt(language, leak) }]));
    guarded = cleanup(extractResponseText(repaired)) || response;
  } catch (error) {
    console.error('Guided rewrite failed:', error.message);
  }
  return detectAnswerLeak(guarded, question).leaked ? maskAnswerLeak(guarded, question) : guarded;
};

// All student turns, so an equation the student wrote earlier is not a leak.
const studentText = (history = []) => history
  .filter(message => message.role === 'user')
  .map(message => (message.parts || []).map(part => part.text || '').join('\n'))
  .join('\n');

// Feedback on a wrong answer must not state the correction, e.g. "Hệ số đúng
// trước HCl phải là 2" or "Cần đặt 2 trước HCl".
const STATED_CORRECTION = [
  /(?:hệ\s*số|đáp\s*án|kết\s*quả|nghiệm|giá\s*trị|số\s*đúng)[^.?!\n]{0,40}?(?:phải\s*là|là|bằng|=)\s*[−-]?\d/i,
  /(?:cần|phải|nên)\s*(?:đặt|điền|ghi|thêm|sửa\s*thành)(?:\s*hệ\s*số)?\s*[−-]?\d/i,
  /(?:correct|right)\s*(?:coefficient|answer|result|value)[^.?!\n]{0,40}?(?:is|=)\s*[−-]?\d/i,
  /\b(?:should|must)\s*(?:be|put|write)\s*[−-]?\d/i,
];

// "thêm hệ số 2 vào trước Al2O3" suggests a coefficient; it is only a leak
// when the student did not already write that coefficient themselves.
const SUGGESTED_COEFFICIENT = /(?:thêm|đặt|điền|ghi|dùng)\s*(?:hệ\s*số\s*)?(\d+)\s*(?:vào\s*)?(?:trước|cho)\s*([A-Z][A-Za-z0-9₀-₉()]*)/g;

const revealsCorrection = (feedback, question) => {
  const text = String(feedback || '');
  if (STATED_CORRECTION.some(pattern => pattern.test(text))) return true;
  const studentFormula = toPlainFormula(question).replace(/\s+/g, '');
  const suggestsNewCoefficient = [...text.matchAll(SUGGESTED_COEFFICIENT)]
    .some(([, coefficient, formula]) => !studentFormula.includes(`${coefficient}${toPlainFormula(formula)}`));
  if (suggestsNewCoefficient) return true;
  return findBalancedEquations(text).some(item => !findBalancedEquations(question).some(source => source.key === item.key));
};

module.exports = {
  revealsCorrection,
  guardAgainstAnswerLeak,
  studentText,
  wantsDirectAnswer,
  findBalancedEquations,
  detectAnswerLeak,
  maskAnswerLeak,
  buildLeakRepairPrompt,
};
