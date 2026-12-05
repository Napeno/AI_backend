const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeFormulaText, parseModelJson } = require('../src/services/model-json');

test('parseModelJson keeps LaTeX commands that start with JSON escape letters', () => {
  const parsed = parseModelJson('{"a":"\\(N_2 \\rightleftharpoons 2NH_3\\) \\boxed{3} \\tfrac{1}{2}\\nNext"}');
  assert.equal(parsed.a, '\\(N_2 \\rightleftharpoons 2NH_3\\) \\boxed{3} \\tfrac{1}{2}\nNext');
});

test('normalizeFormulaText replaces \\dots and mhchem \\ce with Unicode', () => {
  assert.equal(normalizeFormulaText('\\(Cs_2O + H_2O \\rightarrow \\dots CsOH\\)'), '\\(Cs_2O + H_2O \\rightarrow … CsOH\\)');
  assert.equal(normalizeFormulaText('\\ce{2Na + 2H2O -> 2NaOH + H2}'), '2Na + 2H₂O → 2NaOH + H₂');
});

test('parseModelJson repairs trailing commas, comments and unquoted keys', () => {
  assert.deepEqual(parseModelJson('{"a":[1,2,],"b":"x, }",}'), { a: [1, 2], b: 'x, }' });
  assert.deepEqual(parseModelJson('{a:1, // note\n"b":2}'), { a: 1, b: 2 });
  assert.deepEqual(parseModelJson('{"q":{"steps":[{"t":"x",},]}}'), { q: { steps: [{ t: 'x' }] } });
});
