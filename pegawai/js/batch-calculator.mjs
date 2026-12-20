function nonNegative(value) {
  return Math.max(0, Number(value || 0));
}

export function calculateGroupUsage({
  batchId,
  stage = '',
  primaryStages = [],
  secondaryStages = [],
  stageUsage = () => 0,
}) {
  const target = String(stage || '').toLowerCase();
  const groupStages = primaryStages.includes(target) ? primaryStages : secondaryStages;
  return groupStages.reduce(
    (total, currentStage) => total + nonNegative(stageUsage(batchId, currentStage)),
    0,
  );
}

export function calculateForwardQuantity({
  batch,
  targetStage = '',
  primaryStages = [],
  secondaryStages = [],
  linkedGood = () => 0,
  linkedTotal = linkedGood,
}) {
  if (!batch) return 0;

  const id = String(batch.id);
  const target = String(targetStage || '').toLowerCase();
  const groupOutput = (stages) => {
    const results = stages
      .map((stage) => {
        const good =
          stage === 'jahit' ? nonNegative(batch.jahit_baik) : nonNegative(linkedGood(id, stage));
        const total =
          stage === 'jahit'
            ? good + nonNegative(batch.jahit_retur)
            : nonNegative(linkedTotal(id, stage));
        return total > 0 ? good : null;
      })
      .filter((quantity) => quantity !== null);
    return results.length ? Math.min(...results) : 0;
  };

  if (primaryStages.includes(target)) return nonNegative(batch.cutting_total);
  if (secondaryStages.includes(target)) return groupOutput(primaryStages);
  return groupOutput(secondaryStages);
}

export function calculatePriorStageResults({
  targetStage = '',
  primaryStages = [],
  secondaryStages = [],
  stageResults = {},
}) {
  const target = String(targetStage || '').toLowerCase();
  const targetIsPrimary = primaryStages.includes(target);
  const targetIsSecondary = secondaryStages.includes(target);
  const stages = targetIsPrimary
    ? []
    : targetIsSecondary
      ? primaryStages
      : [...primaryStages, ...secondaryStages.filter((stage) => !primaryStages.includes(stage))];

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
