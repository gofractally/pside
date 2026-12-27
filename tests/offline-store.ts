// The shared account validator lives next to the App Store reader. Tests that
// work on local source must fail if they consult the network. HTTP verification
// is exercised with a real UnixFS fixture in tools/source-links.mts.
export function readDeveloper(): never {
  throw Error("A local fork must not consult the App Store.");
}
