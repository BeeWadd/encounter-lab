import { simulateBattle } from "./battle";
import { createSeededRandom } from "./random";
import type { EncounterInput, Side } from "./types";

// Simulate the encounter repeatedly from its starting configuration. 
// Aggregate battle outcomes into a summary for the API to save and return.
export function simulateBatch(
    encounter: EncounterInput,
    trialCount: number,
    roundLimit: number,
    seed: string
) {
    if (!Number.isSafeInteger(trialCount) || trialCount < 1) {
        throw new Error("The trial count must be a positive integer.");
    }

    // Start one random sequence for the whole batch. Each trial picks up 
    // where the previous one left off, so recreating the seed every trial
    // would repeat the same battle.
    const random = createSeededRandom(seed);
    const wins: Record<Side, number> = { a: 0, b: 0 };
    let unresolvedTrials = 0;
    let completedRoundTotal = 0;
    
    const knockoutTrials: Record<Side, number> = { a: 0, b: 0 };
    const remainingHPTotals: Record<Side, number> = { a: 0, b: 0 };

    for (let trial = 0; trial < trialCount; trial++) {
        const result = simulateBattle(encounter, roundLimit, random);

        if (result.winner === null) {
            unresolvedTrials++;
            continue;
        }

        // Only completed battles contribute to these two metrics.
        for (const side of ["a", "b"] as const) {
            remainingHPTotals[side] += result.remainingHP[side];

            // Count the trial once even if multiple teammates were knocked out.
            if (result.knockouts[side] > 0) {
                knockoutTrials[side]++;
            }
        }

        wins[result.winner]++;
        completedRoundTotal += result.rounds;
    }

    const completedTrials = trialCount - unresolvedTrials;

    // Win percentages us all trials, including unresolved battles. 
    // Duration, knockout chance and remaining HP use completed battles only. 
    // Return null for completed-only metrics when no battle completed.
    return {
        wins,
        unresolvedTrials,
        // Use all trials as the denominator so unresolved trials stay visible.
        winPercent: {
            a: (wins.a / trialCount) * 100,
            b: (wins.b / trialCount) * 100,
        },
        // With no completed battles, there is no duration to average.
        averageCompletedRounds: completedTrials === 0 ? null : completedRoundTotal / completedTrials,
        metricScope: "completed_trials" as const,
        knockoutPercent: completedTrials === 0 ? null : {
            a: (knockoutTrials.a / completedTrials) * 100,
            b: (knockoutTrials.b / completedTrials) * 100,
        },
        averageRemainingHP: completedTrials === 0 ? null : {
            a: remainingHPTotals.a / completedTrials,
            b: remainingHPTotals.b / completedTrials,
        }
    };
}