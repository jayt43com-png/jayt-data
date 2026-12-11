import test from 'node:test';
import assert from 'node:assert/strict';
import {compileGroups, demandGroupOf, pickDemandExtra, loadDemandConfig} from '../lib/demand-groups.mjs';

const compiled = compileGroups(loadDemandConfig().groups);

test('demandGroupOf: so khong dau, dung ranh gioi tu', () => {
  assert.equal(demandGroupOf('Tai nghe Bluetooth chống ồn ANC', compiled), 'tai-nghe');
  assert.equal(demandGroupOf('Chuột không dây Logitech M331', compiled), 'chuot-ban-phim');
  assert.equal(demandGroupOf('Sạc dự phòng 20000mAh', compiled), 'sac-du-phong');
  assert.equal(demandGroupOf('Bình giữ nhiệt Lock&Lock 500ml', compiled), 'hop-com-binh-giu-nhiet');
  assert.equal(demandGroupOf('Sách Đắc Nhân Tâm', compiled), null);
  assert.equal(demandGroupOf('Áo thun nam', compiled), null);
});

test('pickDemandExtra: chi them mon bi tran loai, chia deu nhom, khong qua extra', () => {
  const mk = (t, i) => ({title: t, i});
  const kept = [mk('Sách A', 0)];
  const qualified = [kept[0], mk('Tai nghe 1', 1), mk('Tai nghe 2', 2), mk('Tai nghe 3', 3), mk('Chuột 1', 4), mk('Áo', 5)];
  const out = pickDemandExtra(qualified, kept, {extra: 3, compiled});
  assert.deepEqual(out.map(x => x.i), [1, 4, 2]);
  assert.deepEqual(pickDemandExtra(qualified, kept, {extra: 0, compiled}), []);
});
