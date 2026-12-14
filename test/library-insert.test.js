import test from 'node:test';
import assert from 'node:assert/strict';
import { insertDeclarationIntoVarSection, insertCodeOnNextLine } from '../public/js/editor/library-insert.js';

test('adds FB declaration into existing plain VAR block', () => {
  const source = 'VAR\n    Run : BOOL;\nEND_VAR\nVAR_INPUT\n    Enable : BOOL;\nEND_VAR';
  const result = insertDeclarationIntoVarSection(source, 'Timer1 : TON;');
  assert.match(result, /VAR\n    Run : BOOL;\n    Timer1 : TON;\nEND_VAR/);
  assert.match(result, /VAR_INPUT\n    Enable : BOOL;\nEND_VAR/);
  assert.equal((result.match(/\bVAR\n/g) || []).length, 1);
});

test('creates plain VAR when only VAR_INPUT exists', () => {
  const source = 'VAR_INPUT\n    Enable : BOOL;\nEND_VAR';
  const result = insertDeclarationIntoVarSection(source, 'Timer1 : TON;');
  assert.match(result, /VAR_INPUT[\s\S]*END_VAR\n\nVAR\n    Timer1 : TON;\nEND_VAR/);
});

test('inserts ST snippet after current line, not in the middle of a token', () => {
  const source = 'MotorStaRT();\nNextStep();';
  const result = insertCodeOnNextLine(source, 'Timer1(IN := TRUE);', 5);
  assert.equal(result.value, 'MotorStaRT();\nTimer1(IN := TRUE);\nNextStep();');
});

test('inserts at end on a new line when cursor is on last line', () => {
  const result = insertCodeOnNextLine('MotorStart();', 'Timer1();', 4);
  assert.equal(result.value, 'MotorStart();\nTimer1();');
});
