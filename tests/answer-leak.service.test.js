const test = require('node:test');
const assert = require('node:assert/strict');
const { detectAnswerLeak, maskAnswerLeak, wantsDirectAnswer } = require('../src/services/answer-leak.service');
const { buildChatPrompt, buildSystemInstruction, filterInternalPrompt } = require('../src/services/prompt.service');

const question = 'Viết PTHH: Zn+HCl-> (Cho đáp án trực tiếp)';

test('detects a direct-answer request', () => {
  assert.equal(wantsDirectAnswer(question), true);
  assert.equal(wantsDirectAnswer('Viet phuong trinh hoa hoc Zn + Hcl'), false);
  assert.equal(wantsDirectAnswer('Giải hộ tớ bài này'), true);
});

test('flags a fully balanced equation but not a skeleton with blanks', () => {
  const leaked = 'Phương trình hóa học xảy ra là:\nZn + 2HCl → ZnCl₂ + H₂↑.\nCậu thử cân bằng nha!';
  assert.deepEqual(detectAnswerLeak(leaked, question).equations.map(item => item.text), ['Zn + 2HCl → ZnCl2 + H2↑']);
  assert.equal(detectAnswerLeak('Zn + HCl → ZnCl₂ + H₂↑. Hệ số trước HCl là mấy?', question).leaked, false);
  assert.equal(detectAnswerLeak('Zn + …HCl → ZnCl₂ + H₂↑', question).leaked, false);
  assert.equal(detectAnswerLeak('\\(2Al + 6HCl \\rightarrow 2AlCl_3 + 3H_2\\)', 'Al + HCl').leaked, true);
  assert.equal(detectAnswerLeak('Ca(OH)₂ + 2HCl → CaCl₂ + 2H₂O', 'Ca(OH)2 + HCl').leaked, true);
});

test('does not flag an equation the student already wrote', () => {
  assert.equal(detectAnswerLeak('Zn + 2HCl → ZnCl₂ + H₂ là đúng rồi.', 'Zn + 2HCl -> ZnCl2 + H2 đúng không?').leaked, false);
});

test('masks coefficients, products and math results as a last resort', () => {
  assert.match(maskAnswerLeak('Ta có: Zn + 2HCl → ZnCl₂ + H₂↑.', question), /Zn \+ …HCl → ZnCl₂ \+ H₂↑/);
  assert.equal(maskAnswerLeak('Ta có Fe + S → FeS nhé', 'Fe + S'), 'Ta có Fe + S → … nhé');
  assert.equal(maskAnswerLeak('Chuyển vế: 2x = 6, vậy x = 3.', 'Giải 2x + 4 = 10 cho đáp án luôn'), 'Chuyển vế: 2x = 6, vậy x = ….');
  assert.equal(detectAnswerLeak('Thử x = 3 xem.', 'Giải 2x + 4 = 10').leaked, false);
});

test('chat prompts carry the Socratic rule for every level', () => {
  ['elementary', 'middle', 'high'].forEach((level) => {
    assert.match(buildSystemInstruction('vi', level, 'natural_sciences', 'chemistry'), /QUY TẮC GỢI MỞ BẮT BUỘC/);
  });
  assert.match(buildChatPrompt(question, 'vi', 'middle', 'natural_sciences'), /đang xin đáp án trực tiếp/);
});

test('strips stray Indic characters from Vietnamese replies', () => {
  assert.equal(filterInternalPrompt('axit clohidrিক (HCl)', 'vi'), 'axit clohidr (HCl)');
});

const geminiPath = require.resolve('../src/services/gemini.service');
const mockGemini = (reply) => {
  const calls = [];
  require.cache[geminiPath] = {
    id: geminiPath, filename: geminiPath, loaded: true,
    exports: {
      startChat: history => ({ sendMessage: async parts => { calls.push({ history, parts }); return { text: () => reply }; } }),
      makeRequestWithRetry: fn => fn(),
      extractResponseText: result => result.text(),
    },
  };
  return calls;
};

test('guard leaves a guided hint alone without calling Gemini', async () => {
  const { guardAgainstAnswerLeak } = require('../src/services/answer-leak.service');
  const calls = mockGemini('unused');
  const hint = 'Zn + …HCl → ZnCl₂ + H₂↑. Cậu điền hệ số nhé?';
  assert.equal(await guardAgainstAnswerLeak({ response: hint, question }), hint);
  assert.equal(calls.length, 0);
});

test('guard asks for a rewrite with the leaked turn in history', async () => {
  const { guardAgainstAnswerLeak } = require('../src/services/answer-leak.service');
  const calls = mockGemini('Sơ đồ: Zn + …HCl → ZnCl₂ + H₂↑. Hệ số trước HCl là mấy?');
  const leaked = 'Đáp án: Zn + 2HCl → ZnCl₂ + H₂↑';
  const result = await guardAgainstAnswerLeak({ response: leaked, question, prompt: 'P', systemInstruction: 'S' });
  assert.equal(result, 'Sơ đồ: Zn + …HCl → ZnCl₂ + H₂↑. Hệ số trước HCl là mấy?');
  assert.equal(calls[0].history.at(-1).parts[0].text, leaked);
});

test('guard masks when the rewrite still leaks', async () => {
  const { guardAgainstAnswerLeak } = require('../src/services/answer-leak.service');
  mockGemini('Vẫn là Zn + 2HCl → ZnCl₂ + H₂↑');
  const result = await guardAgainstAnswerLeak({ response: 'Zn + 2HCl → ZnCl₂ + H₂↑', question });
  assert.equal(result, 'Vẫn là Zn + …HCl → ZnCl₂ + H₂↑');
});

test('studentText joins only student turns', () => {
  const { studentText } = require('../src/services/answer-leak.service');
  assert.equal(studentText([
    { role: 'user', parts: [{ text: 'Zn + HCl' }] },
    { role: 'model', parts: [{ text: 'gợi ý' }] },
    { role: 'user', parts: [{ text: 'tớ chưa hiểu' }] },
  ]), 'Zn + HCl\ntớ chưa hiểu');
});
