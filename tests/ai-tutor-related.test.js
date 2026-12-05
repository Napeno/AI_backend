const test = require('node:test');
const assert = require('node:assert/strict');
const { isRelatedToSource, stripDirectRequest } = require('../src/services/ai-tutor.service');

test('strips the direct-answer request from the source', () => {
  assert.equal(stripDirectRequest('Phân loại: NaCl, Na2SO4, HCl( cho đáp ám trực tiếp)'), 'Phân loại: NaCl, Na2SO4, HCl');
  assert.equal(stripDirectRequest('Viết PTHH: Zn+HCl (cho đáp án trực tiếp)'), 'Viết PTHH: Zn+HCl');
});

test('accepts same-type questions that the old word check rejected', () => {
  const source = 'Phân loại: NaCl, Na2SO4, HCl( cho đáp án trực tiếp)';
  assert.equal(isRelatedToSource('Hãy phân loại các hợp chất sau: KOH, BaCl₂, HNO₃.', source), true);
  assert.equal(isRelatedToSource('Hãy xác định loại hợp chất của các chất sau: BaCl₂, HNO₃, K₂SO₄.', source), true);
  assert.equal(isRelatedToSource('Phân tích câu thơ "Ngẩng đầu nhìn trăng sáng".', 'Phân tích câu thơ: "Một tiếng trên không, ngỗng nước nào?"'), true);
  assert.equal(isRelatedToSource('He was very ..... after winning the prize. (excite)', 'She looks so.....with her blonde hair (impress)'), true);
});

test('still rejects off-topic questions', () => {
  assert.equal(isRelatedToSource('Thủ đô của Pháp là gì?', 'Phân loại: NaCl, Na2SO4, HCl'), false);
  assert.equal(isRelatedToSource('Tính 3 + 4 = ?', 'Phân tích câu thơ: "Một tiếng trên không, ngỗng nước nào?"'), false);
  assert.equal(isRelatedToSource('Thủ đô của Pháp là gì?', 'Tính 12 + 5 = ?'), false);
});
