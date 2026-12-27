import { assert, suite } from "./spec.mjs";
import {
  outputProfile, profileBytes, recordedProfile, resolveBuildProfile, settingsFile, stampProfile,
} from "../ui/build-profiles.mts";

const test = suite("Build profiles");
const encode = (s: string) => new TextEncoder().encode(s);
const source = (s: string) => new Map([[settingsFile, encode(s)]]);
const configured = source('{"default":"debug","debug":{"optLevel":1},"release":{"optLevel":"z"}}');
test("inherits the release driver and keeps unconfigured release files unchanged", () => {
  const files = new Map();
  const profile = resolveBuildProfile(files);
  assert.deepEqual(profile, {name: "release"});
  stampProfile(files, new Map(), profile);
  assert.equal(files.size, 0);
  assert.deepEqual(recordedProfile(new Map(), files), profile);
  assert.deepEqual(resolveBuildProfile(new Map(), "debug"), {name: "debug", optLevel: "0"});
});
test("normalizes levels and keeps a one-build override out of the project", () => {
  assert.deepEqual(resolveBuildProfile(configured), {name:"debug", optLevel:"1"});
  assert.deepEqual(resolveBuildProfile(configured, "release"), {name:"release", optLevel:"z"});
  assert.equal(resolveBuildProfile(configured).name, "debug");
  for (const optLevel of ["0","1","2","3","s","z"]) {
    const files = source(JSON.stringify({release:{optLevel}}));
    assert.equal(resolveBuildProfile(files).optLevel, optLevel);
  }
});
test("verifies the chosen profile against the source even after overriding the default", () => {
  const files = new Map(), profile = resolveBuildProfile(configured, "release");
  stampProfile(files, configured, profile);
  assert.deepEqual(recordedProfile(configured, files), profile);
  assert.throws(() => recordedProfile(configured, files, "debug"), /Expected debug/);
  assert.throws(() => stampProfile(files, configured, profile), /reserved/);
  files.set(outputProfile, profileBytes({name:"release", optLevel:"3"}));
  assert.throws(() => recordedProfile(configured, files), /source recipe/);
  files.clear();
  assert.throws(() => recordedProfile(configured, files), /Missing/);
});
test("records Debug with no project file and rejects invalid or ambiguous settings", () => {
  const files = new Map();
  stampProfile(files, new Map(), resolveBuildProfile(new Map(), "debug"));
  assert.equal(recordedProfile(new Map(), files).name, "debug");
  assert.throws(() => resolveBuildProfile(new Map(), "fast"), /debug or release/);
  for (const data of ["null", "[]", '{"dev":{}}', '{"debug":{"opt":1}}',
    '{"default":"test"}', '{"debug":true}', '{"release":{"optLevel":-1}}',
    '{"debug":{"optLevel":"s -Cstrip=none"}}', '{"release":{"optLevel":"4"}}',
    '{"release":{"optLevel":false}}', '{"debug":{"optLevel":1,"optLevel":2}}',
    '{"debug":{},"\\u0064ebug":{}}', " ".repeat(4097)]) {
    assert.throws(() => resolveBuildProfile(source(data)));
  }
});
