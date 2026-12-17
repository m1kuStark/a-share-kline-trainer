/**
 * 通达信实机取样对齐口径（2026-12-07 取样记录 + TCalc.dll 官方说明）。
 *
 * 这些函数只在 tdx-a-share-v1 方言下由解释器派发；legacy 导出函数（indicators.ts / math.ts）
 * 一字不改，既有单元测试与旧方言口径保持原样。
 *
 * 取样依据（逐条见 docs/verification/2026-12/V14-FORMULA-ALIGN-01/README.md）：
 *  - 引擎内部数值与累加器是单精度（五个独立数据点：SUM(CLOSE/HIGH/LOW/VOL/AMOUNT,0)、OBV 两点、
 *    SAR 的 S=4 两点、CON2STR(1234567.891,2)）。
 *  - SUM(X,0) 是自首根起的累计和（不是 0），空值跳过。
 *  - OBV = SUM(IF(C>REF(C,1),VOL,IF(C<REF(C,1),-VOL,0)),0)，成交量单位是「手」，首根无 REF 不参与累加。
 *  - WR = 100*(HHV(HIGH,N)-CLOSE)/(HHV(HIGH,N)-LLV(LOW,N))（正值口径）。
 *  - SAR(N,S,M)：首个有效值在 BARSCOUNT=N-1 处且等于 LLV(LOW,N)；段内步长 a = 2*S/100。
 *  - ZTPRICE/DTPRICE：正基准价四舍五入到 0.01（单精度下取整）；基准价 0 返回 0。
 */

const f32 = Math.fround;

/** 单精度下把价格四舍五入到 0.01（半数远离零）。 */
export function roundToCent(value: number): number {
  return Math.round(f32(f32(value) * 100)) / 100;
}

/**
 * TDX SUM：period=0 为自首根起的累计和；累加器与输入按单精度。
 * 累计和遇到空值（NaN）跳过，与取样「OBV 从窗口第 2 根开始累加」一致；
 * 定长窗口内出现空值时结果为空值（不补值）。
 */
export function tdxSUM(data: readonly number[], period: number): number[] {
  const length = data.length;
  if (period === 0) {
    const out = new Array<number>(length);
    let acc = 0;
    for (let i = 0; i < length; i++) {
      const value = data[i];
      if (!Number.isNaN(value)) acc = f32(acc + f32(value));
      out[i] = acc;
    }
    return out;
  }
  const out = new Array<number>(length).fill(NaN);
  for (let i = period - 1; i < length; i++) {
    let sum = 0;
    for (let j = i; j > i - period; j--) sum = f32(sum + f32(data[j]));
    out[i] = sum;
  }
  return out;
}

/** 区间最低价（避免对大数组使用展开运算符）。 */
function lowest(values: readonly number[], from: number, to: number): number {
  let min = Infinity;
  for (let i = from; i <= to; i++) {
    const value = values[i];
    if (value < min) min = value;
  }
  return min;
}

/**
 * TDX SAR(N,S,M)：N 为计算周期，S 为步长（百分比），M 为极值（百分比）。
 *
 * 已取样并实现：首个有效值在 BARSCOUNT=N-1 处且等于 LLV(LOW,N)；段内步长 a = 2*S/100；
 * 段内递推 SAR <- SAR + a*(EP - SAR)，全程单精度。
 * 未取样（保持引擎既有规则，登记为与通达信的已知差异）：
 * 反转触发条件、过渡段 a/EP 取值、AF 累加规则、M 上限生效方式、以及通达信 EP 带前视
 * （取整段极值）而本实现取截至当前根的极值。
 */
export function tdxSAR(
  high: readonly number[],
  low: readonly number[],
  period: number,
  stepPercent: number,
  extremePercent: number,
): number[] {
  const length = Math.min(high.length, low.length);
  const out = new Array<number>(length).fill(NaN);
  if (length === 0 || period > length) return out;

  const step = f32((2 * stepPercent) / 100);
  const max = f32(extremePercent / 100);
  const seed = period - 1;

  let sar = f32(lowest(low, 0, seed));
  let ep = f32(high[seed]);
  let af = step;
  let uptrend = true;
  out[seed] = sar;

  for (let i = seed + 1; i < length; i++) {
    sar = f32(sar + f32(af * f32(ep - sar)));
    if (uptrend) {
      if (low[i] < sar) {
        uptrend = false;
        sar = ep;
        ep = f32(low[i]);
        af = step;
      } else {
        if (high[i] > ep) {
          ep = f32(high[i]);
          af = f32(Math.min(f32(af + step), max));
        }
        sar = Math.min(sar, low[i - 1]);
        if (i > 1) sar = Math.min(sar, low[i - 2]);
      }
    } else {
      if (high[i] > sar) {
        uptrend = true;
        sar = ep;
        ep = f32(high[i]);
        af = step;
      } else {
        if (low[i] < ep) {
          ep = f32(low[i]);
          af = f32(Math.min(f32(af + step), max));
        }
        sar = Math.max(sar, high[i - 1]);
        if (i > 1) sar = Math.max(sar, high[i - 2]);
      }
    }
    out[i] = sar;
  }

  return out;
}

/** TDX WR：100*(HHV(HIGH,N)-CLOSE)/(HHV(HIGH,N)-LLV(LOW,N))；区间为 0 时给空值（取样未覆盖）。 */
export function tdxWR(
  high: readonly number[],
  low: readonly number[],
  close: readonly number[],
  period: number,
): number[] {
  const length = Math.min(high.length, low.length, close.length);
  const out = new Array<number>(length).fill(NaN);
  for (let i = period - 1; i < length; i++) {
    let highest = -Infinity;
    let lowestLow = Infinity;
    for (let j = i; j > i - period; j--) {
      if (high[j] > highest) highest = high[j];
      if (low[j] < lowestLow) lowestLow = low[j];
    }
    const range = highest - lowestLow;
    out[i] = range === 0 ? NaN : (100 * (highest - close[i])) / range;
  }
  return out;
}

/**
 * TDX OBV：SUM(IF(C>REF(C,1),VOL,IF(C<REF(C,1),-VOL,0)),0)，单精度累加。
 * 首根没有 REF(CLOSE,1)，不参与累加（取样：从窗口第 2 根开始累加）。
 * 成交量单位由调用方保证（tdx 方言下 VOL 已是「手」）。
 */
export function tdxOBV(close: readonly number[], volume: readonly number[]): number[] {
  const length = Math.min(close.length, volume.length);
  const out = new Array<number>(length);
  if (length === 0) return out;
  let acc = 0;
  out[0] = 0;
  for (let i = 1; i < length; i++) {
    const lot = volume[i];
    if (!Number.isNaN(lot) && !Number.isNaN(close[i]) && !Number.isNaN(close[i - 1])) {
      if (close[i] > close[i - 1]) acc = f32(acc + f32(lot));
      else if (close[i] < close[i - 1]) acc = f32(acc - f32(lot));
    }
    out[i] = acc;
  }
  return out;
}

/**
 * TDX ZTPRICE / DTPRICE：正基准价四舍五入到 0.01；基准价 0 返回 0。
 * 负基准价不实现：取样只拿到通达信在负价下的 +0.02/+0.01 偏移（机制未确定），
 * A 股训练不会出现负价，照抄会把未确定的实现细节当成口径；这里给空值。
 * direction=1 为涨停（1+比例），-1 为跌停（1-比例）。
 */
export function tdxPriceLimit(base: readonly number[], ratio: number, direction: 1 | -1): number[] {
  return base.map((value) => {
    if (Number.isNaN(value)) return NaN;
    if (value === 0) return 0;
    if (value < 0) return NaN;
    return roundToCent(value * (1 + direction * ratio));
  });
}
