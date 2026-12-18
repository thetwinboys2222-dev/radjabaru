function nonNegative(value) {
  return Math.max(0, Number(value || 0));
}

export function calculateJahitForwardQuantity(batch) {
  if (!batch) return 0;

  const cuttingTotal = nonNegative(batch.cutting_total);
  const jahitBaik = nonNegative(batch.jahit_baik);
  const jahitRetur = nonNegative(batch.jahit_retur);

  if (jahitBaik > 0) {
    return Math.min(jahitBaik, Math.max(0, cuttingTotal - jahitRetur));
  }

  return jahitRetur > 0 ? Math.max(0, cuttingTotal - jahitRetur) : cuttingTotal;
}

export function calculateForwardQuantity({
  batch,
  targetStage = '',
  primaryStages = [],
  secondaryStages = [],
  linkedGood = () => 0,
}) {
  if (!batch) return 0;

  const id = String(batch.id);
  const target = String(targetStage || '').toLowerCase();
  const primaryIndex = primaryStages.indexOf(target);
  const upstreamPrimaryStages =
    primaryIndex >= 0 ? primaryStages.slice(0, primaryIndex) : primaryStages;
  const primary = upstreamPrimaryStages
    .map((stage) =>
      stage === 'jahit'
        ? calculateJahitForwardQuantity(batch)
        : nonNegative(linkedGood(id, stage)),
    )
    .filter((quantity) => quantity > 0);
  const secondary = secondaryStages
    .filter((stage) => stage !== target)
    .map((stage) => nonNegative(linkedGood(id, stage)))
    .filter((quantity) => quantity > 0);
  const source =
    primaryIndex >= 0 ? primary : secondary.length ? secondary : primary;

  return source.length ? Math.min(...source) : nonNegative(batch.cutting_total);
}

export function calculatePriorStageResults({
  targetStage = '',
  primaryStages = [],
  secondaryStages = [],
  stageResults = {},
}) {
  const target = String(targetStage || '').toLowerCase();
  const orderedStages = [
    ...primaryStages,
    ...secondaryStages.filter((stage) => !primaryStages.includes(stage)),
  ];
  const targetIndex = orderedStages.indexOf(target);
  const stages = targetIndex >= 0 ? orderedStages.slice(0, targetIndex) : orderedStages;

  return stages
    .map((stage) => {
      const result = stageResults[stage] || {};
      const good = nonNegative(result.good);
      const reject = nonNegative(result.reject);
      const qty = good + reject;
      return qty > 0 ? { stage, qty, reject, good } : null;
    })
    .filter(Boolean);
}
