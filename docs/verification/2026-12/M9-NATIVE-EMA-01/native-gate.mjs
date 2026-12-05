import assert from 'node:assert/strict';

/** Compare observations, not precomputed counts. The native table prints two decimals. */
export function assertNativeParity(rows) {
  assert(rows.length > 0, 'empty native comparison');
  for (const [j,line] of ['DIFF','DEA','MACD'].entries()) {
    const first = key => rows.findIndex(r => r[key][j] !== null) + 1;
    assert.equal(first('native'), 1, `${line}: 原表首个有效柱`);
    assert.equal(first('candidate'), first('native'), `${line}: 候选首个有效柱`);
    for (const row of rows) {
      const a=row.native[j], b=row.candidate[j], label=`${row.date} ${line}`;
      assert.equal(a === null, b === null, `${label}: 空值掩码不同`);
      if (a !== null) assert(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 0.005,
        `${label}: 原表 ${a}, 候选 ${b}, 两位打印容差 0.005`);
    }
  }
  assert.deepEqual(rows.filter(r=>r.rendered.length>0).map(r=>r.date),
    rows.filter(r=>r.nativeFlags.some(Boolean)).map(r=>r.date),'条件柱触发日期不一致');
}
