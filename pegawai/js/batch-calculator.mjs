function nonNegative(value) {
  return Math.max(0, Number(value || 0));
}

export function sortPriorStageResultsByCompletion(results, completionTimes = {}) {
  return results
    .map((result, index) => ({ result, index, completedAt: completionTimes[result.stage] || '' }))
    .sort((a, b) => {
      if (a.completedAt && b.completedAt && a.completedAt !== b.completedAt)
        return a.completedAt.localeCompare(b.completedAt);
      if (a.completedAt !== b.completedAt) return a.completedAt ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ result }) => result);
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
    return results.length ? Math.min(...results) : null;
  };
  const primaryOutput = groupOutput(primaryStages);
  const secondaryOutput = groupOutput(secondaryStages);
  const priorPrimaryStages = primaryStages.filter((stage) => stage !== target);
  const priorSecondaryStages = secondaryStages.filter((stage) => stage !== target);

  if (primaryStages.includes(target)) {
    return groupOutput(priorPrimaryStages) ?? nonNegative(batch.cutting_total);
  }
  if (secondaryStages.includes(target)) {
    if (primaryOutput === null) return 0;
    const priorSecondaryOutput = groupOutput(priorSecondaryStages);
    return priorSecondaryOutput === null
      ? primaryOutput
      : Math.min(primaryOutput, priorSecondaryOutput);
  }
  return primaryOutput === null || secondaryOutput === null
    ? 0
    : Math.min(primaryOutput, secondaryOutput);
}

export function calculatePriorStageResults({
  targetStage = '',
  primaryStages = [],
  secondaryStages = [],
  stageResults = {},
}) {
  const target = String(targetStage || '').toLowerCase();
  const stages = [
    ...primaryStages,
    ...secondaryStages.filter((stage) => !primaryStages.includes(stage)),
  ].filter((stage) => !target || stage !== target);
  const targetIsPrimary = primaryStages.includes(target);
  const priorStages = targetIsPrimary
    ? stages.filter((stage) => primaryStages.includes(stage))
    : stages;

  return priorStages
    .map((stage) => {
      const result = stageResults[stage] || {};
      const good = nonNegative(result.good);
      const reject = nonNegative(result.reject);
      const qty = good + reject;
      return qty > 0 ? { stage, qty, reject, good } : null;
    })
    .filter(Boolean);
}
