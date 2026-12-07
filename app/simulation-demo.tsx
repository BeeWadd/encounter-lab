"use client";

import { useEffect, useState } from "react";
import type { simulateBatch } from "@/lib/combat/batch";
import CombatantEditor, {
    type CombatantDraft, 
    type EditableCombatantField,
} from "./combatant-editor";
import type { CombatantInput, EncounterInput, Side } from "@/lib/combat/types";
import EncounterInputComparison from "./encounter-input-comparison";
import type { CombatantPreset } from "@/lib/combat/presets";


type BatchSummary = ReturnType<typeof simulateBatch>;

type DemoRun = Omit<BatchSummary, "metricScope" | "knockoutPercent" | "averageRemainingHP"> & {
    // Older saved summaries do not contain these fields.
    metricScope?: BatchSummary["metricScope"];
    knockoutPercent?: BatchSummary["knockoutPercent"];
    averageRemainingHP?: BatchSummary["averageRemainingHP"];
    trialCount: number;
    roundLimit: number;
    runId: string;
    inputSnapshot?: EncounterInput;
};

type SavedRunOption = {
    id: string;
    createdAt: string;
    trialCount: number;
};

const MAX_COMBATANTS = 12;

function createCombatant(side: Side, id: string): CombatantDraft {
    return {
        id,
        side,
        name: side === "a" ? "Adventurer" : "Practice Opponent",
        startingHP: side === "a" ? "12" : "10",
        armorClass: side === "a" ? "13" : "12",
        initiativeModifier: "1",
        attackBonus: "3",
        damageDice: "1d6",
        damageModifier: side === "a" ? "2" : "1",
        attacksPerTurn: "1",
    };
}

// Convert numeric input text before sending it to the API.
// Keep blank fields as null so they cannot silently become zero.
function numberFromInput(value: string): number | null {
    return value.trim() === "" ? null : Number(value);
}

function toCombatantDraft(combatant: CombatantInput): CombatantDraft {
    // Create an editable copy with text values for the numeric input fields.
    return {
        ...combatant,
        startingHP: String(combatant.startingHP),
        armorClass: String(combatant.armorClass),
        initiativeModifier: String(combatant.initiativeModifier),
        attackBonus: String(combatant.attackBonus),
        damageModifier: String(combatant.damageModifier),
        attacksPerTurn: String(combatant.attacksPerTurn),
    };
}

type ComparisonMetric = {
    label: string;
    value: (run: DemoRun) => number | null | undefined;
    unit: "%" | " rounds" | " HP";
};

// Define each outcome row's label, saved-value lookup and display unit. 
// Use the same mapping for both runs so matching measures are compared.
const COMPARISON_METRICS: ComparisonMetric[] = [
    { label: "Side A win chance", value: (run) => run.winPercent.a, unit: "%" },
    { label: "Side B win chance", value: (run) => run.winPercent.b, unit: "%" },
    { label: "Average completed rounds", value: (run) => run.averageCompletedRounds, unit: " rounds" },
    { label: "Side A suffers at least one knockout", value: (run) => run.knockoutPercent?.a, unit: "%" },
    { label: "Side B suffers at least one knockout", value: (run) => run.knockoutPercent?.b, unit: "%" },
    { label: "Side A average remaining total HP", value: (run) => run.averageRemainingHP?.a, unit: " HP" },
    { label: "Side B average remaining total HP", value: (run) => run.averageRemainingHP?.b, unit: " HP" },
];

function formatMetric(
    value: number | null | undefined,
    unit: ComparisonMetric["unit"],
): string {
    return value == null ? "Unavailable" : value.toFixed(1) + unit;
}

// Calculate comparison minus baseline and display a signed difference. 
// Percentage values use percentage points and other measures retain their units. 
// Missing values remain unavailable rather than being treated as zero.
function formatDifference(
    baseline: number | null | undefined,
    comparison: number | null | undefined,
    unit: ComparisonMetric["unit"],
): string {
    // Missing values must not be treated as zero
    if (baseline == null || comparison == null) return "Unavailable";

    // Round before choosing the sign to avoid displaying negative zero.
    const difference = Number((comparison - baseline).toFixed(1));
    const sign = difference > 0 ? "+" : "";
    const differenceUnit = unit === "%" ? " pp" : unit;

    return sign + difference.toFixed(1) + differenceUnit;
}

// Preserve useful API errors, with a fallback for HTML or empty responses.
async function readResponseError(response: Response): Promise<string> {
    const problem: unknown = await response.json().catch(() => null);

    if (
        problem !== null && typeof problem === "object" &&
        "error" in problem && typeof problem.error === "string" &&
        problem.error.trim() !== ""
    ) {
        return problem.error;
    }

    return "Request failed (HTTP " + response.status + "). Please try again.";
}

// Own the editable encounter and coordinate simulation requests, 
// saved-run loading and the results displayed on this page.
export default function SimulationDemo({
    presets,
    starterIds,
}: {
    presets: CombatantPreset[];
    starterIds: Record<Side, string>;
}) {
    const [result, setResult] = useState<DemoRun | null>(null);
    const [running, setRunning] = useState(false);
    const [error, setError] = useState("");
    const [runIdToLoad, setRunIdToLoad] = useState("");
    const [combatants, setCombatants] = useState<CombatantDraft[]>(() => [
        createCombatant("a", starterIds.a),
        createCombatant("b", starterIds.b),
    ]);
    const [sideATargeting, setSideATargeting] = useState("random");
    const [sideBTargeting, setSideBTargeting] = useState("random");
    const [savedRuns, setSavedRuns] = useState<SavedRunOption[]>([]);
    const [historyLoading, setHistoryLoading] = useState(true);
    const [historyError, setHistoryError] = useState("");
    const [historyVersion, setHistoryVersion] = useState(0);

    // Keep the two selected saved runs separate from the editable encounter. 
    // These snapshots supply the comparison tables.
    const [baselineRun, setBaselineRun] = useState<DemoRun | null>(null);
    const [comparisonRun, setComparisonRun] = useState<DemoRun | null>(null);
    const [presetIds, setPresetIds] = useState({ a: "", b: "" });

    useEffect(() => {
        const controller = new AbortController();
        
        // Load recent-run metadata on mount and whenever historyVersion changes. 
        // Cancel superseded requests so older responses cannot replace fresh data.
        async function loadHistory() {
            try {
                const response = await fetch("/api/simulate", {
                    signal: controller.signal,
                    cache: "no-store"
                });

                if (!response.ok) {
                    throw new Error("History request failed.");
                }

                const history: { runs: SavedRunOption[] } = await response.json();
                if (!Array.isArray(history.runs)) {
                    throw new Error("Invalid history response.");
                }

                if (!controller.signal.aborted) {
                    setSavedRuns(history.runs);
                }
            } catch {
                if (!controller.signal.aborted) {
                    setHistoryError("Could not load saved runs. Try Refresh runs.");
                }
            } finally {
                if (!controller.signal.aborted) {
                    setHistoryLoading(false);
                }
            }
        }

        void loadHistory();

        // An older request must not overwrite a refreshed list.
        return () => controller.abort();
    }, [historyVersion]);

    // Trigger another history request through the effect's dependency.
    function refreshHistory() {
        setHistoryLoading(true);
        setHistoryError("");
        setHistoryVersion((current) => current + 1);
    }

    // Handle requests for both new simulations and saved runs. 
    // Manage loading/errors, then display the returned summary and 
    // restore its encounter inputs when a snapshot is available.
    async function requestRun(url: string, options: RequestInit) {
        setRunning(true);
        setError("");
        setResult(null);

        let receivedResponse = false;

        try {
            // Both actions display the same summary when the server responds.
            const response = await fetch(url, options);
            receivedResponse = true;
            if (!response.ok) {
                setError(await readResponseError(response));
                return;
            }

            const summary: DemoRun = await response.json();
            
            // Rebuild editable text fields from the returned encounter snapshot 
            // and restore both sides' targeting policies.
            if (summary.inputSnapshot) {
                const restoredCombatants = summary.inputSnapshot.combatants.map(toCombatantDraft);
                setCombatants(restoredCombatants);
                setSideATargeting(summary.inputSnapshot.sideATargeting);
                setSideBTargeting(summary.inputSnapshot.sideBTargeting);
            }

            setResult(summary);

            // Initialize the baseline only when none is selected. 
            // Each successful create/load updates the comparison while retaining an existing baseline.
            setBaselineRun((current) => current ?? summary);
            setComparisonRun(summary);

            if (options.method === "POST") {
                refreshHistory();
            }
        } catch {
            setError(
                receivedResponse ? "Could not process the server response. Please try again."
                : "Could not reach the server. Check your connection and try again."
            );
        } finally {
            setRunning(false);
        }
    }

    // Fetch a saved run into the selected baseline or comparison slot. 
    // Leave the editable encounter and main result display unchanged.
    async function loadComparisonRun(
        runId: string,
        slot: "baseline" | "comparison",
    ) {
        if (!runId) return;

        setRunning(true);
        setError("");
        let receivedResponse = false;

        try {
            const query = new URLSearchParams({ runId });
            const response = await fetch("/api/simulate?" + query, {
                cache: "no-store",
            });
            receivedResponse = true;

            if (!response.ok) {
                setError(await readResponseError(response));
                return;
            }

            const savedRun: DemoRun = await response.json();

            // Comparison choices do not restore inputs into the editor.
            if (slot === "baseline") {
                setBaselineRun(savedRun);
            } else {
                setComparisonRun(savedRun);
            }
        } catch {
            setError(
                receivedResponse ? "Could not process the server response. Please try again."
                : "Could not reach the server. Check your connection and try again."
            );
        } finally {
            setRunning(false);
        }
    }

    function addPreset(side: Side) {
        const preset = presets.find(
            (item) => item.profileId === presetIds[side]
        );

        if (!preset || combatants.length >= MAX_COMBATANTS) return;

        // Each addition gets its own identity and editable copy of the stats.
        const added = toCombatantDraft({
            ...preset.stats,
            id: crypto.randomUUID(),
            side,
        });

        setCombatants((current) =>
            current.length >= MAX_COMBATANTS ? current : [...current, added]
        );

        setResult(null);
    }

    // Update one field on the combatant identified by ID.
    // Create a new draft object while preserving the other combatants.
    function updateCombatant(id: string, field: EditableCombatantField, value: string) {
        setCombatants((current) => current.map((combatant) =>
            combatant.id === id ? { ...combatant, [field]: value } : combatant
        ));
    }

    function addCombatant(side: Side) {
        // Generate IDs only in response to a user action.
        const added = createCombatant(side, crypto.randomUUID());
        setCombatants((current) =>
            current.length >= MAX_COMBATANTS ? current : [...current, added]
        );
        setResult(null);
    }

    function removeCombatant(id: string) {
        setCombatants((current) => {
            const remaining = current.filter((combatant) => combatant.id !== id);
            
            // Preserve at least one participant per side, even for batched updates.
            if (
                !remaining.some((combatant) => combatant.side === "a") ||
                !remaining.some((combatant) => combatant.side === "b")
            ) {
                return current;
            }
            
            return remaining;
        });
        setResult(null);
    }
    
    // Convert the current editor values into an encounter request. 
    // Send combatants and targeting policies to the backend for validation, simulation and saving.
    function runSimulation() {
        return requestRun("/api/simulate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ 
                combatants: combatants.map((combatant) => ({
                    ...combatant,
                    name: combatant.name.trim(),
                    damageDice: combatant.damageDice.trim(),
                    startingHP: numberFromInput(combatant.startingHP),
                    armorClass: numberFromInput(combatant.armorClass),
                    initiativeModifier: numberFromInput(combatant.initiativeModifier),
                    attackBonus: numberFromInput(combatant.attackBonus),
                    damageModifier: numberFromInput(combatant.damageModifier),
                    attacksPerTurn: numberFromInput(combatant.attacksPerTurn),
                })),
                sideATargeting,
                sideBTargeting,
            }),
        });
    }

    return (
        <section className="mt-10">
            <h2 className="mb-3 text-2x1 font-semibold">Encounter simulation</h2>
            <details className="mb-4 rounded border p-3">
                <summary className="cursor-pointer font-semibold">
                    How to Use Encounter Lab
                </summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                    <li>Configure both sides using presets or custom combatants.</li>
                    <li>Run a simulation to save the setup and its results.</li>
                    <li>Choose a baseline and comparison run to inspect changes.</li>
                    <li>Use Load Saved Run to restore a setup for further editing.</li>
                </ol>
                <p className="mt-2">
                    Each run uses 100 trials with a 20-round cap.
                    A trial is unresolved if both sides still have a combatant when the cap is reached.
                    At 0 HP, a combatant is knocked out for the rest of the trial.
                </p>
                <p className="mt-2">
                    Each new simulation uses new random rolls, so results can differ even when the inputs are unchanged. 
                    Editing and rerunning creates a new saved run.
                    Earlier saved runs remain unchanged.
                </p>
            </details>
            <p className="mb-3 text-sm">
                SRD presets use basic attacks only. Movement, special abilities, and damage-type vulnerabilities
                or immunities are not simulated.
                {" "}
                <a className="underline" href="/preset-sources.md">
                    Preset sources and attribution
                </a>
            </p>
            <p className="mb-3">
                {combatants.length} of {MAX_COMBATANTS} combatants. At least one per side.
            </p>
            <fieldset disabled={running} onChange={() => setResult(null)}>
                {(["a", "b"] as const).map((side) => {
                    const members = combatants.filter((combatant) => combatant.side === side);

                    return (
                        <section key={side} className="mb-6">
                            <h3 className="mb-3 text-x1 font-semibold">
                                Side {side.toUpperCase()}
                            </h3>
                            {members.map((combatant) => (
                                <CombatantEditor
                                    key={combatant.id}
                                    combatant={combatant}
                                    onChange={(field, value) => updateCombatant(combatant.id, field, value)}
                                    onRemove={() => removeCombatant(combatant.id)}
                                    canRemove={members.length > 1}
                                />
                            ))}
                            <button
                                type="button"
                                className="rounded border px-3 py-1 disabled:opacity-60"
                                disabled={combatants.length >= MAX_COMBATANTS}
                                onClick={() => addCombatant(side)}
                            >
                                Add Custom Combatant
                            </button>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <label htmlFor={"preset-" + side}>Preset</label>
                                <select
                                    id={"preset-" + side}
                                    className="border px-2 py-1"
                                    value={presetIds[side]}
                                    disabled={presets.length === 0}
                                    onChange={(event) => {
                                        // Selecting a preset does not add it to the encounter.
                                        event.stopPropagation();

                                        const profileId = event.currentTarget.value;
                                        setPresetIds((current) => ({
                                            ...current,
                                            [side]: profileId,
                                        }));
                                    }}
                                >
                                    <option value="">Choose a preset</option>
                                    {presets.map((preset) => (
                                        <option key={preset.profileId} value={preset.profileId}>
                                            {preset.stats.name + " - HP " + preset.stats.startingHP + ", AC " + preset.stats.armorClass}
                                        </option>
                                    ))}
                                </select>
                                <button
                                    type="button"
                                    className="rounded border px-3 py-1 disabled:opacity-60"
                                    disabled={
                                        combatants.length >= MAX_COMBATANTS || !presets.some(
                                            (item) => item.profileId === presetIds[side]
                                        )
                                    }
                                    onClick={() => addPreset(side)}
                                >
                                    Add preset combatant
                                </button>
                            </div>
                        </section>
                    );
                })}
                <label>
                    Side A Targeting
                    <select
                        value={sideATargeting}
                        onChange={(event) => setSideATargeting(event.currentTarget.value)}
                    >
                        <option value="random">Random living opponent</option>
                        <option value="lowest_hp">Lowest current HP</option>
                    </select>
                </label>
                <label>
                    Side B Targeting
                    <select
                        value={sideBTargeting}
                        onChange={(event) => setSideBTargeting(event.currentTarget.value)}
                    >
                        <option value="random">Random living opponent</option>
                        <option value="lowest_hp">Lowest current HP</option>
                    </select>
                </label>
            </fieldset>
            <button
                type="button"
                onClick={runSimulation}
                disabled={running}
                className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-60"
            >
                {running ? "Working..." : "Run Simulation"}
            </button>

            <div className="mt-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                    <label htmlFor="saved-run-select">Recent saved runs (latest 50)</label>
                    <select
                        id="saved-run-select"
                        className="border px-2 py-1"
                        value={runIdToLoad}
                        disabled={running || historyLoading}
                        onChange={(event) => setRunIdToLoad(event.currentTarget.value)}
                    >
                        <option value="">Choose a saved run</option>
                        {runIdToLoad && !savedRuns.some((run) => run.id === runIdToLoad) && (
                            <option value={runIdToLoad}>Entered run ID</option>
                        )}
                        {savedRuns.map((run) => (
                            <option key={run.id} value={run.id}>
                                {new Date(run.createdAt).toLocaleString() + " - " + run.trialCount + " trials - " + run.id.slice(0, 8)}
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        className="rounded border px-3 py-1 disabled:opacity-60"
                        disabled={running || historyLoading}
                        onClick={refreshHistory}
                    >
                        Refresh runs
                    </button>
                </div>
                {historyLoading && <p role="status">Loading saved runs...</p>}
                {historyError && <p role="alert">{historyError}</p>}
                {!historyLoading && !historyError && savedRuns.length === 0 && (
                    <p role="status">No saved runs yet.</p>
                )}
                <label htmlFor="saved-run-id">Saved run ID</label>
                <input
                    id="saved-run-id"
                    disabled={running}
                    className="mx-2 border px-2 py-1"
                    value={runIdToLoad}
                    onChange={(event) => setRunIdToLoad(event.target.value)}
                />
                <button
                    type="button"
                    className="rounded border px-3 py-1 disabled:opacity-60"
                    disabled={running || !runIdToLoad.trim()}
                    onClick={() => {
                        // URLSearchParams encodes the ID value entered by the user.
                        const query = new URLSearchParams({ runId: runIdToLoad.trim() });
                        return requestRun(`/api/simulate?${query}`, { method: "GET" });
                    }}
                >
                    Load Saved Run
                </button>
            </div>

            <section className="mt-6 rounded border p-4">
                <h3 className="mb-3 font-semibold">Compare saved runs</h3>
                <p className="mb-3">
                    New simulations update the comparison. Your baseline stays pinned until you choose another run. Selections reset on page reload.
                </p>

                {(["baseline", "comparison"] as const).map((slot) => {
                    const selectedRun = slot === "baseline" ? baselineRun : comparisonRun;

                    return (
                        <div key={slot} className="mb-3">
                            <label>
                                {slot === "baseline" ? "Baseline run" : "Comparison run"}
                                <select
                                    className="ml-2 border px-2 py-1"
                                    value={selectedRun?.runId ?? ""}
                                    disabled={running || historyLoading}
                                    onChange={(event) => void loadComparisonRun(
                                        event.currentTarget.value,
                                        slot,
                                    )
                                }
                            >
                                <option value="" disabled>Choose a saved run</option>

                                {selectedRun && !savedRuns.some((run) => run.id === selectedRun.runId
                                    ) && (
                                        <option value={selectedRun.runId}>
                                            {"Loaded run - " + selectedRun.runId}
                                        </option>
                                    )}
                                
                                {savedRuns.map((run) => (
                                    <option key={run.id} value={run.id}>
                                        {new Date(run.createdAt).toLocaleString() + " - " + run.trialCount + " trials - " + run.id.slice(0, 8)}
                                    </option>
                                ))}
                            </select>
                            </label>
                            <p className="text-sm">
                                {selectedRun ? "Selected run ID: " + selectedRun.runId : "No run selected yet."}
                            </p>
                        </div>
                    );
                })}

                {baselineRun && comparisonRun ? (
                    <div className="mt-4">
                        <p>
                            Baseline: {baselineRun.trialCount} trials,
                            {" "}{baselineRun.roundLimit}-round cap,
                            {" "}{baselineRun.unresolvedTrials} unresolved.
                        </p>
                        <p>
                            Comparison: {comparisonRun.trialCount} trials,
                            {" "}{comparisonRun.roundLimit}-round cap,
                            {" "}{comparisonRun.unresolvedTrials} unresolved.
                        </p>

                        {(baselineRun.trialCount !== comparisonRun.trialCount ||
                            baselineRun.roundLimit !== comparisonRun.roundLimit) && (
                                <p className="mt-2">
                                    These runs used different trial counts or round caps.
                                    Consider those settings when interpreting differences.
                                </p>
                        )}

                        {baselineRun.runId === comparisonRun.runId && (
                            <p className="mt-2">
                                Both selections refer to the same saved run.
                            </p>
                        )}

                        <div className="mt-3 overflow-x-auto">
                            <table className="w-full border-collapse text-left">
                                <caption className="mb-2 text-left">
                                    Outcome comparison: change = comparison minus baseline.
                                </caption>
                                <thead>
                                    <tr className="border-b">
                                        <th scope="col" className="p-2">Measure</th>
                                        <th scope="col" className="p-2">Baseline</th>
                                        <th scope="col" className="p-2">Comparison</th>
                                        <th scope="col" className="p-2">Change</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {COMPARISON_METRICS.map(metric => {
                                        const baselineValue = metric.value(baselineRun);
                                        const comparisonValue = metric.value(comparisonRun);

                                        return (
                                            <tr key={metric.label} className="border-b">
                                                <th scope="row" className="p-2 font-normal">
                                                    {metric.label}
                                                </th>
                                                <td className="p-2">
                                                    {formatMetric(baselineValue, metric.unit)}
                                                </td>
                                                <td className="p-2">
                                                    {formatMetric(comparisonValue, metric.unit)}
                                                </td>
                                                <td className="p-2">
                                                    {formatDifference(baselineValue, comparisonValue, metric.unit,)}
                                                </td>
                                            </tr>
                                    );
                                })}
                                </tbody>
                            </table>
                        </div>

                        <p className="mt-3 text-sm">
                            Win chances use all trials. Average rounds, knockout chances and remaining HP use completed battles only.
                            Unavailable means the metric was not saved or no battles completed.
                        </p>
                        <p className="text-sm">
                            pp means percentage points. Positive changes mean a higher value, which is not always a better outcome.
                            Differences are estimates from simulated trials.
                        </p>
                    </div>
                ) : (
                    <p className="mt-3">
                        Select both runs to compare their results.
                    </p>
                )}

                {baselineRun && comparisonRun && (
                    baselineRun.inputSnapshot && comparisonRun.inputSnapshot ? (
                        <EncounterInputComparison
                            baseline={baselineRun.inputSnapshot}
                            comparison={comparisonRun.inputSnapshot}
                        />
                    ) : (
                        <p className="mt-3">
                            Saved inputs are unavailable for one of these selections.
                            Reload the page and select both runs again.
                        </p>
                    )
                )}
            </section>

            <div className="mt-3" aria-live="polite">
                {running && <p role="status">Loading or saving a run...</p>}
                {error && <p role="alert">{error}</p>}
                {result && (
                    <ul>
                        <li>Saved run ID: {result.runId}</li>
                        <li>Trials: {result.trialCount}</li>
                        <li>Side A wins: {result.winPercent.a.toFixed(1)}%</li>
                        <li>Side B wins: {result.winPercent.b.toFixed(1)}%</li>
                        <li>Unresolved: {result.unresolvedTrials}</li>
                        <li>
                            Average completed rounds:{" "}
                            {result.averageCompletedRounds?.toFixed(1) ?? "None"}
                        </li>
                        <li>Knockout and HP metrics use completed battles only.</li>
                        <li>
                            Side A chance of at least one knockout:{" "}
                            {result.knockoutPercent ? result.knockoutPercent.a.toFixed(1) + "%" : "Unavailable"}
                        </li>
                        <li>
                            Side B chance of at least one knockout:{" "}
                            {result.knockoutPercent ? result.knockoutPercent.b.toFixed(1) + "%" : "Unavailable"}
                        </li>
                        <li>
                            Side A average remaining total HP:{" "}
                            {result.averageRemainingHP?.a.toFixed(1) ?? "Unavailable"}
                        </li>
                        <li>
                            Side B average remaining total HP:{" "}
                            {result.averageRemainingHP?.b.toFixed(1) ?? "Unavailable"}
                        </li>
                        {(result.knockoutPercent == null || result.averageRemainingHP == null) && (
                            <li>
                                These metrics are unavailable for older saved runs or batches with no completed battles.
                            </li>
                        )}
                        
                    </ul>
                )}
            </div>
        </section>
    );
}
