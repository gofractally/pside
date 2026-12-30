import { projectPlan } from './app-plan.mjs';
// Browser adapter for the standalone kit. Only the installed SDK supplies
// modules. The snapshot selects a compiler profile through the shared reader.
import {checkSDK as standard} from './provenance.mjs';

function usesUnits(files) {
  if(!files) return false;
  const source=files.has('source/app.toml')
    ? new Map([...files].filter(([name])=>name.startsWith('source/')).map(([name,data])=>[name.slice(7),data]))
    : files;
  // A release carries only a lock. Resolve provider sources after the
  // profile has been selected, before any compilation or source planning.
  if (source.has("pside.lock")) {
    const lock=JSON.parse(new TextDecoder().decode(source.get("pside.lock")));
    return lock.profile === "pside-units";
  }
  return projectPlan(source).manifest.format === 'units-v1';
}
async function installed() {
  try {
    return await import('./units/network/unit-project.mjs');
  } catch (cause) {
    throw Error('Units SDK unavailable. Run psidk install --sdk units --dest ../sdk and start ../sdk/psidk web.',{cause});
  }
}
export async function checkPinned(files) {
  if (!usesUnits(files)) return standard(files);
  await installed();
  const {checkSDK}=await import('./units/network/provenance.mjs');
  return checkSDK(files);
}
export async function toolchain(files) {
  if (!usesUnits(files)) return import('./verify.mjs');
  const kit = await installed();
  async function verifyBundle(bundle, log, expected) {
    const report = await kit.verifyBundle(bundle, log, expected);
    if (report.counts) {
      // Only carried inputs are static. app.toml generates the deployment
      // manifest and policy. The bundler rewrites the HTML entry.
      const {workingProject}=await import('./provider-packages.mjs');
      const source = await workingProject(kit.extractSource(bundle));
      const {app, manifest} = projectPlan(source);
      for (const file of report.files) {
        const key = app.pages?.source && file.path.startsWith('site/')
          ? app.pages.source + file.path.slice(4) : file.path;
        if (!source.has(key) || (manifest.web && file.path === 'site/index.html'))
          file.kind = 'generated';
      }
      report.counts.generated = report.files.filter(f => f.kind === 'generated' && f.status === 'match').length;
    }
    return report;
  }
  return {
    ...kit,
    verifyBundle,
    async buildWithArtifacts(source, log, preview, context) {
      const {resolveBuildProfile,stampProfile}=await import('./units/build-profiles.mjs');
      const recipe=resolveBuildProfile(source);
      const built=await kit.buildWithArtifacts(source,log,preview,{...context,recipe});
      stampProfile(built.files,source,recipe);
      // Only a recipe recognized by the installed SDK can select the
      // isolated module preview. Keep the hint outside the release files.
      const {hostedUI}=await import('./units/network/unit-hosted.mjs');
      const {app}=projectPlan(source);
      if (hostedUI(source,app)) built.selfHost=app.account;
      return built;
    },
    verify(source,release,log) {
      const output = new Map([...release].filter(([path])=>!path.startsWith('source/')));
      return verifyBundle(kit.withSource(source,output),log);
    },
  };
}
