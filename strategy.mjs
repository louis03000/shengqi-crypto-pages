const PERIOD_MS = minutes => minutes * 60000;
  function stopPrice(pivot, side, tick) {
    const unit = Number.isFinite(tick) && tick > 0 ? tick : 0.01;
    const pivotTick = snapPlanPrice(pivot, unit, side === 'LONG' ? 'down' : 'up');
    return snapPlanPrice(pivotTick + (side === 'LONG' ? -unit : unit), unit);
  }
  function snapPlanPrice(price, unit, direction = 'nearest') {
    const value = Number(price), tick = Number(unit);
    if (!Number.isFinite(value) || !Number.isFinite(tick) || tick <= 0) return Number(value.toPrecision(15));
    const ratio = value / tick;
    if (!Number.isFinite(ratio) || Math.abs(ratio) > Number.MAX_SAFE_INTEGER) return Number(value.toPrecision(15));
    const ticks = direction === 'up' ? Math.ceil(ratio - 1e-10) : direction === 'down' ? Math.floor(ratio + 1e-10) : Math.round(ratio);
    return Number((ticks * tick).toPrecision(15));
  }
  function planPriceTouched(price, level, unit, direction) {
    const value = Number(price), target = Number(level), tick = Number(unit);
    if (![value,target].every(Number.isFinite)) return false;
    const tolerance = Number.isFinite(tick) && tick > 0 ? tick * 1e-9 : Number.EPSILON * Math.max(1,Math.abs(value),Math.abs(target)) * 8;
    return direction === 'up' ? value + tolerance >= target : value - tolerance <= target;
  }
  export function analyze(bars, minutes, direction = "BOTH", priceUnit = 0.1) {
    const closed = bars.filter(bar => bar.closed !== false);
    const pivots = [];
    for (let index = 1; index + 1 < closed.length; index += 1) {
      const left = closed[index - 1], center = closed[index], right = closed[index + 1];
      if (center.low < left.low && center.low < right.low) pivots.push({ price:center.low, time:center.time, confirmedAt:right.time + PERIOD_MS(minutes), kind:'LOW' });
      if (center.high > left.high && center.high > right.high) pivots.push({ price:center.high, time:center.time, confirmedAt:right.time + PERIOD_MS(minutes), kind:'HIGH' });
    }
    pivots.sort((a, b) => a.confirmedAt - b.confirmedAt || a.time - b.time);
    const lows = [], highs = [], plans = [];
    let cursor = 0;
    for (let index = 1; index < closed.length; index += 1) {
      const current = closed[index], previous = closed[index - 1];
      while (cursor < pivots.length && pivots[cursor].confirmedAt <= current.time) {
        const point = pivots[cursor++];
        (point.kind === 'LOW' ? lows : highs).push(point);
      }
      for (const side of ['LONG', 'SHORT']) {
        const pair = (side === 'LONG' ? lows : highs).slice(-2);
        if (pair.length !== 2) continue;
        const engulf = side === 'LONG'
          ? previous.close < previous.open && current.close > current.open && current.close > previous.open
          : previous.close > previous.open && current.close < current.open && current.close < previous.open;
        const structure = side === 'LONG' ? pair[1].price > pair[0].price : pair[1].price < pair[0].price;
        if (!engulf || !structure) continue;
        const entry = snapPlanPrice(current.close, priceUnit);
        const stop = stopPrice(pair[1].price, side, priceUnit);
        const risk = side === 'LONG' ? entry - stop : stop - entry;
        const targets = [2, 5, 10].map(r => ({ r, value:snapPlanPrice(entry + (side === 'LONG' ? 1 : -1) * risk * r, priceUnit, side === 'LONG' ? 'up' : 'down') }));
        if (!Number.isFinite(risk) || risk <= 0 || targets.some(target => target.value <= 0)) continue;
        plans.push({ side, entry, stop, risk, targets, pair:pair.map(point => ({ ...point })), time:current.time, confirmedAt:current.time + PERIOD_MS(minutes), index, status:'ACTIVE' });
      }
    }
    const timeline = closed.slice().sort((a, b) => a.time - b.time);
    for (const plan of plans) Object.assign(plan, advance({...plan,highestTp:0,events:[]}, timeline, minutes, priceUnit));
    const latestPlan = plans.at(-1) || null;
    const matchesDirection = direction === 'BOTH' || latestPlan?.side === direction;
    const plan = latestPlan?.status === 'ACTIVE' && matchesDirection ? latestPlan : null;
    return { lows:lows.slice(-2), highs:highs.slice(-2), plan, latestPlan, plans, bars:closed };
  }

export function advance(input, timeline, minutes, priceUnit) {
 const plan=structuredClone(input);
 if(plan.status!=="ACTIVE") return plan;
      plan.status ||= 'ACTIVE'; plan.highestTp ||= 0; plan.events ||= [];
      const isLong = plan.side === 'LONG';
      const hitTarget = price => isLong ? planPriceTouched(price, plan.targets[0].value, priceUnit, 'up') : planPriceTouched(price, plan.targets[0].value, priceUnit, 'down');
      const targetReached = (bar, level) => isLong ? planPriceTouched(bar.high, plan.targets[level - 1].value, priceUnit, 'up') : planPriceTouched(bar.low, plan.targets[level - 1].value, priceUnit, 'down');
      const stopReached = bar => isLong ? planPriceTouched(bar.low, plan.stop, priceUnit, 'down') : planPriceTouched(bar.high, plan.stop, priceUnit, 'up');
      const addTargetEvents = (bar, upto, atOpen = false) => {
        for (let level = plan.highestTp + 1; level <= upto; level += 1) {
          plan.events.push({ type:`TP${level}`, level, evidenceStart:bar.time, evidenceEnd:bar.time + PERIOD_MS(minutes), evidence:atOpen ? 'bar-open' : 'bar-range' });
          plan.highestTp = level;
        }
      };
      for (const bar of timeline) {
        // A signal becomes trackable at its confirming close. Never reuse the signal bar's earlier high/low.
        if (bar.time < plan.confirmedAt || ![bar.open,bar.high,bar.low,bar.close].every(Number.isFinite)) continue;
        const openStop = isLong ? planPriceTouched(bar.open, plan.stop, priceUnit, 'down') : planPriceTouched(bar.open, plan.stop, priceUnit, 'up');
        if (openStop) {
          plan.events.push({ type:'SL', evidenceStart:bar.time, evidenceEnd:bar.time + PERIOD_MS(minutes), evidence:'bar-open' });
          plan.status = 'STOPPED'; break;
        }
        let openTargetLevel = plan.highestTp;
        for (let level = plan.highestTp + 1; level <= 3; level += 1) if (hitTarget(bar.open) && (isLong ? planPriceTouched(bar.open, plan.targets[level - 1].value, priceUnit, 'up') : planPriceTouched(bar.open, plan.targets[level - 1].value, priceUnit, 'down'))) openTargetLevel = level;
        if (openTargetLevel > plan.highestTp) {
          addTargetEvents(bar, openTargetLevel, true);
          if (plan.highestTp === 3) { plan.status = 'TP3'; break; }
          if (stopReached(bar)) {
            const furtherTarget = plan.targets.slice(plan.highestTp).some(target => isLong ? bar.high >= target.value : bar.low <= target.value);
            plan.events.push({ type:furtherTarget?'AMBIGUOUS':'SL', evidenceStart:bar.time, evidenceEnd:bar.time + PERIOD_MS(minutes), evidence:'after-open-target-within-bar' });
            plan.status = furtherTarget?'AMBIGUOUS':'STOPPED'; break;
          }
        }
        const stopHit = stopReached(bar);
        const reached = [];
        for (let level = plan.highestTp + 1; level <= 3; level += 1) if (targetReached(bar, level)) reached.push(level);
        if (stopHit && reached.length) {
          plan.events.push({ type:'AMBIGUOUS', evidenceStart:bar.time, evidenceEnd:bar.time + PERIOD_MS(minutes), evidence:'same-candle-high-low-order-unknown' });
          plan.status = 'AMBIGUOUS'; break;
        }
        if (stopHit) {
          plan.events.push({ type:'SL', evidenceStart:bar.time, evidenceEnd:bar.time + PERIOD_MS(minutes), evidence:'bar-range' });
          plan.status = 'STOPPED'; break;
        }
        if (reached.length) {
          addTargetEvents(bar, Math.max(...reached));
          if (plan.highestTp === 3) { plan.status = 'TP3'; break; }
        }
      }

 return plan;
}
