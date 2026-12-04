const test = require('node:test');
const assert = require('node:assert/strict');

// Mock Gemini before the evaluator loads it.
const geminiPath = require.resolve('../src/services/gemini.service');
let nextReply = '';
let replyQueue = [];
require.cache[geminiPath] = {
  id: geminiPath, filename: geminiPath, loaded: true,
  exports: {
    startChat: () => ({ sendMessage: async () => { const reply = replyQueue.length ? replyQueue.shift() : nextReply; return { text: () => reply }; } }),
    makeRequestWithRetry: fn => fn(),
    extractResponseText: result => result.text(),
  },
};

const { revealsCorrection } = require('../src/services/answer-leak.service');
const { evaluateAnswer, rewriteRevealingFeedback } = require('../src/services/answer-evaluator.service');

const question = 'Viết PTHH: Fe + HCl ->';
const answer = 'Fe + 3HCl -> FeCl2 + H2';
const leakedFeedback = 'Phương trình của em viết sai hệ số. Hệ số đúng trước HCl phải là 2 để cân bằng Clo và Hidro.';

test('revealsCorrection flags stated corrections but not guiding feedback', () => {
  assert.equal(revealsCorrection(leakedFeedback, question), true);
  assert.equal(revealsCorrection('Cần đặt 2 trước HCl nhé.', question), true);
  assert.equal(revealsCorrection('Phương trình đúng là Fe + 2HCl → FeCl₂ + H₂.', question), true);
  assert.equal(revealsCorrection('Cậu kiểm tra lại số oxy sau khi thêm hệ số 2 vào trước Al2O3 nhé?', 'Al + O2 -> Al2O3\n2Al + 3O2 -> Al2O3'), true);
  assert.equal(revealsCorrection('Tại sao cậu lại dùng hệ số 3 cho HCl?', question + '\n' + answer), false);
  assert.equal(revealsCorrection('Vế phải có 2 nguyên tử Cl nhưng vế trái của cậu có 3. Cậu nên đặt hệ số mấy trước HCl?', question), false);
});

test('rewrite keeps a guiding version and falls back when it still leaks', async () => {
  nextReply = 'Vế trái của cậu có 3 nguyên tử Cl, vế phải chỉ có 2. Cậu thử đếm lại xem nhé?';
  assert.equal(await rewriteRevealingFeedback({ feedback: leakedFeedback, targetQuestion: question, answer, language: 'vi' }), nextReply);
  nextReply = 'Hệ số đúng là 2.';
  assert.match(await rewriteRevealingFeedback({ feedback: leakedFeedback, targetQuestion: question, answer, language: 'vi' }), /^Bài làm của cậu chưa đúng/);
});

test('evaluateAnswer never returns feedback that states the correction for a wrong answer', async () => {
  const conversation = {
    problemContext: { sourceText: question, questions: [{ id: 'main', prompt: question }], activeQuestionId: 'main' },
    history: [],
    markModified() {},
  };
  replyQueue = [
    JSON.stringify({ status: 'incorrect', feedback: leakedFeedback, evidence: '', isMeaningfulAttempt: true }),
    'Vế trái của cậu có 3 nguyên tử Cl, vế phải có 2. Cậu thử sửa hệ số trước HCl xem?',
  ];
  const result = await evaluateAnswer({ conversation, answer, language: 'vi' });
  assert.equal(result.status, 'incorrect');
  assert.equal(result.feedback, 'Vế trái của cậu có 3 nguyên tử Cl, vế phải có 2. Cậu thử sửa hệ số trước HCl xem?');
});
