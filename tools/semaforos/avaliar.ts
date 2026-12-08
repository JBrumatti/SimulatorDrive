// Avalia o detetor de semáforos em papel sobre o conjunto gerado por semaforos.py.
//   node tools/semaforos/avaliar.ts <pasta-do-conjunto> [--falhas]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { detectPaperTrafficLights } from "../../frontend/src/services/paperTrafficLight.ts";

interface Entry { name: string; width: number; height: number; expected: string | null; kind: string; size: number | null }
const folder = process.argv[2] ?? "conjunto-semaforos";
const manifest: Entry[] = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
const labels = ["red", "yellow", "green", "nenhuma", "várias"];
const confusion: Record<string, Record<string, number>> = {};
const failures: string[] = [];
const times: number[] = [];

for (const entry of manifest) {
  const data = new Uint8ClampedArray(readFileSync(join(folder, `${entry.name}.rgba`)));
  const start = performance.now();
  const reasons: Record<string, number> = {};
  const found = detectPaperTrafficLights({ data, width: entry.width, height: entry.height },
    (reason) => { reasons[reason] = (reasons[reason] ?? 0) + 1; });
  times.push(performance.now() - start);
  const colors = [...new Set(found.map((light) => light.color))];
  const got = colors.length === 0 ? "nenhuma" : colors.length > 1 ? "várias" : colors[0];
  const expected = entry.expected ?? `controlo:${entry.kind}`;
  const row = entry.expected ?? "controlo";
  confusion[row] ??= Object.fromEntries(labels.map((label) => [label, 0]));
  confusion[row][got]++;
  if (got !== (entry.expected ?? "nenhuma")) failures.push(`${entry.name} (${entry.kind}${entry.size ? `, tamanho ${entry.size}` : ""}) esperado=${expected} obtido=${got} ${JSON.stringify(reasons)}`);
}

console.log("Matriz (linhas = esperado, colunas = obtido)");
console.table(confusion);
for (const color of ["red", "yellow", "green"]) {
  const row = confusion[color];
  const total = Object.values(row).reduce((a, b) => a + b, 0);
  console.log(`${color}: ${row[color]}/${total} (${(100 * row[color] / total).toFixed(1)}%)`);
}
for (const [label, keep] of [["tamanho >= 0.15", (n: number) => n >= 0.15], ["tamanho < 0.15", (n: number) => n < 0.15]] as const) {
  const subset = manifest.filter((e) => e.expected && e.size !== null && keep(e.size));
  const hits = subset.filter((e) => !failures.some((f) => f.startsWith(`${e.name} `)));
  const perColor = ["red", "yellow", "green"].map((c) => {
    const all = subset.filter((e) => e.expected === c);
    return `${c} ${all.filter((e) => hits.includes(e)).length}/${all.length}`;
  });
  console.log(`${label}: ${hits.length}/${subset.length} (${(100 * hits.length / Math.max(1, subset.length)).toFixed(1)}%) — ${perColor.join(", ")}`);
}
const styles = [...new Set(manifest.filter((e) => e.expected).map((e) => e.kind))];
console.log("Por estilo: " + styles.map((kind) => {
  const all = manifest.filter((e) => e.expected && e.kind === kind);
  const ok = all.filter((e) => !failures.some((f) => f.startsWith(`${e.name} `))).length;
  return `${kind} ${ok}/${all.length}`;
}).join(", "));
const control = confusion.controlo;
const falseReds = manifest.filter((e, i) => e.expected !== "red" && failures.some((f) => f.startsWith(`${e.name} `) && f.includes("obtido=red "))).length;
console.log(`Controlos sem cor: ${control.nenhuma}/${Object.values(control).reduce((a, b) => a + b, 0)}; vermelhos falsos (todas as imagens): ${falseReds}`);
times.sort((a, b) => a - b);
console.log(`Tempo por imagem: mediana ${times[times.length >> 1].toFixed(2)} ms, p95 ${times[Math.floor(times.length * 0.95)].toFixed(2)} ms`);
if (process.argv.includes("--falhas")) console.log(failures.join("\n"));
