import test from 'node:test'; import assert from 'node:assert/strict'; import { Lacrosse, FIELD } from '../src/lacrosse.js';
test('an hour of lacrosse stays on the field and looks like a game', () => {
  let s = 7; const g = new Lacrosse(() => (s = (s * 16807) % 2147483647) / 2147483647), n = {}; let loose = 0, worst = 0;
  for (let i = 0; i < 3600 * 30; i++) {
    g.step(1 / 30, i % 900 < 300 ? [{ a: 5, b: 2, r: 2 }] : []); for (const e of g.events.splice(0)) n[e] = (n[e] || 0) + 1;
    for (const p of [...g.p, ...g.refs]) assert.ok(Math.abs(p.a) <= FIELD.L && Math.abs(p.b) <= FIELD.W && Number.isFinite(p.face), 'player out of bounds');
    assert.ok(Number.isFinite(g.ball.a + g.ball.b + g.ball.h)); loose = g.phase === 'play' && !g.ball.by ? loose + 1 / 30 : 0; worst = Math.max(worst, loose);
  }
  console.log(n, 'longest loose ball', worst.toFixed(1), 's');
  assert.ok(n.goal > 8 && n.goal < 90, 'goals'); assert.ok(n.save > 3); assert.ok(worst < 15, 'the ball must not get stuck');
});
