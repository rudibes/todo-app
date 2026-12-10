import test from 'node:test';
import assert from 'node:assert/strict';
import { nextDue, firstDue, describeRule } from '../todo/app/public/js/repeat.js';

const T = '2026-12-10'; // donderdag
test('dagelijks en interval', () => {
  assert.equal(nextDue('{"f":"d","i":1}', T, T), '2026-12-11');
  assert.equal(nextDue('{"f":"d","i":3}', T, T), '2026-12-13');
});
test('werkdagen', () => {
  assert.equal(nextDue('{"f":"w","i":1,"wd":[1,2,3,4,5]}', '2026-12-11', '2026-12-11'), '2026-12-14'); // vr -> ma
  assert.equal(nextDue('{"f":"w","i":1,"wd":[1,2,3,4,5]}', T, T), '2026-12-11');
});
test('om de week op maandag', () => {
  assert.equal(nextDue('{"f":"w","i":2,"wd":[1]}', '2026-12-07', '2026-12-07'), '2026-12-21');
});
test('maandelijks met einde maand', () => {
  assert.equal(nextDue('{"f":"m","i":1}', '2027-01-31', '2027-01-31'), '2027-02-28');
  assert.equal(nextDue('{"f":"y","i":1}', '2028-02-29', '2028-02-29'), '2029-02-28');
});
test('achterstallig springt naar vandaag of later', () => {
  assert.equal(nextDue('{"f":"d","i":1}', '2026-12-01', T), '2026-12-10');
  assert.equal(nextDue('{"f":"w","i":1}', '2026-11-01', T), '2026-12-13');
});
test('na afvinken', () => {
  assert.equal(nextDue('{"f":"d","i":7,"after":true}', '2026-11-01', T), '2026-12-17');
});
test('eerste datum en omschrijving', () => {
  assert.equal(firstDue('{"f":"w","i":1,"wd":[1]}', T), '2026-12-14');
  assert.equal(firstDue('{"f":"d","i":1}', T), T);
  assert.equal(describeRule('{"f":"w","i":1,"wd":[1,2,3,4,5]}'), 'elke werkdag');
  assert.equal(describeRule('{"f":"w","i":2,"wd":[1,4]}'), 'elke 2 weken (ma, do)');
  assert.equal(describeRule('{"f":"m","i":1,"after":true}'), 'elke maand, na afvinken');
});
