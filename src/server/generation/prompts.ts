import type { DomainCandidate } from "@/core/candidates";
import type { AnalysisResult } from "@/core/analysis";
import type { RepositoryFile } from "@/core/repository";
import type { StagePlan } from "@/core/stages";
import { delimitUntrustedSource } from "@/server/ai/provider";
import { cycleInjectionContract } from "@/server/validation/static";

function domainSlug(candidate: DomainCandidate): string {
  return (
    candidate.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || candidate.id
  );
}

function pickRelevantFiles(
  files: readonly RepositoryFile[],
  candidate: DomainCandidate,
  analysis: AnalysisResult,
  maxFiles = 12,
  maxBytes = 48_000,
): string {
  const wanted = new Set<string>([
    ...candidate.files,
    analysis.entryPath,
    "package.json",
    ...candidate.routes.map((r) => r.file),
  ]);
  if (candidate.primaryModel) wanted.add(candidate.primaryModel.file);

  const selected: RepositoryFile[] = [];
  for (const f of files) {
    if (wanted.has(f.path) || f.path.startsWith("tests/") || f.path.startsWith("test/")) {
      selected.push(f);
    }
  }
  // Prefer candidate files first
  selected.sort((a, b) => {
    const aC = candidate.files.includes(a.path) ? 0 : 1;
    const bC = candidate.files.includes(b.path) ? 0 : 1;
    return aC - bC || a.path.localeCompare(b.path);
  });

  const parts: string[] = [];
  let bytes = 0;
  for (const f of selected.slice(0, maxFiles)) {
    const chunk = `// FILE: ${f.path}\n${f.content}`;
    const chunkBytes = Buffer.byteLength(chunk, "utf8");
    if (bytes + chunkBytes > maxBytes) break;
    parts.push(chunk);
    bytes += chunkBytes;
  }
  return parts.join("\n\n");
}

export function buildStageInstructions(input: {
  stage: StagePlan;
  candidate: DomainCandidate;
  analysis: AnalysisResult;
}): string {
  const slug = domainSlug(input.candidate);
  const routes = input.candidate.routes
    // Analysis paths already include the mount prefix. Show the router-relative path too,
    // so a router mounted at the prefix is not given the prefix twice.
    .map((r) => {
      const prefix = r.mountPrefix && r.mountPrefix !== "/" ? r.mountPrefix.replace(/\/$/, "") : "";
      const local =
        prefix && r.path.startsWith(prefix) ? r.path.slice(prefix.length) || "/" : r.path;
      const mount = prefix ? ` (router path "${local}" mounted at "${prefix}")` : "";
      return `${r.method.toUpperCase()} ${r.path}${mount} @ ${r.file}:${r.line}`;
    })
    .join("\n");

  const common = [
    `Domain candidate: ${input.candidate.name} (${input.candidate.id})`,
    `Module slug: ${slug}`,
    `Application entry: ${input.analysis.entryPath}`,
    `Routes:\n${routes || "(none listed)"}`,
    `Stage purpose (do not change): ${input.stage.purpose}`,
    `Expected files: ${input.stage.expectedFiles.join(", ")}`,
  ].join("\n");

  switch (input.stage.kind) {
    case "behavior_capture":
      return [
        common,
        "Create EXACTLY one new characterization test file under the existing test root.",
        "Use Jest + Supertest patterns already present in the repository.",
        "Do not modify production files or existing tests.",
        "Do not claim tests were executed.",
        'Return JSON {"operations":[...]} only.',
      ].join("\n");
    case "domain_module": {
      const moduleDirDepth = `src/modules/${slug}/index.js`.split("/").length - 1;
      const rootPrefix = "../".repeat(moduleDirDepth);
      return [
        common,
        `Create Domain Module under src/modules/${slug}/ with:`,
        `  index.js, ${slug}.routes.js, ${slug}.controller.js, ${slug}.service.js, ${slug}.repository.js, ${slug}.model.js`,
        "Public index.js must be the only external entry (module.exports facade).",
        "Dependency direction: routes → controller → service → repository → model.",
        `Requests must flow through every layer: ${slug}.routes.js requires ./${slug}.controller, the controller requires ./${slug}.service, the service requires ./${slug}.repository, and the repository requires ./${slug}.model. Validation fails if any layer is unreachable from ${slug}.routes.js.`,
        `Only ${slug}.model.js may require the existing Mongoose model file; it should re-export that model so the model name and collection stay unchanged.`,
        `Require sibling files INSIDE the module by their local relative name only, prefixed with "./" and no directory segments, e.g. index.js requires "./${slug}.routes", "./${slug}.routes" requires "./${slug}.controller", and so on down the chain. Never require a module file by its repository path (e.g. "./src/modules/${slug}") — that does not resolve.`,
        `Any require that targets a file OUTSIDE the module (a repository-root file such as the existing model or another route file) MUST use exactly ${moduleDirDepth} ascending segments ("${rootPrefix}<path-from-repository-root>"), because the module files sit ${moduleDirDepth} directories below the repository root. Do not use "./" or fewer segments for repository-root files.`,
        "Update route registration in the app entry to use the new module public entry.",
        "Register exactly the routes listed above in the module router, using the router-relative paths shown. Do not add routes.",
        "Module files other than index.js must not require ./index.",
        "Do not delete legacy files in this stage.",
        "Preserve HTTP methods, paths, Mongoose schemas and collection names.",
        'Return JSON {"operations":[...]} only.',
      ].join("\n");
    }
    case "cycle_repair": {
      const contract = cycleInjectionContract(input.analysis, input.candidate);
      const factoryName = contract?.factoryName ?? `create${input.candidate.name}Module`;
      const depKey = contract?.dependencyKey ?? "<dependency>Api";
      const depPath = contract?.dependencyPath ?? "<dependency file>";
      const moduleIndexPath = `src/modules/${slug}/index.js`;
      const moduleDirDepth = moduleIndexPath.split("/").length - 1;
      const rootPrefix = "../".repeat(moduleDirDepth);
      return [
        common,
        "Break the supported circular CommonJS dependency using constructor injection.",
        `In the module public index.js, export a factory named EXACTLY "${factoryName}".`,
        `The factory must take EXACTLY one object-pattern parameter with EXACTLY one property: function ${factoryName}({ ${depKey} }) { ... }`,
        `Inside the factory you MUST both use "${depKey}" (call a method on it) AND return it as a property named "${depKey}".`,
        `Export it publicly, for example module.exports = { ${factoryName} } or module.exports.${factoryName} = ${factoryName}.`,
        `In the composition root (${input.analysis.entryPath}), require the module and "${depPath}", then call: <moduleBinding>.${factoryName}({ ${depKey}: <requireBinding> }).`,
        `The dependency "${depPath}" MUST arrive only through the factory parameter "${depKey}". The module must contain NO require of "${depPath}" — re-importing it re-creates the cycle and fails validation.`,
        `Relative requires inside the module must resolve correctly: the public index.js sits ${moduleDirDepth} directories below the repository root, so a require targeting any repository-root file needs exactly ${moduleDirDepth} ascending segments ("${rootPrefix}<path-from-repository-root>"). Do not use fewer segments.`,
        `Every target file (the module public index.js, ${input.analysis.entryPath}, and the evidenced cycle files) ALREADY EXISTS from earlier stages. Emit an "update" operation for each and never "create" — creating an existing path fails to apply.`,
        "The module public index.js already wires the domain's routes. Keep that route wiring: place it inside the factory and return the router alongside the injected dependency, so every route listed above stays registered.",
        "Break the cycle in the evidenced cycle files by removing the selected domain's require of the other cycle file; route that dependency through the factory instead.",
        "Preserve all existing route registrations and HTTP methods.",
        "Update only evidenced cycle files, public module entry, and composition root.",
        "No file creation or deletion.",
        'Return JSON {"operations":[...]} only.',
      ].join("\n");
    }
    case "integration_cleanup":
      return [
        common,
        "Rewire remaining supported consumers to import the Domain Module through its public index.js facade only.",
        'For any file that already exists, emit an "update" operation; use "create" only for files that do not yet exist.',
        "Every route listed above (each HTTP method and path) must remain registered after rewiring; do not remove or rename existing route registrations.",
        "Do not register any new route. The app must serve exactly the routes listed above.",
        `The app entry must mount the module router (src/modules/${slug}/${slug}.routes.js via index.js). Do not serve the routes through legacy route or controller files.`,
        "Delete only selected-domain legacy files that are superseded and provably unreferenced.",
        "Preserve HTTP methods, paths, Mongoose schemas, and collection names.",
        'Return JSON {"operations":[...]} only.',
      ].join("\n");
    default:
      return common;
  }
}

export function buildUntrustedBlock(input: {
  files: readonly RepositoryFile[];
  candidate: DomainCandidate;
  analysis: AnalysisResult;
}): string {
  return delimitUntrustedSource(pickRelevantFiles(input.files, input.candidate, input.analysis));
}
