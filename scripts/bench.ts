// Times the engine on the demo hall. Run with `npm run bench`.
import { applyComponentScenario, computeBlastRadius, evaluateDeploymentWindow } from '../src/simulation';
import { createInitialFacilityState } from '../src/topology';

function time(label: string, runs: number, fn: () => unknown) {
  for (let i = 0; i < 200; i++) fn(); // warm up
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const at = (q: number) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))];
  console.log(
    `${label.padEnd(46)} median ${at(0.5).toFixed(3)} ms   p99 ${at(0.99).toFixed(3)} ms`
  );
}

const nominal = createInitialFacilityState();
const faulted = applyComponentScenario(nominal, 'CRAC-02', 'offline');

console.log(`RackTwin engine, ${nominal.racks.length} racks, Node ${process.version}\n`);
time('Blast radius with full N-1 ranking (nominal)', 2000, () => computeBlastRadius(nominal));
time('Blast radius with full N-1 ranking (faulted)', 2000, () =>
  computeBlastRadius(faulted, 'CRAC-02', 'offline')
);
time('Deploy gate, one rack', 2000, () =>
  evaluateDeploymentWindow(nominal, 'RACK-B4', 'LLM-Cluster-v4.2', 12)
);
time('Deploy gate, whole hall', 2000, () =>
  evaluateDeploymentWindow(faulted, 'ALL', 'LLM-Cluster-v4.2', 12)
);
